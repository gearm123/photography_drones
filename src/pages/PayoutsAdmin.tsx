import { useCallback, useEffect, useState } from 'react'
import { payoutMethods, type PayoutDetails } from '../lib/earnings.ts'
import { RefreshBar, useRefresh } from './useRefresh.tsx'

type Balance = {
  photographerId: string
  name: string
  jobs: number
  owed: number
  currency: string
  payoutMethod: { method: string; label: string; details: PayoutDetails | null; readable: boolean } | null
  lastPayout: { amount: number; currency: string; reference: string; paidOn: string } | null
}
type History = { id: string; photographerId: string; name: string; amount: number; currency: string; reference: string; paidOn: string; from: string; to: string }
type WiseBatch = { reference: string; asOf: string; from: string; to: string; csv: string; exported: { photographerId: string; name: string; amount: number; jobs: number }[]; missing: { photographerId: string; name: string; owed: number; jobs: number }[] }
type Listing = { balances: Balance[]; history: History[]; keyConfigured: boolean }

const fieldClass = 'mt-1 w-full rounded-2xl border border-line bg-foam px-3 py-2 text-base text-ink outline-none'
const buttonClass = 'inline-flex min-h-10 items-center rounded-full border border-line px-3 text-sm font-medium hover:border-ink/30 disabled:opacity-60'

async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, init)
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : 'The payouts service is unavailable.')
  return data
}

const send = (url: string, method: string, body: unknown) =>
  request(url, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })

const today = () => new Date().toISOString().slice(0, 10)

