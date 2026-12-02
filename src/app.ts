import express from 'express'
import { type Account, type Result, earn, getBalance, newAccount, redeem } from './wallet/wallet'

export function createApp(): express.Express {
  const app = express()
  app.use(express.json())

  const accounts = new Map<string, Account>()
  const account = (id: string): Account => {
    let acc = accounts.get(id)
    if (!acc) {
      acc = newAccount()
      accounts.set(id, acc)
    }
    return acc
  }
  const send = <T>(res: express.Response, r: Result<T>) => {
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

  return app
}
