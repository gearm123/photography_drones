import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { actionAllowed, type BookingAction } from '../lib/bookingStatus.ts'
import { dispatchGroups, type DispatchBooking, type DispatchAdminAction } from '../lib/dispatchAdmin.ts'
import { jobDetailsText, jobMessageKind, jobOfferText } from '../lib/dispatchMessages.ts'
import { serviceTierNames, type ServiceId } from '../lib/pricing.ts'

const REFRESH_MS = 10_000
const buttonClass = 'inline-flex min-h-10 items-center rounded-full border border-line px-3 text-sm font-medium hover:border-ink/30 disabled:opacity-60'

async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, init)
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : 'The dispatch service is unavailable.')
  return data
}

const post = (url: string, body: unknown) =>
  request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })

/** Once the photographer has checked in, show ARRIVED instead of EN ROUTE. */
const statusText = (booking: DispatchBooking) => (booking.status === 'en_route' && booking.checkedInAt ? 'arrived' : booking.status.replace(/_/g, ' '))

const when = (value: string | null) => (value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : '')

type OutboxMessage = { id: string; created_at: string; kind: string; recipient: string; subject: string; body: string }

export function DispatchAdmin() {
  const [bookings, setBookings] = useState<DispatchBooking[] | null>(null)
  const [simulation, setSimulation] = useState(false)
  const [testTools, setTestTools] = useState(false)
  const [outbox, setOutbox] = useState<OutboxMessage[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      const [dispatch, box] = await Promise.all([request('/api/admin/dispatch'), request('/api/admin/outbox')])
      setBookings(dispatch.bookings as DispatchBooking[])
      setSimulation(dispatch.simulation === true)
      setOutbox(box.messages as OutboxMessage[])
      setError('')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The dispatch service is unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
    const onReturn = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [load])

  const open = (bookings ?? []).some((booking) => ['searching', 'assigned', 'en_route', 'in_progress'].includes(booking.status))
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [open, load])

  async function run(booking: DispatchBooking, label: string, send: () => Promise<unknown>, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return
    setBusy(`${booking.id}:${label}`)
    setError('')
    let failed = ''
    try {
      await send()
    } catch (problem) {
      failed = `${booking.reference}: ${problem instanceof Error ? problem.message : 'The action failed.'}`
    }
    // Reloading clears the error line, so show the failure again afterwards.
    await load()
    if (failed) setError(failed)
    setBusy('')
  }

  const dispatchAction = (booking: DispatchBooking, action: DispatchAdminAction, extra: Record<string, unknown> = {}) =>
    run(booking, action, () => post(`/api/admin/dispatch/${booking.id}/action`, { action, ...extra }))
  const bookingAction = (booking: DispatchBooking, action: BookingAction, confirm: string) =>
    run(booking, action, () => post(`/api/admin/bookings/${booking.id}/action`, { action }), confirm)

  return (
    <section aria-labelledby="dispatch">
      <h2 id="dispatch" className="text-3xl">
        Dispatch
      </h2>
      <p className="mt-2 text-sm text-muted">Live view of bookings being matched and served. Refreshes every 10 seconds while a booking is open. Times are Thailand time.</p>
      {simulation ? (
        <label className="mt-3 inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={testTools} onChange={(event) => setTestTools(event.target.checked)} className="size-4" /> Show test tools
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-clay">
          {error}
        </p>
      ) : null}
      {bookings === null ? (
        error ? null : <p className="mt-8 text-muted">Loading…</p>
      ) : (
        dispatchGroups.map((group) => {
          const list = bookings.filter((booking) => (group.statuses as readonly string[]).includes(booking.status))
          return (
            <div key={group.label} className="mt-8">
              <h3 className="text-xl">
                {group.label} <span className="text-sm text-muted">({list.length})</span>
              </h3>
              <ul className="mt-3 space-y-3">
                {list.map((booking) => (
                  <li key={booking.id} className="rounded-[1.4rem] border border-line bg-foam p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-medium">
                        {booking.reference} · {serviceTierNames[booking.service as ServiceId] ?? booking.service} · {booking.hours}h
                      </p>
                      <span className="rounded-full bg-sand px-3 py-1 text-xs font-medium tracking-[0.14em] uppercase">{statusText(booking)}</span>
                    </div>
                    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="When">{booking.mode === 'now' ? `ASAP (requested ${when(booking.startAt)})` : when(booking.startAt)}</Field>
                      <Field label="Place">
                        <a href={booking.mapUrl} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-4">
                          {booking.placeName}
                        </a>
                      </Field>
                      <Field label="Customer">
                        {booking.customerName}, {booking.customerPhone}
                      </Field>
                      <Field label="Photographer">
                        {booking.assignedPhotographer ? `${booking.assignedPhotographer.name}${booking.etaMinutes ? `, ETA ${booking.etaMinutes} min` : ''}` : 'None'}
                      </Field>
                      <Field label="Check-in">{booking.checkedInAt ? `${when(booking.checkedInAt)}${booking.checkInUnverified ? ' · unverified location' : ''}` : 'Not yet'}</Field>
                      {booking.rating !== null ? <Field label="Customer rating">{`${booking.rating}/5${booking.ratingComment ? ` · “${booking.ratingComment}”` : ''}`}</Field> : null}
                      <Field label="PIN attempts">{booking.pinAttempts} of 5</Field>
                    </dl>
                    <Offers booking={booking} />
                    <div className="mt-4 flex flex-wrap gap-2">
                      <CopyJob booking={booking} />
                      {booking.status === 'searching' && booking.eligible.length > 0 ? (
                        <span className="inline-flex gap-2">
                          <select
                            aria-label={`Eligible photographers for ${booking.reference}`}
                            className="min-h-10 rounded-full border border-line bg-foam px-3 text-sm"
                            value={picked[booking.id] ?? ''}
                            onChange={(event) => setPicked((current) => ({ ...current, [booking.id]: event.target.value }))}
                          >
                            <option value="">Pick a photographer…</option>
                            {booking.eligible.map((person) => (
                              <option key={person.id} value={person.id}>
                                {person.name} ({person.rating}){person.onLine ? '' : ' · not on LINE'}
                              </option>
                            ))}
                          </select>
                          <button type="button" className={buttonClass} disabled={Boolean(busy) || !picked[booking.id]} onClick={() => void dispatchAction(booking, 'assign', { photographerId: picked[booking.id], etaMinutes: 20 })}>
                            Assign
                          </button>
                        </span>
                      ) : booking.status === 'searching' ? (
                        <span className="self-center text-sm text-muted">No eligible photographer right now.</span>
                      ) : null}
                      {booking.status === 'assigned' || booking.status === 'en_route' ? (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={Boolean(busy)}
                          onClick={() => {
                            const pin = window.prompt(`Type the customer's PIN for ${booking.reference}`)?.trim()
                            if (pin && window.confirm(`Mark ${booking.reference} as arrived? This captures the payment and starts the shoot.`)) void dispatchAction(booking, 'arrived', { pin })
                          }}
                        >
                          Arrived
                        </button>
                      ) : null}
                      {(booking.status === 'assigned' || booking.status === 'en_route') && !booking.checkedInAt ? (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={Boolean(busy)}
                          onClick={() => {
                            if (window.confirm(`Is the photographer at the meeting point for ${booking.reference}? This starts the 15 minute wait for the customer.`)) void dispatchAction(booking, 'photographer_here')
                          }}
                        >
                          Photographer is there
                        </button>
                      ) : null}
                      {booking.status === 'en_route' && booking.checkedInAt ? (
                        <button
                          type="button"
                          className={`${buttonClass} border-clay text-clay`}
                          disabled={Boolean(busy) || !booking.noShowAllowed}
                          title={booking.noShowAllowed ? undefined : 'Available 15 minutes after the photographer arrived.'}
                          onClick={() => {
                            if (window.confirm(`The customer did not come to ${booking.reference}? This charges the no-show fee and closes the booking.`)) void dispatchAction(booking, 'customer_no_show')
                          }}
                        >
                          {booking.noShowAllowed ? "Customer didn't come" : "Customer didn't come (after 15 min)"}
                        </button>
                      ) : null}
                      {booking.status === 'in_progress' ? (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={Boolean(busy)}
                          onClick={() => {
                            if (window.confirm(`Mark the job ${booking.reference} as done?`)) void dispatchAction(booking, 'job_done')
                          }}
                        >
                          Job done
                        </button>
                      ) : null}
                      {['searching', 'assigned', 'en_route', 'no_match'].includes(booking.status) ? (
                        <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void dispatchAction(booking, 'redispatch')}>
                          Re-dispatch
                        </button>
                      ) : null}
                      {actionAllowed('cancel_fee', booking.status) ? (
                        <button type="button" className={`${buttonClass} border-clay text-clay`} disabled={Boolean(busy)} onClick={() => void bookingAction(booking, 'cancel_fee', `Cancel ${booking.reference} and charge the late-cancel fee?`)}>
                          Cancel (charge fee)
                        </button>
                      ) : null}
                      {actionAllowed('cancel', booking.status) ? (
                        <button type="button" className={`${buttonClass} border-clay text-clay`} disabled={Boolean(busy)} onClick={() => void bookingAction(booking, 'cancel', `Cancel ${booking.reference} without a fee?`)}>
                          Cancel (no fee)
                        </button>
                      ) : null}
                      {booking.capturedAmount > booking.refundedAmount ? (
                        <button
                          type="button"
                          className={`${buttonClass} border-clay text-clay`}
                          disabled={Boolean(busy)}
                          onClick={() => {
                            const left = booking.capturedAmount - booking.refundedAmount
                            const answer = window.prompt(`Refund how much of ${left} ${booking.currency}?`, String(left))
                            if (answer !== null) void run(booking, 'refund', () => post(`/api/admin/bookings/${booking.id}/action`, { action: 'refund', amount: Number(answer) }))
                          }}
                        >
                          Refund {booking.capturedAmount - booking.refundedAmount} {booking.currency}
                        </button>
                      ) : null}
                    </div>
                    {simulation && testTools ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                        <span className="text-xs tracking-[0.12em] text-muted uppercase">Test only</span>
                        {(
                          [
                            ['simulate_accept', 'Simulate accept (ETA 20)'],
                            ['simulate_decline', 'Simulate decline'],
                            ['simulate_checkin', 'Simulate check-in'],
                            ['simulate_pin', 'Simulate PIN (correct)'],
                            ['simulate_noshow', 'Simulate no-show'],
                            ['simulate_done', 'Simulate done'],
                          ] as const
                        ).map(([action, label]) => (
                          <button key={action} type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void dispatchAction(booking, action)}>
                            {busy === `${booking.id}:${action}` ? 'Working…' : label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          )
        })
      )}
      <div className="mt-12">
        <h3 className="text-xl">Outbox (log messenger)</h3>
        <p className="mt-1 text-sm text-muted">Everything the messenger would have sent, newest first.</p>
        {outbox.length === 0 ? (
          <p className="mt-3 text-muted">Nothing sent yet.</p>
        ) : (
          <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto">
            {outbox.map((message) => (
              <li key={message.id} className="rounded-2xl border border-line bg-foam px-4 py-3 text-sm">
                <p>
                  <span className="font-medium">{message.subject}</span> <span className="text-muted">· {message.kind} → {message.recipient} · {when(message.created_at)}</span>
                </p>
                <p className="mt-1 text-muted">{message.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  )
}

function CopyJob({ booking }: { booking: DispatchBooking }) {
  const [result, setResult] = useState('')
  const kind = jobMessageKind(booking.status)
  if (!kind) return null
  const label = kind === 'offer' ? 'Copy job offer' : 'Copy job details'

  async function copy() {
    try {
      await navigator.clipboard.writeText(kind === 'offer' ? jobOfferText(booking) : jobDetailsText(booking))
      setResult('Copied')
    } catch {
      setResult('Could not copy')
    }
    window.setTimeout(() => setResult(''), 2000)
  }

  return (
    <button type="button" className={buttonClass} onClick={() => void copy()}>
      <span aria-live="polite">{result || label}</span>
    </button>
  )
}

function Offers({ booking }: { booking: DispatchBooking }) {
  if (booking.offers.length === 0) return <p className="mt-3 text-sm text-muted">No offers sent yet.</p>
  return (
    <div className="mt-3 text-sm">
      {[1, 2].map((wave) => {
        const offers = booking.offers.filter((offer) => offer.wave === wave)
        if (offers.length === 0) return null
        return (
          <p key={wave} className="mt-1">
            <span className="font-medium">Wave {wave}:</span>{' '}
            {offers.map((offer) => `${offer.photographerName} (${offer.response ?? 'waiting'}${offer.etaMinutes ? `, ETA ${offer.etaMinutes}` : ''})`).join(', ')}
          </p>
        )
      })}
    </div>
  )
}
