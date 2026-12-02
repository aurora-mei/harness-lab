export type Tier = 'SILVER' | 'GOLD' | 'DIAMOND'
export type WalletError = 'INVALID_AMOUNT' | 'INVALID_POINTS' | 'INSUFFICIENT_POINTS' | 'INVALID_AT'

export interface Lot {
  remaining: number
  expiresAt: number
}
export interface Spend {
  at: number
  amount: number
  expiresAt: number
}
export interface Account {
  lots: Lot[]
  spends: Spend[]
  /** R18: tháng sinh (1–12), null nếu chưa khai. */
  birthdayMonth: number | null
  /** R18: tổng điểm thưởng sinh nhật đã cộng theo năm dương lịch (giờ VN). */
  bonusByYear: Record<number, number>
}

export type Result<T, E extends string = WalletError> = { ok: true; value: T } | { ok: false; error: E }

/** R3: hệ số nhân × 2 (số nguyên, tránh sai số float): ×1 / ×1,5 / ×2. */
const MULTIPLIER_X2: Record<Tier, number> = { SILVER: 2, GOLD: 3, DIAMOND: 4 }

const HOUR = 3_600_000
const DAY = 24 * HOUR
const VN_OFFSET = 7 * HOUR
const BIRTHDAY_BONUS_CAP = 500
const DEFAULT_EXPIRING_DAYS = 30
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/

/** R7: parse ISO 8601 có múi giờ → epoch ms, hoặc null nếu sai. */
export function parseAt(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = ISO.exec(value)
  if (!m) return null
  const [, y, mo, d, h, mi, s, tz] = m
  const [Y, M, D, H, I, S] = [y, mo, d, h, mi, s].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  if (H > 23 || I > 59 || S > 59) return null
  const check = new Date(Date.UTC(Y, M - 1, D))
  if (check.getUTCFullYear() !== Y || check.getUTCMonth() !== M - 1 || check.getUTCDate() !== D) {
    return null
  }
  let offset = 0
  if (tz !== 'Z') {
    const oh = Number(tz.slice(1, 3))
    const om = Number(tz.slice(4, 6))
    if (oh > 23 || om > 59) return null
    offset = (tz.startsWith('-') ? -1 : 1) * (oh * HOUR + om * 60_000)
  }
  return Date.UTC(Y, M - 1, D, H, I, S) - offset
}

/** R4: hạn = 00:00:00 +07:00 của ngày D + 365. */
export function expiryOf(at: number): number {
  const day = Math.floor((at + VN_OFFSET) / DAY)
  return (day + 365) * DAY - VN_OFFSET
}

export function newAccount(): Account {
  return { lots: [], spends: [], birthdayMonth: null, bonusByYear: {} }
}

export function balanceAt(acc: Account, at: number): number {
  return acc.lots.reduce((sum, l) => (at < l.expiresAt ? sum + l.remaining : sum), 0)
}

/** R2: hạng theo tổng chi tiêu còn trong cửa sổ tại thời điểm `at`. */
export function tierAt(acc: Account, at: number): Tier {
  const total = acc.spends.reduce((sum, s) => (s.at <= at && at < s.expiresAt ? sum + s.amount : sum), 0)
  if (total >= 20_000_000) return 'DIAMOND'
  if (total >= 5_000_000) return 'GOLD'
  return 'SILVER'
}

function validAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0
}

function validPoints(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 100 && v % 50 === 0
}

/** R1, R3, R4, R7. */
export function earn(
  acc: Account,
  amount: unknown,
  atRaw: unknown,
): Result<{ earned: number; balance: number; tier: Tier }> {
  const at = parseAt(atRaw)
  if (at === null) return { ok: false, error: 'INVALID_AT' }
  if (!validAmount(amount)) return { ok: false, error: 'INVALID_AMOUNT' }

  const base = Math.floor(amount / 10_000)
  const before = tierAt(acc, at)
  let earned = Math.floor((base * MULTIPLIER_X2[before]) / 2)

  // R18: tháng sinh nhật (giờ VN) nhân thêm ×2 sau hệ số hạng, trần 500 điểm thưởng mỗi năm.
  const vn = new Date(at + VN_OFFSET)
  if (acc.birthdayMonth === vn.getUTCMonth() + 1) {
    const year = vn.getUTCFullYear()
    const bonus = Math.min(earned, BIRTHDAY_BONUS_CAP - (acc.bonusByYear[year] ?? 0))
    if (bonus > 0) {
      earned += bonus
      acc.bonusByYear[year] = (acc.bonusByYear[year] ?? 0) + bonus
    }
  }

  const expiresAt = expiryOf(at)
  acc.spends.push({ at, amount, expiresAt })
  if (earned > 0) acc.lots.push({ remaining: earned, expiresAt })

  return { ok: true, value: { earned, balance: balanceAt(acc, at), tier: tierAt(acc, at) } }
}

