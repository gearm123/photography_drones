import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  actionAllowed,
  bookingActions,
  bookingStatuses,
  bookingStatusLabel,
  type AdminBooking,
  type BookingAction,
  type BookingStatus,
} from '../lib/bookingStatus.ts'
import { serviceTierNames, type ServiceId } from '../lib/pricing.ts'

type Filter = 'all' | BookingStatus

const filters: { value: Filter; label: string }[] = [{ value: 'all', label: 'All' }, ...bookingStatuses]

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
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await request('/api/admin/bookings', { headers: { Accept: 'application/json' } })
      setBookings(data.bookings as AdminBooking[])
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The bookings service is unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function act(booking: AdminBooking, action: BookingAction) {
    if (action === 'cancel' && !window.confirm(`Cancel the booking for ${booking.customerName}?`)) return
    setBusy(`${booking.id}:${action}`)
    setError('')
    try {
      await request(`/api/admin/bookings/${booking.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action }),
      })
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The booking could not be updated.')
    }
    // Reload either way: a refused action usually means the status has changed.
    await load()
    setBusy('')
  }

  const all = bookings ?? []
  const visible = filter === 'all' ? all : all.filter((booking) => booking.status === filter)

  return (
    <section aria-labelledby="bookings">
      <h2 id="bookings" className="text-3xl">
        Bookings
      </h2>
      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter bookings">
        {filters.map((item) => {
          const count = item.value === 'all' ? all.length : all.filter((booking) => booking.status === item.value).length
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
      {error ? (
        <p role="alert" className="mt-5 text-sm text-clay">
          {error}
        </p>
      ) : null}
      {bookings === null ? (
        error ? null : <p className="mt-8 text-muted">Loading bookings…</p>
      ) : visible.length === 0 ? (
        <p className="mt-8 text-muted">{filter === 'all' ? 'No bookings yet.' : `No ${bookingStatusLabel(filter).toLowerCase()} bookings.`}</p>
      ) : (
        <ul className="mt-6 space-y-4">
          {visible.map((booking) => (
            <li key={booking.id} className="rounded-[1.4rem] border border-line bg-foam p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-2xl">{booking.customerName}</h3>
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
                <Item label="Created">{formatWhen(booking.createdAt)}</Item>
              </dl>
              <div className="mt-5 flex flex-wrap gap-2">
                {bookingActions
                  .filter((action) => actionAllowed(action.value, booking.status))
                  .map((action) => (
                    <button
                      key={action.value}
                      type="button"
                      className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium disabled:opacity-60 ${action.value === 'cancel' ? 'border border-clay text-clay hover:bg-sand' : 'bg-sea text-foam hover:bg-sea-deep'}`}
                      disabled={Boolean(busy)}
                      onClick={() => void act(booking, action.value)}
                    >
                      {busy === `${booking.id}:${action.value}` ? 'Saving…' : action.label}
                    </button>
                  ))}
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

function Whatsapp({ number, text }: { number: string; text: string }) {
  if (!number) return <>Not provided</>
  return (
    <a href={`https://wa.me/${number}`} className="underline decoration-line underline-offset-4" target="_blank" rel="noreferrer">
      {text}
    </a>
  )
}
