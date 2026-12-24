import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { actionAllowed, type BookingAction } from '../lib/bookingStatus.ts'
import { dispatchGroups, type DispatchBooking, type DispatchAdminAction, type PhotographerDispatch } from '../lib/dispatchAdmin.ts'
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
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load])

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
      <p className="mt-2 text-sm text-muted">Live view of bookings being matched and served. Refreshes every 10 seconds. Times are Thailand time.</p>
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

/** Availability toggle and reliability counters, shown on an approved photographer. */
export function PhotographerDispatchControls({ id }: { id: string }) {
  const [info, setInfo] = useState<PhotographerDispatch | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await request('/api/admin/dispatch/photographers')
      setInfo((data.photographers as PhotographerDispatch[]).find((item) => item.id === id) ?? null)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Dispatch details are unavailable.')
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle() {
    if (!info) return
    setBusy(true)
    setError('')
    try {
      await post(`/api/admin/dispatch/photographers/${id}/availability`, { available: !info.available })
      await load()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The change failed.')
    }
    setBusy(false)
  }

  async function unlink() {
    if (!window.confirm('Unlink this photographer from LINE? They will need a new LINE link.')) return
    setBusy(true)
    setError('')
    try {
      await post(`/api/admin/dispatch/photographers/${id}/line-unlink`, {})
      await load()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The change failed.')
    }
    setBusy(false)
  }

  async function resendPayout() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await post(`/api/admin/dispatch/photographers/${id}/payout-link`, {})
      setNotice('Payout link sent in LINE.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The link could not be sent.')
    }
    setBusy(false)
  }

  async function sendOnboarding() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await post(`/api/admin/dispatch/photographers/${id}/send-onboarding`, {})
      setNotice(data.sent === 'all-set' ? 'Sent the "You\'re all set" card in LINE.' : 'Sent the bank-details card in LINE.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The onboarding could not be sent.')
    }
    setBusy(false)
  }

  async function copyLink() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await post(`/api/admin/dispatch/photographers/${id}/line-link`, {})
      const url = String(data.url ?? '')
      try {
        await navigator.clipboard.writeText(url)
        setNotice('LINE link copied. It works once.')
      } catch {
        window.prompt('Copy this LINE link (it works once):', url)
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The link could not be made.')
    }
    setBusy(false)
  }

  return (
    <div className="mt-6 rounded-2xl border border-line p-4 text-sm">
      <h4 className="font-medium">Dispatch</h4>
      {error ? <p role="alert" className="mt-2 text-clay">{error}</p> : null}
      {info ? (
        <>
          <p className="mt-2">
            {info.available ? 'Available for "now" bookings' : 'Not available for "now" bookings'}{' '}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void toggle()}>
              {info.available ? 'Set unavailable' : 'Set available'}
            </button>
          </p>
          <p className="mt-2">
            LINE: {info.lineLinked ? 'linked' : 'not linked'}{' '}
            {info.lineLinked ? (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void unlink()}>
                Unlink LINE
              </button>
            ) : null}{' '}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void copyLink()}>
              Copy LINE link
            </button>{' '}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void sendOnboarding()}>
              Send onboarding
            </button>
          </p>
          <p className="mt-2">
            Payout details: {info.payoutComplete ? `complete${info.payoutMasked ? ` · ${info.payoutMasked}` : ''}` : 'missing'}{' '}
            <button type="button" className={buttonClass} disabled={busy || !info.lineLinked} onClick={() => void resendPayout()}>
              Resend payout link
            </button>
          </p>
          {notice ? <p role="status" className="mt-1 text-muted">{notice}</p> : null}
          <p className="mt-2 text-muted">
            Accepted {info.accepted} · Declined {info.declined} · Ignored {info.ignored} · Cancelled after accepting {info.cancelledAfterAccept} · Photographer no-shows {info.noShowByPhotographer}
          </p>
          <p className="mt-2">
            Customer rating: {info.ratingAverage === null ? 'none yet' : `${info.ratingAverage} / 5 from ${info.ratingCount} ${info.ratingCount === 1 ? 'rating' : 'ratings'}`}
          </p>
          {info.latestRatings.length > 0 ? (
            <ul className="mt-2 space-y-1 text-muted">
              {info.latestRatings.map((item) => (
                <li key={item.reference}>
                  {item.reference} · {item.ratedAt ? when(item.ratedAt) : ''} · {item.rating}/5{item.comment ? ` · “${item.comment}”` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : error ? null : (
        <p className="mt-2 text-muted">Loading…</p>
      )}
    </div>
  )
}

type UnlinkedUser = {
  userId: string
  displayName: string | null
  seenAt: string | null
  language: string | null
  enteredName: string | null
  enteredPhone: string | null
  submittedAt: string | null
  suggestion: { id: string; name: string } | null
  onboardingSentAt: string | null
  onboardingSendOk: boolean | null
  formOpenedAt: string | null
}

/** LINE users who added the bot or wrote to it without a valid link: pick the photographer they are. */
export function UnlinkedLineUsers() {
  const [users, setUsers] = useState<UnlinkedUser[]>([])
  const [photographers, setPhotographers] = useState<{ id: string; name: string }[]>([])
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [menuResult, setMenuResult] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await request('/api/admin/dispatch/line-users')
      setUsers(data.users as UnlinkedUser[])
      setPhotographers(data.photographers as { id: string; name: string }[])
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The LINE users are unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function assign(userId: string) {
    const photographerId = picked[userId]
    if (!photographerId) return
    setBusy(userId)
    setError('')
    let failed = ''
    try {
      await post('/api/admin/dispatch/line-assign', { userId, photographerId })
    } catch (problem) {
      failed = problem instanceof Error ? problem.message : 'The assignment failed.'
    }
    await load()
    if (failed) setError(failed)
    setBusy('')
  }

  async function confirm(userId: string) {
    setBusy(userId)
    setError('')
    let failed = ''
    try {
      await post('/api/admin/dispatch/line-confirm', { userId })
    } catch (problem) {
      failed = problem instanceof Error ? problem.message : 'The confirmation failed.'
    }
    await load()
    if (failed) setError(failed)
    setBusy('')
  }

  async function onboard(body: { userId: string } | { all: true }) {
    setBusy('userId' in body ? `onboard:${body.userId}` : 'onboard:all')
    setError('')
    setMenuResult(null)
    try {
      const data = await post('/api/admin/dispatch/line-onboard', body)
      setMenuResult({ ok: Number(data.failed) === 0, text: `Onboarding sent to ${String(data.sent)}${Number(data.failed) ? `, ${String(data.failed)} failed` : ''}.` })
    } catch (problem) {
      setMenuResult({ ok: false, text: problem instanceof Error ? problem.message : 'The onboarding could not be sent.' })
    }
    setBusy('')
  }

  async function setUpMenu() {
    setBusy('menu')
    setMenuResult(null)
    try {
      const data = await post('/api/admin/dispatch/line-menu', {})
      setMenuResult({ ok: true, text: `LINE menu created. Default menu id: ${String(data.defaultRichMenuId || 'none')}` })
    } catch (problem) {
      setMenuResult({ ok: false, text: problem instanceof Error ? problem.message : 'The LINE menu could not be set up.' })
    }
    setBusy('')
  }

  return (
    <section className="mb-10 rounded-2xl border border-line p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Unlinked LINE users</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={Boolean(busy) || users.length === 0} onClick={() => void onboard({ all: true })}>
            {busy === 'onboard:all' ? 'Sending…' : 'Send onboarding to all'}
          </button>
          <button type="button" className={buttonClass} disabled={busy === 'menu'} onClick={() => void setUpMenu()}>
            {busy === 'menu' ? 'Setting up…' : 'Set up LINE menu'}
          </button>
        </div>
      </div>
      {menuResult ? (
        <p role={menuResult.ok ? 'status' : 'alert'} className={`mt-2 break-words ${menuResult.ok ? 'text-muted' : 'text-clay'}`}>{menuResult.text}</p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-clay">{error}</p> : null}
      {users.length === 0 ? <p className="mt-2 text-muted">No one is waiting to be linked.</p> : null}
      <ul className="mt-2 space-y-2">
        {users.map((user) => (
          <li key={user.userId} className="flex flex-wrap items-center gap-2">
            <span className="min-w-40 font-medium">{user.displayName ?? 'Unknown name'}</span>
            <span className="text-muted">{when(user.seenAt)}</span>
            {user.submittedAt ? (
              <span>
                Entered: <strong>{user.enteredName}</strong> · {user.enteredPhone}
              </span>
            ) : (
              <span className="text-muted">{user.language ? 'No form yet' : 'No language chosen yet'}</span>
            )}
            <span className="text-muted">
              Sent {when(user.onboardingSentAt) || '–'}{user.onboardingSendOk === false ? ' (LINE refused)' : ''} · opened {when(user.formOpenedAt) || '–'} · submitted {when(user.submittedAt) || '–'}
            </span>
            {user.suggestion ? (
              <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void confirm(user.userId)}>
                {busy === user.userId ? 'Linking…' : `Confirm: ${user.suggestion.name}`}
              </button>
            ) : null}
            <select
              aria-label={`Photographer for ${user.displayName ?? user.userId}`}
              className="min-h-10 rounded-full border border-line bg-white px-3"
              value={picked[user.userId] ?? ''}
              onChange={(event) => setPicked((now) => ({ ...now, [user.userId]: event.target.value }))}
            >
              <option value="">Choose a photographer</option>
              {photographers.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <button type="button" className={buttonClass} disabled={!picked[user.userId] || busy === user.userId} onClick={() => void assign(user.userId)}>
              Assign
            </button>
            <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void onboard({ userId: user.userId })}>
              {busy === `onboard:${user.userId}` ? 'Sending…' : 'Send onboarding'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