/** R5: trừ `points` vào các lô còn hạn, hết hạn sớm nhất trước. Người gọi phải đảm bảo đủ điểm. */
export function spendFifo(acc: Account, points: number, at: number): void {
  let left = points
  const live = acc.lots.filter((l) => at < l.expiresAt).sort((a, b) => a.expiresAt - b.expiresAt)
  for (const lot of live) {
    if (left === 0) break
    const take = Math.min(lot.remaining, left)
    lot.remaining -= take
    left -= take
  }
}

/** R5, R6, R7. */
export function redeem(
  acc: Account,
  points: unknown,
  atRaw: unknown,
): Result<{ redeemed: number; balance: number }> {
  const at = parseAt(atRaw)
  if (at === null) return { ok: false, error: 'INVALID_AT' }
  if (!validPoints(points)) return { ok: false, error: 'INVALID_POINTS' }
  if (balanceAt(acc, at) < points) return { ok: false, error: 'INSUFFICIENT_POINTS' }

  spendFifo(acc, points, at)
  return { ok: true, value: { redeemed: points, balance: balanceAt(acc, at) } }
}

export function getBalance(acc: Account, atRaw: unknown): Result<{ points: number; tier: Tier }> {
  const at = parseAt(atRaw)
  if (at === null) return { ok: false, error: 'INVALID_AT' }
  return { ok: true, value: { points: balanceAt(acc, at), tier: tierAt(acc, at) } }
}

/** R18: khách khai ngày sinh `YYYY-MM-DD`; chỉ tháng sinh được dùng. */
export function setBirthday(acc: Account, raw: unknown): Result<{ birthday: string }, 'INVALID_BIRTHDAY'> {
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null
  if (!m) return { ok: false, error: 'INVALID_BIRTHDAY' }
  const [Y, M, D] = [m[1], m[2], m[3]].map(Number) as [number, number, number]
  const d = new Date(Date.UTC(Y, M - 1, D))
  if (d.getUTCFullYear() !== Y || d.getUTCMonth() !== M - 1 || d.getUTCDate() !== D) {
    return { ok: false, error: 'INVALID_BIRTHDAY' }
  }
  acc.birthdayMonth = M
  return { ok: true, value: { birthday: raw as string } }
}

function toVnIso(ms: number): string {
  return `${new Date(ms + VN_OFFSET).toISOString().slice(0, 19)}+07:00`
}

/** R17: các lô còn điểm, còn hạn tại `at` và hết hạn trong `days` ngày tới, sắp theo hạn. */
export function expiring(
  acc: Account,
  atRaw: unknown,
  daysRaw: unknown,
): Result<{ lots: { points: number; expiresAt: string }[] }, WalletError | 'INVALID_DAYS'> {
  const at = parseAt(atRaw)
  if (at === null) return { ok: false, error: 'INVALID_AT' }
  let days = DEFAULT_EXPIRING_DAYS
  if (daysRaw !== undefined) {
    if (typeof daysRaw !== 'string' || !/^[1-9]\d{0,5}$/.test(daysRaw)) {
      return { ok: false, error: 'INVALID_DAYS' }
    }
    days = Number(daysRaw)
  }
  const limit = at + days * DAY
  const lots = acc.lots
    .filter((l) => l.remaining > 0 && at < l.expiresAt && l.expiresAt <= limit)
    .sort((a, b) => a.expiresAt - b.expiresAt)
    .map((l) => ({ points: l.remaining, expiresAt: toVnIso(l.expiresAt) }))
  return { ok: true, value: { lots } }
}
