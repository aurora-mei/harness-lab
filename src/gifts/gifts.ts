import { type Account, type Result, balanceAt, parseAt, spendFifo } from '../wallet/wallet'

export interface Gift {
  code: string
  cost: number
  stock: number
}

export type GiftError = 'INVALID_AT' | 'GIFT_NOT_FOUND' | 'OUT_OF_STOCK' | 'INSUFFICIENT_POINTS'

/** R19: danh mục quà mặc định; mỗi `createApp()` có một bản tồn kho riêng. */
export function createCatalog(): Map<string, Gift> {
  const seed: Gift[] = [
    { code: 'FREE_COFFEE', cost: 200, stock: 50 },
    { code: 'VOUCHER_50K', cost: 500, stock: 100 },
    { code: 'TUMBLER', cost: 1000, stock: 20 },
  ]
  return new Map(seed.map((g) => [g.code, g]))
}

/**
 * R19, R20: đổi quà theo mã. Thứ tự kiểm: INVALID_AT → GIFT_NOT_FOUND → OUT_OF_STOCK → INSUFFICIENT_POINTS.
 * Lỗi thì không trừ điểm, không giảm tồn kho.
 */
export function redeemGift(
  acc: Account,
  catalog: Map<string, Gift>,
  code: unknown,
  atRaw: unknown,
): Result<{ gift: string; cost: number; balance: number; remaining: number }, GiftError> {
  const at = parseAt(atRaw)
  if (at === null) return { ok: false, error: 'INVALID_AT' }
  const gift = typeof code === 'string' ? catalog.get(code) : undefined
  if (!gift) return { ok: false, error: 'GIFT_NOT_FOUND' }
  if (gift.stock <= 0) return { ok: false, error: 'OUT_OF_STOCK' }
  if (balanceAt(acc, at) < gift.cost) return { ok: false, error: 'INSUFFICIENT_POINTS' }

  spendFifo(acc, gift.cost, at)
  gift.stock -= 1
  return { ok: true, value: { gift: gift.code, cost: gift.cost, balance: balanceAt(acc, at), remaining: gift.stock } }
}
