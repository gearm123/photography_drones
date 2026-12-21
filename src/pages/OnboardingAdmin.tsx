import { useCallback, useEffect, useState } from 'react'

const buttonClass = 'inline-flex min-h-10 items-center rounded-full border border-line px-3 text-sm font-medium hover:border-ink/30 disabled:opacity-60'

type Row = {
  id: string
  name: string
  island: string
  line: boolean
  bank: boolean
  available: boolean
  stage: 'ready' | 'waiting_bank' | 'ready_unavailable' | 'not_on_line'
  onboardingSentAt: string | null
  onboardingSendOk: boolean | null
  formOpenedAt: string | null
  formSubmittedAt: string | null
}
type Counts = { ready: number; waitingBank: number; readyUnavailable: number; notOnLine: number; unlinkedWaiting: number }

async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, init)
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : 'The onboarding overview is unavailable.')
  return data
}

const post = (url: string, body: unknown) =>
  request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })

const when = (value: string | null) => (value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : '–')
const tick = (value: boolean) => (value ? '✓' : '–')

/** Where every approved photographer in Thailand stands: on LINE, bank details, available, and the onboarding message and form timestamps. */
export function OnboardingAdmin() {
  const [counts, setCounts] = useState<Counts | null>(null)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await request('/api/admin/dispatch/onboarding')
      setCounts(data.counts as Counts)
      setRows(data.photographers as Row[])
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The onboarding overview is unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function act(row: Row, action: 'send' | 'available') {
    setBusy(`${row.id}:${action}`)
    setError('')
    setNotice('')
    try {
      if (action === 'send') {
        const data = await post(`/api/admin/dispatch/photographers/${row.id}/send-onboarding`, {})
        setNotice(`${row.name}: ${data.sent === 'all-set' ? 'sent the "You\'re all set" card.' : 'sent the bank-details card.'}`)
      } else {
        await post(`/api/admin/dispatch/photographers/${row.id}/availability`, { available: true })
        setNotice(`${row.name} is available for "now" bookings.`)
      }
    } catch (problem) {
      setError(`${row.name}: ${problem instanceof Error ? problem.message : 'The action failed.'}`)
    }
    await load()
    setBusy('')
  }

  const cards: [string, number | undefined][] = [
    ['Ready', counts?.ready],
    ['Waiting for bank details', counts?.waitingBank],
    ['Ready but unavailable', counts?.readyUnavailable],
    ['Not on LINE yet', counts?.notOnLine],
    ['Unlinked LINE users waiting', counts?.unlinkedWaiting],
  ]

  return (
    <section aria-labelledby="onboarding">
      <h2 id="onboarding" className="text-3xl">
        Onboarding
      </h2>
      <ul className="mt-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map(([label, value]) => (
          <li key={label} className="rounded-2xl border border-line bg-foam p-4">
            <p className="text-3xl">{value ?? '…'}</p>
            <p className="mt-1 text-sm text-muted">{label}</p>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="mt-4 text-sm text-clay">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 text-sm text-muted">{notice}</p> : null}
      {rows === null ? (
        error ? null : <p className="mt-6 text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="mt-6 text-muted">No approved photographers in Thailand yet.</p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
            <caption className="mb-2 text-left text-muted">LINE doesn&apos;t report whether a message was read; &apos;form opened&apos; shows they saw it.</caption>
            <thead>
              <tr className="border-b border-line">
                {['Name', 'Island', 'LINE', 'Bank', 'Available', 'Onboarding sent', 'Form opened', 'Form submitted', ''].map((head) => (
                  <th key={head} className="py-2 pr-4 font-medium">{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-line align-top">
                  <td className="py-2 pr-4 font-medium">{row.name}</td>
                  <td className="py-2 pr-4">{row.island || '–'}</td>
                  <td className="py-2 pr-4">{tick(row.line)}</td>
                  <td className="py-2 pr-4">{tick(row.bank)}</td>
                  <td className="py-2 pr-4">{tick(row.available)}</td>
                  <td className="py-2 pr-4">
                    {when(row.onboardingSentAt)}
                    {row.onboardingSendOk === false ? <span className="text-clay"> · LINE refused</span> : null}
                  </td>
                  <td className="py-2 pr-4">{when(row.formOpenedAt)}</td>
                  <td className="py-2 pr-4">{when(row.formSubmittedAt)}</td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void act(row, 'send')}>
                        {busy === `${row.id}:send` ? 'Sending…' : 'Send onboarding'}
                      </button>
                      {row.available ? null : (
                        <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void act(row, 'available')}>
                          Set available
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
