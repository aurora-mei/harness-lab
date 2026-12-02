import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PartnerOrderWebhookResponse } from '../../contracts/api'
import { type Account, type Result, type WalletError, earn } from '../wallet/wallet'

export type WebhookError = WalletError | 'INVALID_ORDER'

/** R9: so khớp HMAC-SHA256 hex của raw body, thời gian hằng. Thiếu secret/header → false. */
export function verifySignature(secret: string | undefined, raw: Buffer, header: unknown): boolean {
  if (!secret || typeof header !== 'string') return false
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'))
  const given = Buffer.from(header)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/**
 * R10, R11: cộng điểm cho đơn của đối tác. `processed` lưu response lần đầu theo order_id.
 * Thứ tự kiểm: INVALID_ORDER → trùng order_id → INVALID_AT → INVALID_AMOUNT.
 */
export function processPartnerOrder(
  body: unknown,
  processed: Map<string, PartnerOrderWebhookResponse>,
  account: (customerId: string) => Account,
): Result<PartnerOrderWebhookResponse, WebhookError> {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const { order_id, customer_id, total_vnd, paid_at } = b
  if (!nonEmptyString(order_id) || !nonEmptyString(customer_id)) {
    return { ok: false, error: 'INVALID_ORDER' }
  }

  const previous = processed.get(order_id)
  if (previous) return { ok: true, value: { ...previous, duplicate: true } }

  const r = earn(account(customer_id), total_vnd, paid_at)
  if (!r.ok) return r

  const response: PartnerOrderWebhookResponse = {
    orderId: order_id,
    customerId: customer_id,
    earned: r.value.earned,
    balance: r.value.balance,
    tier: r.value.tier,
    duplicate: false,
  }
  processed.set(order_id, response)
  return { ok: true, value: response }
}