export function PayoutsAdmin() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const query = [from && `from=${from}`, to && `to=${to}`].filter(Boolean).join('&')
  const [data, setData] = useState<Listing | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [method, setMethod] = useState({ method: 'bank', accountName: '', accountNumber: '', bankName: '' })
  const [paying, setPaying] = useState<string | null>(null)
  const [pay, setPay] = useState({ reference: '', paidOn: today() })
  const [batch, setBatch] = useState<WiseBatch | null>(null)

  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)

  const load = useCallback(async () => {
    try {
      setData((await request(`/api/admin/payouts?${query}`)) as unknown as Listing)
      setUpdatedAt(new Date())
      setError('')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The payouts service is unavailable.')
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])
  const { live, refresh } = useRefresh(load)

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await work()
      await load()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The change failed.')
    }
    setBusy('')
  }

  return (
    <section aria-labelledby="payouts">
      <h2 id="payouts" className="text-3xl">
        Payouts
      </h2>
      <RefreshBar updatedAt={updatedAt} live={live} refresh={refresh} />
      <p className="mt-2 max-w-2xl text-sm text-muted">
        What each photographer is owed for every job that is payable (its 48 hours to report a problem have passed, no open refund request) and not yet paid. The dates below are an optional filter (Thailand dates). Pay them outside the site, then mark it paid with the transfer reference.
      </p>
      <div className="mt-4 flex flex-wrap gap-4">
        <label className="text-sm font-medium">
          From (optional)
          <input type="date" className={fieldClass} value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="text-sm font-medium">
          To (optional)
          <input type="date" className={fieldClass} value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={Boolean(busy)}
          onClick={() =>
            void run('wise', async () => {
              const result = (await request(`/api/admin/payouts/wise-export?${query}`)) as unknown as Omit<WiseBatch, 'from' | 'to'>
              setBatch({ ...result, from, to })
              if (result.csv) {
                const link = document.createElement('a')
                link.href = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv' }))
                link.download = `wise-batch-${from && to ? `${from}-to-${to}` : today()}.csv`
                link.click()
                URL.revokeObjectURL(link.href)
              }
            })
          }
        >
          {busy === 'wise' ? 'Exporting…' : 'Export Wise batch CSV'}
        </button>
      </div>
      {batch ? (
        <div className="mt-4 rounded-2xl border border-line bg-foam p-4 text-sm">
          <p className="font-medium">Wise batch · {batch.reference}</p>
          {batch.exported.length > 0 ? (
            <>
              <p className="mt-1 text-muted">In the file: {batch.exported.map((item) => `${item.name} ${item.amount.toLocaleString('en')} THB`).join(' · ')}</p>
              <button
                type="button"
                className={`${buttonClass} mt-3`}
                disabled={Boolean(busy)}
                onClick={() => {
                  if (!window.confirm(`Mark ${batch.exported.length} photographers as paid for ${batch.reference}? Do this after the Wise batch is sent.`)) return
                  void run('batch-paid', async () => {
                    const results: string[] = []
                    for (const item of batch.exported) {
                      try {
                        await send(`/api/admin/payouts/${item.photographerId}/pay`, 'POST', { from: batch.from || undefined, to: batch.to || undefined, asOf: batch.asOf, reference: batch.reference, paidOn: today() })
                        results.push(`${item.name}: paid`)
                      } catch (problem) {
                        results.push(`${item.name}: ${problem instanceof Error ? problem.message : 'failed'}`)
                      }
                    }
                    setNotice(`Marked as paid. ${results.join(' · ')}`)
                    setBatch(null)
                  })
                }}
              >
                {busy === 'batch-paid' ? 'Saving…' : 'Mark batch as paid'}
              </button>
            </>
          ) : (
            <p className="mt-1 text-muted">No photographer with bank details is owed anything in this range, so there is no file.</p>
          )}
          {batch.missing.length > 0 ? (
            <p className="mt-3 text-clay">
              Waiting for bank details, not in the file: {batch.missing.map((item) => `${item.name} (${item.owed.toLocaleString('en')} THB, ${item.jobs} jobs)`).join(' · ')}
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-4 text-sm text-clay">{error}</p> : null}
      {notice ? <p className="mt-4 text-sm">{notice}</p> : null}
      {data && !data.keyConfigured ? (
        <p className="mt-4 text-sm text-clay">PAYOUT_ENCRYPTION_KEY is not set, so payout details cannot be saved or read.</p>
      ) : null}
      {data === null ? (
        error ? null : <p className="mt-6 text-muted">Loading…</p>
      ) : data.balances.length === 0 ? (
        <p className="mt-6 text-muted">Nothing is owed in this range.</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {[...data.balances].sort((a, b) => Number(!a.payoutMethod) - Number(!b.payoutMethod)).map((row) => (
            <li key={row.photographerId} className="rounded-[1.4rem] border border-line bg-foam p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-lg font-medium">{row.name}</p>
                <p className="text-lg">
                  {row.owed.toLocaleString('en')} {row.currency} <span className="text-sm text-muted">· {row.jobs} jobs</span>
                </p>
              </div>
              <p className="mt-2 text-sm text-muted">
                {row.payoutMethod
                  ? row.payoutMethod.details
                    ? `${row.payoutMethod.label}: ${row.payoutMethod.details.accountName}, ${row.payoutMethod.details.accountNumber}${row.payoutMethod.details.bankName ? `, ${row.payoutMethod.details.bankName}` : ''}`
                    : `${row.payoutMethod.label} (details cannot be read)`
                  : 'Waiting for bank details. Unpaid until the photographer adds them (not in the Wise export).'}
                {row.lastPayout ? ` · Last payout ${row.lastPayout.amount} ${row.lastPayout.currency} on ${row.lastPayout.paidOn} (${row.lastPayout.reference})` : ''}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    setEditing(row.photographerId)
                    setPaying(null)
                    setMethod({ method: row.payoutMethod?.method ?? 'bank', accountName: row.payoutMethod?.details?.accountName ?? '', accountNumber: row.payoutMethod?.details?.accountNumber ?? '', bankName: row.payoutMethod?.details?.bankName ?? '' })
                  }}
                >
                  Edit payout method
                </button>
                {row.payoutMethod ? <button type="button" className={buttonClass} onClick={() => { setPaying(row.photographerId); setEditing(null); setPay({ reference: '', paidOn: today() }) }}>
                  Mark paid
                </button> : null}
              </div>
              {editing === row.photographerId ? (
                <form
                  className="mt-4 grid gap-3 sm:grid-cols-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run(`method:${row.photographerId}`, async () => {
                      await send(`/api/admin/payouts/method/${row.photographerId}`, 'PUT', method)
                      setEditing(null)
                    })
                  }}
                >
                  <label className="text-sm">
                    Method
                    <select className={fieldClass} value={method.method} onChange={(event) => setMethod({ ...method, method: event.target.value })}>
                      {payoutMethods.map((item) => (
                        <option key={item.value} value={item.value}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    Account holder
                    <input className={fieldClass} value={method.accountName} onChange={(event) => setMethod({ ...method, accountName: event.target.value })} />
                  </label>
                  <label className="text-sm">
                    {method.method === 'bank' ? 'Account number' : 'Phone or ID number'}
                    <input className={fieldClass} inputMode="numeric" value={method.accountNumber} onChange={(event) => setMethod({ ...method, accountNumber: event.target.value })} />
                  </label>
                  {method.method === 'bank' ? (
                    <label className="text-sm">
                      Bank
                      <input className={fieldClass} value={method.bankName} onChange={(event) => setMethod({ ...method, bankName: event.target.value })} />
                    </label>
                  ) : (
                    <span />
                  )}
                  <button type="submit" className={buttonClass} disabled={Boolean(busy)}>
                    {busy === `method:${row.photographerId}` ? 'Saving…' : 'Save (stored encrypted)'}
                  </button>
                </form>
              ) : null}
              {paying === row.photographerId ? (
                <form
                  className="mt-4 grid gap-3 sm:grid-cols-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (!window.confirm(`Mark ${row.owed} ${row.currency} as paid to ${row.name}?`)) return
                    void run(`pay:${row.photographerId}`, async () => {
                      const result = await send(`/api/admin/payouts/${row.photographerId}/pay`, 'POST', { from: from || undefined, to: to || undefined, reference: pay.reference, paidOn: pay.paidOn })
                      setNotice(`Paid ${String(result.amount)} ${String(result.currency)} to ${row.name}.${result.receiptSent ? ' LINE receipt sent.' : ''}`)
                      setPaying(null)
                    })
                  }}
                >
                  <label className="text-sm">
                    Reference
                    <input className={fieldClass} value={pay.reference} onChange={(event) => setPay({ ...pay, reference: event.target.value })} />
                  </label>
                  <label className="text-sm">
                    Paid on
                    <input type="date" className={fieldClass} value={pay.paidOn} onChange={(event) => setPay({ ...pay, paidOn: event.target.value })} />
                  </label>
                  <button type="submit" className={buttonClass} disabled={Boolean(busy) || pay.reference.trim().length < 2}>
                    {busy === `pay:${row.photographerId}` ? 'Saving…' : 'Confirm paid'}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {data && data.history.length > 0 ? (
        <div className="mt-10">
          <h3 className="text-xl">Recent payouts</h3>
          <ul className="mt-3 space-y-2 text-sm">
            {data.history.map((item) => (
              <li key={item.id} className="rounded-2xl border border-line bg-foam px-4 py-3">
                {item.name}: {item.amount.toLocaleString('en')} {item.currency} on {item.paidOn} · ref {item.reference} · jobs {item.from} to {item.to}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
