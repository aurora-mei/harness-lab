import { createHmac } from 'node:crypto'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app'

const SECRET = 'test-secret-gia'
const AT = '2026-01-10T10:00:00+07:00'
const sign = (raw: string, secret = SECRET) => createHmac('sha256', secret).update(raw).digest('hex')

function post(app: ReturnType<typeof createApp>, payload: unknown, signature?: string) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const req = request(app).post('/webhooks/partner-orders').set('Content-Type', 'application/json')
  req.set('X-Signature', signature ?? sign(raw))
  return req.send(raw)
}

const order = (over: Record<string, unknown> = {}) => ({
  order_id: 'O1',
  customer_id: 'c1',
  total_vnd: 259_000,
  paid_at: AT,
  ...over,
})

describe('M2 webhook', () => {
  const saved = process.env.PARTNER_WEBHOOK_SECRET
  beforeEach(() => {
    process.env.PARTNER_WEBHOOK_SECRET = SECRET
  })
  afterEach(() => {
    // biome-ignore lint/performance/noDelete: process.env cần xoá thật, gán undefined thành chuỗi "undefined"
    if (saved === undefined) delete process.env.PARTNER_WEBHOOK_SECRET
    else process.env.PARTNER_WEBHOOK_SECRET = saved
  })

  it('R10: chữ ký đúng, 259.000đ → 25 điểm', async () => {
    const res = await post(createApp(), order())
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      orderId: 'O1',
      customerId: 'c1',
      earned: 25,
      balance: 25,
      tier: 'SILVER',
      duplicate: false,
    })
  })

  it('R9: thiếu header → 401 INVALID_SIGNATURE', async () => {
    const res = await request(createApp())
      .post('/webhooks/partner-orders')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(order()))
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
  })

  it('R9: sai chữ ký → 401, không cộng điểm', async () => {
    const app = createApp()
    const res = await post(app, order(), 'abc')
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
    const bal = await request(app).get(`/customers/c1/balance?at=${encodeURIComponent(AT)}`)
    expect(bal.body.points).toBe(0)
  })

  it('R9: ký bằng secret khác → 401', async () => {
    const raw = JSON.stringify(order())
    const res = await post(createApp(), raw, sign(raw, 'khac'))
    expect(res.status).toBe(401)
  })

  it('R9: chữ ký tính trên raw body, không phải JSON đã parse', async () => {
    const raw = `{ "order_id": "O1",  "customer_id": "c1", "total_vnd": 259000, "paid_at": "${AT}" }`
    const res = await post(createApp(), raw)
    expect(res.status).toBe(200)
    expect(res.body.earned).toBe(25)
  })

  it('R9: server chưa cấu hình secret → 401', async () => {
    const raw = JSON.stringify(order())
    const sig = sign(raw)
    // biome-ignore lint/performance/noDelete: cần xoá thật khỏi process.env
    delete process.env.PARTNER_WEBHOOK_SECRET
    const res = await post(createApp(), raw, sig)
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'INVALID_SIGNATURE' })
  })

  it('R10: thiếu order_id → 400 INVALID_ORDER', async () => {
    const res = await post(createApp(), order({ order_id: undefined }))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_ORDER' })
  })

  it('R10: thiếu customer_id → 400 INVALID_ORDER', async () => {
    const res = await post(createApp(), order({ customer_id: '' }))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_ORDER' })
  })

  it('R10: total_vnd sai → 400 INVALID_AMOUNT', async () => {
    const res = await post(createApp(), order({ total_vnd: '259000' }))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AMOUNT' })
  })

  it('R10: paid_at thiếu múi giờ → 400 INVALID_AT', async () => {
    const res = await post(createApp(), order({ paid_at: '2026-01-10T10:00:00' }))
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'INVALID_AT' })
  })

  it('R10: cả paid_at và total_vnd sai → INVALID_AT trước', async () => {
    const res = await post(createApp(), order({ paid_at: 'x', total_vnd: -1 }))
    expect(res.body).toEqual({ error: 'INVALID_AT' })
  })

  it('R11: gửi lại cùng order_id → response lần đầu, duplicate true, không cộng thêm', async () => {
    const app = createApp()
    await post(app, order())
    const res = await post(app, order())
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      orderId: 'O1',
      customerId: 'c1',
      earned: 25,
      balance: 25,
      tier: 'SILVER',
      duplicate: true,
    })
    const bal = await request(app).get(`/customers/c1/balance?at=${encodeURIComponent(AT)}`)
    expect(bal.body.points).toBe(25)
  })

  it('R11: trùng order_id được kiểm trước INVALID_AT', async () => {
    const app = createApp()
    await post(app, order())
    const res = await post(app, order({ paid_at: 'x' }))
    expect(res.status).toBe(200)
    expect(res.body.duplicate).toBe(true)
  })

  it('R11: order_id lỗi không bị ghi nhớ, gửi lại bản đúng vẫn được cộng', async () => {
    const app = createApp()
    await post(app, order({ total_vnd: -5 }))
    const res = await post(app, order())
    expect(res.body.duplicate).toBe(false)
    expect(res.body.earned).toBe(25)
  })

  it('R3: webhook dùng chung hệ số hạng với earn', async () => {
    const app = createApp()
    await post(app, order({ order_id: 'A', total_vnd: 5_000_000 }))
    const res = await post(app, order({ order_id: 'B', total_vnd: 195_000 }))
    expect(res.body.earned).toBe(28)
    expect(res.body.tier).toBe('GOLD')
  })
})
