import express from 'express'
import { PARTNER_SIGNATURE_HEADER, type PartnerOrderWebhookResponse } from '../contracts/api'
import { processPartnerOrder, verifySignature } from './webhook/partner'
import { type Account, type Result, earn, getBalance, newAccount, redeem } from './wallet/wallet'
import { statsRouter } from './stats/happy-hour'

export function createApp(): express.Express {
  const app = express()
  // R9: webhook cần raw body để kiểm chữ ký, nên đăng ký trước express.json().
  app.use('/webhooks/partner-orders', express.raw({ type: () => true }))
  app.use(express.json())

  const processedOrders = new Map<string, PartnerOrderWebhookResponse>()
  const accounts = new Map<string, Account>()
  const account = (id: string): Account => {
    let acc = accounts.get(id)
    if (!acc) {
      acc = newAccount()
      accounts.set(id, acc)
    }
    return acc
  }
  const send = <T>(res: express.Response, r: Result<T, string>) => {
    if (r.ok) res.json(r.value)
    else res.status(400).json({ error: r.error })
  }

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.post('/customers/:id/earn', (req, res) => {
    const { amount, at } = req.body ?? {}
    send(res, earn(account(req.params.id), amount, at))
  })

  app.post('/customers/:id/redeem', (req, res) => {
    const { points, at } = req.body ?? {}
    send(res, redeem(account(req.params.id), points, at))
  })

  app.get('/customers/:id/balance', (req, res) => {
    send(res, getBalance(account(req.params.id), req.query.at))
  })

  app.post('/webhooks/partner-orders', (req, res) => {
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    // R9: đọc secret lúc xử lý request.
    const secret = process.env.PARTNER_WEBHOOK_SECRET
    if (!verifySignature(secret, raw, req.get(PARTNER_SIGNATURE_HEADER))) {
      res.status(401).json({ error: 'INVALID_SIGNATURE' })
      return
    }
    let body: unknown
    try {
      body = JSON.parse(raw.toString('utf8'))
    } catch {
      body = undefined
    }
    send(res, processPartnerOrder(body, processedOrders, account))
  })

  app.use(statsRouter)
  return app
}
