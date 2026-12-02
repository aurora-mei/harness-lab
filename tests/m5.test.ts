import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

type App = ReturnType<typeof createApp>
const T0 = '2026-01-10T10:00:00+07:00'
const earn = (app: App, amount: unknown, at: unknown = T0, id = 'c1') =>
  request(app).post(`/customers/${id}/earn`).send({ amount, at })
const birthday = (app: App, b: unknown, id = 'c1') => request(app).put(`/customers/${id}/birthday`).send({ birthday: b })
const expiring = (app: App, q: Record<string, string>, id = 'c1') =>
  request(app).get(`/customers/${id}/expiring`).query(q)
const gift = (app: App, code: unknown, at: unknown = T0, id = 'c1') =>
  request(app).post(`/customers/${id}/redeem-gift`).send({ gift: code, at })

describe('R17: điểm sắp hết hạn', () => {
  it('R17: trả lô hết hạn trong 30 ngày tới, sắp theo hạn, bỏ lô ngoài cửa sổ', async () => {
    const app = createApp()
    await earn(app, 100000, '2026-01-20T10:00:00+07:00') // hạn 2027-01-20
    await earn(app, 200000, '2026-01-05T10:00:00+07:00') // hạn 2027-01-05
    await earn(app, 300000, '2026-03-01T10:00:00+07:00') // ngoài cửa sổ
    const res = await expiring(app, { at: '2026-12-25T00:00:00+07:00', days: '30' })
    expect(res.status).toBe(200)
    expect(res.body.lots).toEqual([
      { points: 20, expiresAt: '2027-01-05T00:00:00+07:00' },
      { points: 10, expiresAt: '2027-01-20T00:00:00+07:00' },
    ])
  })
  it('R17: mặc định 30 ngày; bỏ lô đã hết hạn và lô đã tiêu hết', async () => {
    const app = createApp()
    await earn(app, 1000000, '2025-01-01T10:00:00+07:00') // hết hạn trước at
    await earn(app, 1000000, '2026-01-10T10:00:00+07:00')
    await request(app).post('/customers/c1/redeem').send({ points: 100, at: '2026-01-10T11:00:00+07:00' })
    const res = await expiring(app, { at: '2026-12-20T00:00:00+07:00' })
    expect(res.body.lots).toEqual([])
  })
  it('R17: days sai → INVALID_DAYS; at sai → INVALID_AT (kiểm trước)', async () => {
    const app = createApp()
    for (const days of ['0', '-5', '1.5', 'abc', '']) {
      const r = await expiring(app, { at: T0, days })
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'INVALID_DAYS' })
    }
    expect((await expiring(app, { days: 'x' })).body).toEqual({ error: 'INVALID_AT' })
  })
})

describe('R18: tháng sinh nhật ×2', () => {
  it('R18: giao dịch trong tháng sinh được nhân thêm ×2 sau hệ số hạng', async () => {
    const app = createApp()
    expect((await birthday(app, '1990-01-25')).status).toBe(200)
    const res = await earn(app, 259000) // cơ bản 25, SILVER ×1 → 25, +25
    expect(res.body.earned).toBe(50)
    expect(res.body.balance).toBe(50)
  })
  it('R18: tháng khác không nhân; tháng tính theo giờ VN', async () => {
    const app = createApp()
    await birthday(app, '1990-02-01')
    expect((await earn(app, 100000, '2026-01-31T10:00:00+07:00')).body.earned).toBe(10)
    // 2026-01-31T18:00Z = 01/02 giờ VN → tháng sinh
    expect((await earn(app, 100000, '2026-01-31T18:00:00Z')).body.earned).toBe(20)
  })
  it('R18: hạng Vàng ×1,5 rồi ×2', async () => {
    const app = createApp()
    await earn(app, 5000000, '2026-01-02T10:00:00+07:00')
    await birthday(app, '1990-01-01')
    const res = await earn(app, 195000) // 19 × 1,5 = 28 → 56
    expect(res.body.earned).toBe(56)
  })
  it('R18: tối đa 500 điểm thưởng mỗi năm, sang năm mới tính lại', async () => {
    const app = createApp()
    await birthday(app, '1990-01-01')
    expect((await earn(app, 4000000)).body.earned).toBe(800) // 400 + 400 thưởng
    // Vẫn SILVER (chi tiêu 4tr + 2tr → GOLD từ giao dịch sau): 200 × 1 + thưởng còn 100
    expect((await earn(app, 2000000, '2026-01-11T10:00:00+07:00')).body.earned).toBe(300)
    // GOLD: 100 × 1,5 = 150, hết trần → không thưởng
    expect((await earn(app, 1000000, '2026-01-12T10:00:00+07:00')).body.earned).toBe(150)
    // Năm mới: còn GOLD (cửa sổ 365 ngày), 150 + thưởng 150
    expect((await earn(app, 1000000, '2027-01-05T10:00:00+07:00')).body.earned).toBe(300)
  })
  it('R18: ngày sinh sai → INVALID_BIRTHDAY', async () => {
    const app = createApp()
    for (const b of ['2026-02-30', '1990-1-1', '1990-01-01T00:00:00Z', 19900101, undefined]) {
      const r = await birthday(app, b)
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'INVALID_BIRTHDAY' })
    }
  })
})

describe('R19, R20: danh mục quà có tồn kho', () => {
  it('R19: đổi quà trừ điểm theo giá và giảm tồn kho', async () => {
    const app = createApp()
    await earn(app, 3000000) // 300 điểm
    const res = await gift(app, 'FREE_COFFEE')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ gift: 'FREE_COFFEE', cost: 200, balance: 100, remaining: 49 })
  })
  it('R20: hết hàng → OUT_OF_STOCK, không trừ điểm', async () => {
    const app = createApp()
    await earn(app, 200000000, T0, 'rich') // 20.000 điểm = đúng 20 TUMBLER
    for (let i = 0; i < 20; i++) expect((await gift(app, 'TUMBLER', T0, 'rich')).status).toBe(200)
    const before = await request(app).get('/customers/rich/balance').query({ at: T0 })
    const res = await gift(app, 'TUMBLER', T0, 'rich')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'OUT_OF_STOCK' })
    const after = await request(app).get('/customers/rich/balance').query({ at: T0 })
    expect(after.body.points).toBe(before.body.points)
  })
  it('R20: quà không có, thiếu điểm, at sai; không đổi tồn kho', async () => {
    const app = createApp()
    expect((await gift(app, 'NOPE')).body).toEqual({ error: 'GIFT_NOT_FOUND' })
    expect((await gift(app, 'FREE_COFFEE')).body).toEqual({ error: 'INSUFFICIENT_POINTS' })
    expect((await gift(app, 'FREE_COFFEE', 'bad')).body).toEqual({ error: 'INVALID_AT' })
    const list = await request(app).get('/gifts')
    expect(list.body.gifts.find((g: { code: string }) => g.code === 'FREE_COFFEE').stock).toBe(50)
  })
  it('R19: trừ điểm FIFO, không trừ lô hết hạn', async () => {
    const app = createApp()
    await earn(app, 1000000, '2025-01-01T10:00:00+07:00') // 100, hết hạn 2026-01-02
    await earn(app, 3000000, T0) // 300
    const res = await gift(app, 'FREE_COFFEE')
    expect(res.body.balance).toBe(100)
  })
})
