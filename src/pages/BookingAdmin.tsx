import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  actionAllowed,
  bookingActions,
  bookingStatusLabel,
  type AdminBooking,
  type BookingAction,
} from '../lib/bookingStatus.ts'
import { bookingViews, inBookingView, type BookingView } from '../lib/adminViews.ts'
import { serviceTierNames, type ServiceId } from '../lib/pricing.ts'
import { isOpenBooking } from '../lib/liveRefresh.ts'
import { RefreshBar, useRefresh } from './useRefresh.tsx'

type Filter = BookingView

const filters = bookingViews

const refundReasonLabels: Record<string, string> = {
  no_show: "Photographer didn't show",
  left_early: 'Photographer left early',
  poor_quality: 'Very poor quality',
  behavior: 'Behavior',
  other: 'Other',
}

function formatWhen(value: string, timeZone?: string) {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value))
}

async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, init)
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'The bookings service is unavailable.')
  }
  return data
}

export function BookingAdmin() {
  const [bookings, setBookings] = useState<AdminBooking[] | null>(null)
  const [filter, setFilter] = useState<Filter>('active')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [links, setLinks] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState('')
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)

  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await request('/api/admin/bookings', { headers: { Accept: 'application/json' } })
      setBookings(data.bookings as AdminBooking[])
      setUpdatedAt(new Date())
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The bookings service is unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])
  const { live, refresh } = useRefresh(load, (bookings ?? []).some((booking) => isOpenBooking(booking.status)))

  async function remove(booking: AdminBooking) {
    if (!window.confirm(`Permanently delete cancelled booking ${booking.reference} for ${booking.customerName}? This cannot be undone.`)) return
    setBusy(`${booking.id}:delete`)
    setError('')
    setFailed(null)
    try {
      await request(`/api/admin/bookings/${booking.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'delete' }),
      })
    } catch (problem) {
      setFailed({ id: booking.id, message: problem instanceof Error ? problem.message : 'The booking could not be deleted.' })
    }
    await load()
    setBusy('')
  }

  async function refundBooking(booking: AdminBooking) {
    const left = booking.capturedAmount - booking.refundedAmount
    const answer = window.prompt(`Refund how much of ${left} ${booking.currency} for ${booking.reference}? Leave as is for the full amount.`, String(left))
    if (answer === null) return
    const amount = Number(answer)
    setBusy(`${booking.id}:refund`)
    setError('')
    setFailed(null)
    try {
      await request(`/api/admin/bookings/${booking.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'refund', amount }),
      })
    } catch (problem) {
      setFailed({ id: booking.id, message: problem instanceof Error ? problem.message : 'The refund failed.' })
    }
    await load()
    setBusy('')
  }

  async function decide(booking: AdminBooking, decision: 'full' | 'partial' | 'reject') {
    const left = booking.capturedAmount - booking.refundedAmount
    let amount: number | undefined
    if (decision === 'partial') {
      const answer = window.prompt(`Refund how much of ${left} ${booking.currency} for ${booking.reference}? The photographer's pay is cut in proportion.`)
      if (answer === null) return
      amount = Number(answer)
    } else if (!window.confirm(decision === 'full' ? `Refund ${left} ${booking.currency} in full for ${booking.reference}? The photographer gets nothing for this job.` : `Reject the problem report for ${booking.reference}? The photographer is paid as normal.`)) return
    setBusy(`${booking.id}:decision`)
    setError('')
    setFailed(null)
    try {
      await request(`/api/admin/bookings/${booking.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'refund_decision', decision, amount }),
      })
    } catch (problem) {
      setFailed({ id: booking.id, message: problem instanceof Error ? problem.message : 'The decision could not be saved.' })
    }
    await load()
    setBusy('')
  }

  async function act(booking: AdminBooking, action: BookingAction) {
    const refund = booking.status === 'confirmed' ? ' This does not refund the payment.' : ''
    const fee = action === 'cancel_fee' ? ' The late-cancel fee is charged and the rest of the hold is released.' : action === 'cancel' ? ' Nothing is charged; the hold is released.' : ''
    if ((action === 'cancel' || action === 'cancel_fee') && !window.confirm(`Cancel booking ${booking.reference} for ${booking.customerName}?${fee}${refund}`)) return
    setBusy(`${booking.id}:${action}`)
    setError('')
    setFailed(null)
    try {
      await request(`/api/admin/bookings/${booking.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action, paymentLink: links[booking.id] }),
      })
      setLinks((current) => ({ ...current, [booking.id]: '' }))
    } catch (problem) {
      setFailed({ id: booking.id, message: problem instanceof Error ? problem.message : 'The booking could not be updated.' })
    }
    // Reload either way: a refused action usually means the status has changed.
    await load()
    setBusy('')
  }

  const all = bookings ?? []
  const reports = all.filter((booking) => booking.status === 'refund_requested')
  const visible = all.filter((booking) => inBookingView(filter, booking.status))

  return (
    <section aria-labelledby="bookings">
      <h2 id="bookings" className="text-3xl">
        Bookings
      </h2>
      <RefreshBar updatedAt={updatedAt} live={live} refresh={refresh} />
      {reports.length > 0 ? (
        <div className="mt-6 rounded-[1.4rem] border border-clay bg-foam p-5 sm:p-6" aria-labelledby="refund-requests">
          <h3 id="refund-requests" className="text-2xl">
            Refund requests ({reports.length})
          </h3>
          <ul className="mt-4 space-y-4">
            {reports.map((booking) => (
              <li key={booking.id} className="rounded-2xl border border-line p-4 text-sm">
                <p className="font-medium">
                  {booking.reference} · {booking.customerName} · {booking.total.toLocaleString('en')} {booking.currency} (captured {booking.capturedAmount}, refunded {booking.refundedAmount})
                </p>
                <p className="mt-1 text-muted">
                  Photographer {booking.photographerName || '—'} · {serviceTierNames[booking.service as ServiceId] ?? booking.service} {booking.hours}h · reported {booking.refundRequestedAt ? formatWhen(booking.refundRequestedAt) : ''}
                </p>
                <p className="mt-1">Rating: {booking.rating !== null ? `${booking.rating}/5${booking.ratingComment ? ` · “${booking.ratingComment}”` : ''}` : 'none'}</p>
                <p className="mt-1">
                  <span className="font-medium">{refundReasonLabels[booking.refundReason] ?? booking.refundReason}</span>
                  {booking.refundText ? `: “${booking.refundText}”` : ''}
                </p>
                {failed?.id === booking.id ? (
                  <p role="alert" className="mt-2 text-clay">
                    {failed.message}
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="inline-flex min-h-11 items-center rounded-full border border-clay px-4 font-medium text-clay hover:bg-sand disabled:opacity-60" disabled={Boolean(busy)} onClick={() => void decide(booking, 'full')}>
                    Refund full
                  </button>
                  <button type="button" className="inline-flex min-h-11 items-center rounded-full border border-clay px-4 font-medium text-clay hover:bg-sand disabled:opacity-60" disabled={Boolean(busy)} onClick={() => void decide(booking, 'partial')}>
                    Refund partial (amount)
                  </button>
                  <button type="button" className="inline-flex min-h-11 items-center rounded-full bg-sea px-4 font-medium text-foam hover:bg-sea-deep disabled:opacity-60" disabled={Boolean(busy)} onClick={() => void decide(booking, 'reject')}>
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter bookings">
        {filters.map((item) => {
          const count = all.filter((booking) => inBookingView(item.value, booking.status)).length
          const active = filter === item.value
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium ${active ? 'bg-ink text-foam' : 'border border-line bg-foam text-ink hover:border-ink/30'}`}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
              <span className="ml-1 text-xs opacity-70">({count})</span>
            </button>
          )
        })}
      </div>
      {failed && !visible.some((booking) => booking.id === failed.id) ? (
        <p role="alert" className="mt-5 text-sm text-clay">
          {failed.message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-5 text-sm text-clay">
          {error}
        </p>
      ) : null}
      {bookings === null ? (
        error ? null : <p className="mt-8 text-muted">Loading bookings…</p>
      ) : visible.length === 0 ? (
        <p className="mt-8 text-muted">{filter === 'all' ? 'No bookings yet.' : `No ${filters.find((item) => item.value === filter)?.label.toLowerCase()} bookings.`}</p>
      ) : (
        <ul className="mt-6 space-y-4">
          {visible.map((booking) => (
            <li key={booking.id} className="rounded-[1.4rem] border border-line bg-foam p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-2xl">{booking.customerName}</h3>
                  <p className="mt-1 text-sm text-muted">{booking.reference}</p>
                </div>
                <span className="rounded-full bg-sand px-3 py-1 text-xs font-medium tracking-[0.14em] uppercase">
                  {bookingStatusLabel(booking.status)}
                </span>
              </div>
              <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <Item label="Customer WhatsApp">
                  <Whatsapp number={booking.customerWhatsapp} text={booking.customerPhone} />
                </Item>
                <Item label="Photographer">{booking.photographerName}</Item>
                <Item label="Photographer WhatsApp">
                  <Whatsapp number={booking.photographerWhatsapp} text={booking.photographerWhatsapp && `+${booking.photographerWhatsapp}`} />
                </Item>
                <Item label="Service">{serviceTierNames[booking.service as ServiceId] ?? booking.service}</Item>
                <Item label="Hours">{booking.hours}</Item>
                <Item label="Total">
                  {booking.total.toLocaleString('en')} {booking.currency}
                </Item>
                <Item label="Starts (Thailand time)">{formatWhen(booking.startAt, 'Asia/Bangkok')}</Item>
                <Item label="Meeting point">{booking.meetingPoint}</Item>
                <Item label="Notes">{booking.notes || 'None'}</Item>
                <Item label="Customer link">
                  <button
                    type="button"
                    className="underline decoration-line underline-offset-4"
                    onClick={() => void navigator.clipboard.writeText(booking.customerLink).then(() => setCopied(booking.id))}
                  >
                    {copied === booking.id ? 'Copied' : 'Copy link'}
                  </button>
                </Item>
                {booking.rating !== null ? <Item label="Customer rating">{`${booking.rating}/5${booking.ratingComment ? ` · “${booking.ratingComment}”` : ''}`}</Item> : null}
                {booking.reviewNote ? <Item label="Needs review">{booking.reviewNote}</Item> : null}
                <Item label="Created">{formatWhen(booking.createdAt)}</Item>
                {booking.paymentLink ? (
                  <Item label="Payment link">
                    <a href={booking.paymentLink} className="break-all underline decoration-line underline-offset-4" target="_blank" rel="noreferrer">
                      {booking.paymentLink}
                    </a>
                  </Item>
                ) : null}
                {booking.paidAt ? <Item label="Paid">{formatWhen(booking.paidAt)}</Item> : null}
              </dl>
              {actionAllowed('send_link', booking.status) || actionAllowed('replace_link', booking.status) ? (
                <label className="mt-5 block text-sm font-medium">
                  {booking.paymentLink ? 'New payment link' : 'Payment link'}
                  <input
                    type="url"
                    placeholder="https://"
                    className="mt-2 w-full rounded-2xl border border-line bg-paper px-4 py-3 text-base text-ink outline-none"
                    value={links[booking.id] ?? ''}
                    onChange={(event) => setLinks((current) => ({ ...current, [booking.id]: event.target.value }))}
                  />
                </label>
              ) : null}
              {failed?.id === booking.id ? (
                <p role="alert" className="mt-3 text-sm text-clay">
                  {failed.message}
                </p>
              ) : null}
              <div className="mt-5 flex flex-wrap gap-2">
                {bookingActions
                  .filter((action) => actionAllowed(action.value, booking.status))
                  .map((action) => (
                    <button
                      key={action.value}
                      type="button"
                      className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium disabled:opacity-60 ${action.value === 'cancel' || action.value === 'cancel_fee' ? 'border border-clay text-clay hover:bg-sand' : 'bg-sea text-foam hover:bg-sea-deep'}`}
                      disabled={Boolean(busy)}
                      onClick={() => void act(booking, action.value)}
                    >
                      {busy === `${booking.id}:${action.value}` ? 'Saving…' : action.label}
                    </button>
                  ))}
                {booking.capturedAmount > booking.refundedAmount ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center rounded-full border border-clay px-4 text-sm font-medium text-clay hover:bg-sand disabled:opacity-60"
                    disabled={Boolean(busy)}
                    onClick={() => void refundBooking(booking)}
                  >
                    {busy === `${booking.id}:refund` ? 'Refunding…' : `Refund ${booking.capturedAmount - booking.refundedAmount} ${booking.currency}`}
                  </button>
                ) : null}
                {['requested', 'payment_pending', 'confirmed'].includes(booking.status) && booking.customerWhatsapp ? (
                  <a
                    href={`https://wa.me/${booking.customerWhatsapp}?text=${encodeURIComponent(whatsappMessage(booking))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-ink/30"
                  >
                    WhatsApp customer
                  </a>
                ) : null}
                {booking.status === 'cancelled' ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center rounded-full border border-clay px-4 text-sm font-medium text-clay hover:bg-sand disabled:opacity-60"
                    disabled={Boolean(busy)}
                    onClick={() => void remove(booking)}
                  >
                    {busy === `${booking.id}:delete` ? 'Deleting…' : 'Delete'}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  )
}

function whatsappMessage(booking: AdminBooking): string {
  const when = formatWhen(booking.startAt, 'Asia/Bangkok')
  if (booking.status === 'requested') {
    return `Hi ${booking.customerName}, we got your Tripframe request ${booking.reference} and are confirming your photographer. Your booking: ${booking.customerLink}`
  }
  if (booking.status === 'payment_pending') {
    return `Hi ${booking.customerName}! Your photographer is confirmed for ${when} at ${booking.meetingPoint} \u{1F4F8} Pay securely here to lock it in: ${booking.customerLink}`
  }
  return `You're booked! ${booking.reference}, ${when}, ${booking.meetingPoint}. Details: ${booking.customerLink}`
}

function Whatsapp({ number, text }: { number: string; text: string }) {
  if (!number) return <>Not provided</>
  return (
    <a href={`https://wa.me/${number}`} className="underline decoration-line underline-offset-4" target="_blank" rel="noreferrer">
      {text}
    </a>
  )
}
