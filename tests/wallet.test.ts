import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

const T0 = '2026-01-10T10:00:00+07:00'

async function earn(app: ReturnType<typeof createApp>, amount: unknown, at: unknown = T0, id = 'c1') {
  return request(app).post(`/customers/${id}/earn`).send({ amount, at })
}
async function redeem(app: ReturnType<typeof createApp>, points: unknown, at: unknown = T0, id = 'c1') {
  return request(app).post(`/customers/${id}/redeem`).send({ points, at })
}
async function balance(app: ReturnType<typeof createApp>, at: string, id = 'c1') {
  return request(app).get(`/customers/${id}/balance`).query({ at })
}

describe('R1: điểm cơ bản', () => {
  it('R1: 259.000đ → 25 điểm', async () => {
    const res = await earn(createApp(), 259000)
    expect(res.status).toBe(200)
    expect(res.body.earned).toBe(25)
  })
  it('R1: hai giao dịch 95.000đ → 9 + 9 = 18 điểm', async () => {
    const app = createApp()
    await earn(app, 95000)
    const res = await earn(app, 95000)
    expect(res.body.earned).toBe(9)
    expect(res.body.balance).toBe(18)
  })
  it('R1: giao dịch dưới 10.000đ được 0 điểm nhưng tính vào chi tiêu', async () => {
    const app = createApp()
    const res = await earn(app, 9000)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ earned: 0, balance: 0, tier: 'SILVER' })
    await earn(app, 4991000)
    const b = await balance(app, T0)
    expect(b.body.tier).toBe('GOLD')
  })
})

describe('R2: hạng thành viên', () => {
  it('R2: khách mới có 0 điểm, hạng SILVER', async () => {
    const res = await balance(createApp(), T0)
    expect(res.body).toEqual({ points: 0, tier: 'SILVER' })
  })
  it('R2: 4.999.999đ → SILVER, 5.000.000đ → GOLD, 20.000.000đ → DIAMOND', async () => {
    const a = createApp()
    expect((await earn(a, 4999999)).body.tier).toBe('SILVER')
    const b = createApp()
    expect((await earn(b, 5000000)).body.tier).toBe('GOLD')
    const c = createApp()
    expect((await earn(c, 20000000)).body.tier).toBe('DIAMOND')
  })
  it('R2: hạng tụt khi giao dịch rời cửa sổ 365 ngày', async () => {
    const app = createApp()
    await earn(app, 5000000)
    expect((await balance(app, '2027-01-09T23:59:59+07:00')).body.tier).toBe('GOLD')
    expect((await balance(app, '2027-01-10T00:00:00+07:00')).body.tier).toBe('SILVER')
  })
  it('R2: tiêu điểm không làm giảm chi tiêu', async () => {
    const app = createApp()
    await earn(app, 5000000)
    const r = await redeem(app, 500)
    expect(r.status).toBe(200)
    expect((await balance(app, T0)).body.tier).toBe('GOLD')
  })
})

describe('R3: hệ số nhân', () => {
  it('R3: hạng Vàng, 195.000đ → cơ bản 19 → 28 điểm', async () => {
    const app = createApp()
    await earn(app, 5000000)
    const res = await earn(app, 195000)
    expect(res.body.earned).toBe(28)
  })
  it('R3: hạng Kim cương ×2', async () => {
    const app = createApp()
    await earn(app, 20000000)
    const res = await earn(app, 100000)
    expect(res.body.earned).toBe(20)
  })
  it('R3: giao dịch vượt ngưỡng vẫn dùng hệ số hạng cũ, tier trả về là hạng mới', async () => {
    const app = createApp()
    const res = await earn(app, 5000000)
    expect(res.body.earned).toBe(500)
    expect(res.body.tier).toBe('GOLD')
    const next = await earn(app, 100000)
    expect(next.body.earned).toBe(15)
  })
})

describe('R4: hết hạn điểm', () => {
  it('R4: tích 2026-01-10T10:00+07:00 → còn hạn đến 2027-01-09T23:59:59+07:00', async () => {
    const app = createApp()
    await earn(app, 100000)
    expect((await balance(app, '2027-01-09T23:59:59+07:00')).body.points).toBe(10)
    expect((await balance(app, '2027-01-10T00:00:00+07:00')).body.points).toBe(0)
  })
  it('R4: 2026-01-09T20:00:00Z là ngày 10/01 giờ VN, hạn 2027-01-09T17:00:00Z', async () => {
    const app = createApp()
    await earn(app, 100000, '2026-01-09T20:00:00Z')
    expect((await balance(app, '2027-01-09T16:59:59Z')).body.points).toBe(10)
    expect((await balance(app, '2027-01-09T17:00:00Z')).body.points).toBe(0)
  })
  it('R4: số dư là tổng các lô còn hạn', async () => {
    const app = createApp()
    await earn(app, 100000, '2026-01-10T10:00:00+07:00')
    await earn(app, 200000, '2026-06-10T10:00:00+07:00')
    expect((await balance(app, '2027-01-10T00:00:00+07:00')).body.points).toBe(20)
  })
})

describe('R5: FIFO', () => {
  it('R5: tiêu trừ lô cũ trước', async () => {
    const app = createApp()
    await earn(app, 1000000, '2026-01-10T10:00:00+07:00') // 100
    await earn(app, 1000000, '2026-06-10T10:00:00+07:00') // 100
    const r = await redeem(app, 150, '2026-06-11T10:00:00+07:00')
    expect(r.body).toEqual({ redeemed: 150, balance: 50 })
    // lô cũ hết hạn, chỉ còn 50 của lô mới
    expect((await balance(app, '2027-01-10T00:00:00+07:00')).body.points).toBe(50)
  })
  it('R5: không trừ vào lô đã hết hạn', async () => {
    const app = createApp()
    await earn(app, 1000000, '2026-01-10T10:00:00+07:00')
    await earn(app, 1000000, '2026-06-10T10:00:00+07:00')
    const r = await redeem(app, 100, '2027-01-10T00:00:00+07:00')
    expect(r.body).toEqual({ redeemed: 100, balance: 0 })
  })
})

describe('R6: điều kiện tiêu điểm', () => {
  it.each([50, 120, 0, -100, 150.5, '100', null])('R6: points %s → INVALID_POINTS', async (p) => {
    const app = createApp()
    await earn(app, 5000000)
    const res = await redeem(app, p)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_POINTS' })
  })
  it.each([100, 150, 200])('R6: points %i hợp lệ', async (p) => {
    const app = createApp()
    await earn(app, 5000000)
    const res = await redeem(app, p)
    expect(res.status).toBe(200)
    expect(res.body.redeemed).toBe(p)
  })
  it('R6: không đủ điểm → INSUFFICIENT_POINTS và không trừ điểm', async () => {
    const app = createApp()
    await earn(app, 1000000) // 100
    const res = await redeem(app, 150)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INSUFFICIENT_POINTS' })
    expect((await balance(app, T0)).body.points).toBe(100)
  })
  it('R6: INVALID_POINTS kiểm trước INSUFFICIENT_POINTS', async () => {
    const res = await redeem(createApp(), 50)
    expect(res.body).toEqual({ error: 'INVALID_POINTS' })
  })
})

describe('R7: kiểm tra đầu vào', () => {
  it.each(['100000', -1, 0, 1000.5, undefined, null, 1e300, 2 ** 53])('R7: amount %s → INVALID_AMOUNT', async (a) => {
    const res = await earn(createApp(), a)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AMOUNT' })
  })
  it.each([
    undefined,
    'abc',
    '2026-01-10',
    '2026-01-10T10:00:00',
    '2026-02-30T10:00:00+07:00',
    '2026-01-10T25:00:00+07:00',
    123,
  ])('R7: at %s → INVALID_AT', async (at) => {
    const app = createApp()
    const e = await request(app).post('/customers/c1/earn').send({ amount: 100000, at })
    const r = await request(app).post('/customers/c1/redeem').send({ points: 100, at })
    expect(e.status).toBe(400)
    expect(e.body).toEqual({ error: 'INVALID_AT' })
    expect(r.body).toEqual({ error: 'INVALID_AT' })
  })
  it('R7: GET balance thiếu hoặc sai at → INVALID_AT', async () => {
    const app = createApp()
    const missing = await request(app).get('/customers/c1/balance')
    expect(missing.status).toBe(400)
    expect(missing.body).toEqual({ error: 'INVALID_AT' })
    expect((await balance(app, '2026-01-10T10:00:00')).body).toEqual({ error: 'INVALID_AT' })
  })
  it('R7: INVALID_AT kiểm trước INVALID_AMOUNT và INVALID_POINTS', async () => {
    const app = createApp()
    expect((await earn(app, -1, 'bad')).body).toEqual({ error: 'INVALID_AT' })
    expect((await redeem(app, 1, 'bad')).body).toEqual({ error: 'INVALID_AT' })
  })
})

describe('R8: response', () => {
  it('R8: earn trả earned, balance, tier', async () => {
    const res = await earn(createApp(), 259000)
    expect(res.body).toEqual({ earned: 25, balance: 25, tier: 'SILVER' })
  })
  it('R8: khách khác nhau có ví riêng; mỗi createApp() có kho riêng', async () => {
    const app = createApp()
    await earn(app, 100000, T0, 'a')
    expect((await balance(app, T0, 'b')).body.points).toBe(0)
    expect((await balance(createApp(), T0, 'a')).body.points).toBe(0)
  })
})
