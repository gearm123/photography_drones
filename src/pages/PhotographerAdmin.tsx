import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { post, request, when } from './adminRequest.ts'
import { LineTools, UnknownLineFriends, type LineFriends } from './OnboardingAdmin.tsx'
import type { PhotographerDispatch } from '../lib/dispatchAdmin.ts'
import { currencyOptions, parseRating, serviceOptions, specializationOptions, validatePhotographer, type FieldErrors } from '../lib/leadRules.ts'
import {
  availabilityOptions,
  choiceLabel,
  equipmentOptions,
  experienceOptions,
  isWorkPlace,
  placeGroups,
  rateOptions,
  thailandPlaces,
  israelCities,
} from '../lib/photographerChoices.ts'
import { isTestAccount } from '../lib/adminViews.ts'
import type { PhotographerRecord } from '../lib/photographerRecord.ts'
import { statusLabel, type ProfileAction } from '../lib/photographerStatus.ts'

type PersonGroup = 'new' | 'on' | 'off' | 'inactive'
type Group = PersonGroup | 'unknown'

const groups: { value: Group; title: string; hint: string; tone: string }[] = [
  { value: 'new', title: 'New applications', hint: 'Approve or reject.', tone: 'bg-clay text-foam' },
  { value: 'on', title: 'On LINE', hint: 'Gets job offers automatically.', tone: 'bg-sea text-foam' },
  { value: 'off', title: 'Not on LINE', hint: 'Message them yourself.', tone: 'bg-sand text-ink' },
  { value: 'unknown', title: 'Unknown LINE friends', hint: 'Added the bot but we don’t know who they are.', tone: '' },
  { value: 'inactive', title: 'Inactive', hint: 'Rejected, suspended or deactivated.', tone: 'border border-line text-muted' },
]

/** Exactly one group per person. Null while an approved photographer's LINE status is still loading. */
function groupOf(lead: PhotographerRecord, info: PhotographerDispatch | undefined): PersonGroup | null {
  if (lead.status === 'rejected' || lead.status === 'suspended' || lead.status === 'deactivated') return 'inactive'
  if (lead.status !== 'approved') return 'new'
  return info ? (info.lineLinked ? 'on' : 'off') : null
}

function GroupLabel({ lead, info }: { lead: PhotographerRecord; info: PhotographerDispatch | undefined }) {
  const value = groupOf(lead, info)
  const group = groups.find((item) => item.value === value)
  const text = value === 'inactive' ? `Inactive · ${statusLabel(lead.status)}` : value === 'new' ? 'New application' : (group?.title ?? statusLabel(lead.status))
  return <span className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${group?.tone ?? 'bg-sand text-ink'}`}>{text}</span>
}

const unavailableLabel = <span className="inline-flex rounded-full border border-clay px-3 py-1 text-xs font-medium text-clay">Unavailable</span>

type FormDates = { id: string; onboardingSentAt: string | null; onboardingSendOk: boolean | null; formOpenedAt: string | null; formSubmittedAt: string | null }

const chipClass = (active: boolean) =>
  `inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium ${active ? 'bg-ink text-foam' : 'border border-line bg-foam text-ink hover:border-ink/30'}`

const quietButton = 'inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-ink/30 disabled:opacity-60'

// Applications have no country or language field, so the saved place decides the country.
const countries = ['Thailand', 'Israel', 'Unknown'] as const
type Country = (typeof countries)[number]

function countryOf(lead: PhotographerRecord): Country {
  const places = [lead.location, ...lead.workingAreas.split(',')].map((part) => part.trim())
  for (const place of places) {
    if ((thailandPlaces as readonly string[]).includes(place)) return 'Thailand'
    if ((israelCities as readonly string[]).includes(place)) return 'Israel'
  }
  return 'Unknown'
}

const fieldClass =
  'mt-2 w-full rounded-2xl border border-line bg-paper px-4 py-3 text-base text-ink outline-none'

function labelFor(value: string, options: readonly { value: string; label: string }[]) {
  return options.find((option) => option.value === value)?.label ?? value
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function formatRate(cents: string, currency: string) {
  const amount = Number(cents)
  if (!Number.isFinite(amount) || amount <= 0 || !currencyOptions.some((option) => option.value === currency)) {
    return 'Not provided'
  }
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount / 100)
}

function rateInput(cents: string) {
  const amount = Number(cents)
  if (!Number.isFinite(amount) || amount <= 0) return ''
  const major = amount / 100
  return Number.isInteger(major) ? String(major) : major.toFixed(2)
}

function shown(value: string) {
  return value.trim() || 'Not provided'
}

function areaLabels(value: string) {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ')
}

function withCurrent(options: readonly { value: string; label: string }[], current: string) {
  if (!current || options.some((option) => option.value === current)) return options
  return [{ value: current, label: current }, ...options]
}

function actionsFor(status: string): { action: ProfileAction; label: string; tone: 'primary' | 'quiet' | 'warn' }[] {
  if (status === 'pending') {
    return [
      { action: 'approve', label: 'Approve', tone: 'primary' },
      { action: 'reject', label: 'Reject', tone: 'warn' },
    ]
  }
  if (status === 'rejected') return [{ action: 'approve', label: 'Approve', tone: 'primary' }]
  if (status === 'approved') {
    return [
      { action: 'suspend', label: 'Suspend', tone: 'warn' },
      { action: 'deactivate', label: 'Deactivate', tone: 'warn' },
    ]
  }
  if (status === 'suspended') {
    return [
      { action: 'restore', label: 'Restore', tone: 'primary' },
      { action: 'deactivate', label: 'Deactivate', tone: 'warn' },
    ]
  }
  if (status === 'deactivated') return [{ action: 'restore', label: 'Restore', tone: 'primary' }]
  return []
}

async function readError(response: Response) {
  return (await response.json().catch(() => ({}))) as {
    error?: string
    fields?: FieldErrors
    photographer?: PhotographerRecord
    duplicate?: boolean
    removedId?: string | null
  }
}

export function PhotographerAdmin({
  photographers: everyone,
  lineDaily = [],
  lineEvents = [],
  onUpdated,
  onRemoved,
}: {
  photographers: PhotographerRecord[]
  /** New applications made in LINE per day, newest first. */
  lineDaily?: { date: string; count: number }[]
  /** /line bridge page events over the last 7 days. */
  lineEvents?: { platform: string; event: string; count: number }[]
  onUpdated: (photographer: PhotographerRecord) => void
  onRemoved: (id: string) => void
}) {
  const [showTest, setShowTest] = useState(false)
  const [info, setInfo] = useState<Record<string, PhotographerDispatch>>({})
  const [infoLoaded, setInfoLoaded] = useState(false)
  const [dates, setDates] = useState<Record<string, FormDates>>({})
  const [friends, setFriends] = useState<LineFriends | null>(null)
  const [loadError, setLoadError] = useState('')
  const photographers = useMemo(() => (showTest ? everyone : everyone.filter((lead) => !isTestAccount(lead.name))), [everyone, showTest])
  const testCount = everyone.length - everyone.filter((lead) => !isTestAccount(lead.name)).length

  // A source that fails keeps what it last showed.
  const reload = useCallback(async () => {
    const results = await Promise.allSettled([
      request('/api/admin/dispatch/photographers').then((data) => {
        setInfo(Object.fromEntries((data.photographers as PhotographerDispatch[]).map((item) => [item.id, item])))
        setInfoLoaded(true)
      }),
      request('/api/admin/dispatch/onboarding').then((data) => setDates(Object.fromEntries((data.photographers as FormDates[]).map((item) => [item.id, item])))),
      request('/api/admin/dispatch/line-users').then((data) => setFriends(data as unknown as LineFriends)),
    ])
    const failed = results.find((result) => result.status === 'rejected')
    setLoadError(failed ? (failed.reason instanceof Error ? failed.reason.message : 'Some details are unavailable.') : '')
  }, [])
  // The dashboard refreshes the applications every 60 seconds; the LINE details follow.
  useEffect(() => {
    void reload()
  }, [everyone, reload])

  const [duplicateNotice, setDuplicateNotice] = useState('')
  const [group, setGroup] = useState<Group>(() => (photographers.some((lead) => groupOf(lead, undefined) === 'new') ? 'new' : 'on'))
  const [search, setSearch] = useState('')
  const [onlyUnavailable, setOnlyUnavailable] = useState(false)
  const [onlyNoBank, setOnlyNoBank] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [country, setCountry] = useState<'all' | Country>('all')
  const inCountry = useMemo(
    () => (country === 'all' ? photographers : photographers.filter((lead) => countryOf(lead) === country)),
    [country, photographers],
  )
  const unknown = (friends?.users ?? []).filter((user) => showTest || !isTestAccount(`${user.displayName ?? ''} ${user.enteredName ?? ''}`))

  const query = search.trim().toLowerCase()
  // Local Thai numbers start with 0, saved ones with +66.
  const digits = /^[\d\s+()-]+$/.test(query) ? query.replace(/\D/g, '').replace(/^0/, '') : ''
  const matches = (name: string, phone: string) => !query || name.toLowerCase().includes(query) || (digits.length >= 3 && phone.replace(/\D/g, '').includes(digits))
  // A search looks through every group, so nobody has to be found by guessing their group first.
  const searching = query !== '' && group !== 'unknown'
  const visible = inCountry.filter(
    (lead) =>
      (searching || groupOf(lead, info[lead.id]) === group) &&
      matches(lead.name, `${lead.phone} ${lead.phoneNormalized}`) &&
      (!onlyUnavailable || info[lead.id]?.available === false) &&
      (!onlyNoBank || info[lead.id]?.payoutComplete === false),
  )
  // The person on screen stays open, with any unsaved edits, when a refresh or a search moves them out of the list.
  const selected = group === 'unknown' ? null : (photographers.find((lead) => lead.id === selectedId) ?? visible[0] ?? null)
  // Pin what is shown, so a newly arrived application cannot take its place.
  if (selected && selected.id !== selectedId) setSelectedId(selected.id)

  const countryOptions: { value: 'all' | Country; label: string; count: number }[] = [
    { value: 'all', label: 'All countries', count: photographers.length },
    ...countries
      .map((name) => ({ value: name, label: name, count: photographers.filter((lead) => countryOf(lead) === name).length }))
      .filter((item) => item.count > 0),
  ]
  const approvedCount = inCountry.filter((lead) => lead.status === 'approved').length
  const countOf = (value: Group) => {
    if (value === 'unknown') return friends ? unknown.length : '…'
    if ((value === 'on' || value === 'off') && !infoLoaded) return '…'
    return inCountry.filter((lead) => groupOf(lead, info[lead.id]) === value).length
  }
  const shownFriends = unknown.filter((user) => matches(`${user.displayName ?? ''} ${user.enteredName ?? ''}`, user.enteredPhone ?? ''))
  const shownCount = group === 'unknown' ? shownFriends.length : visible.length

  function handleDuplicate(removedId: string | null) {
    setDuplicateNotice('This applicant has already been approved.')
    if (removedId) onRemoved(removedId)
  }

  function handleUpdated(next: PhotographerRecord) {
    setDuplicateNotice('')
    onUpdated(next)
    if (country !== 'all') setCountry(countryOf(next))
    setGroup(groupOf(next, info[next.id]) ?? group)
    setSearch('')
    setSelectedId(next.id)
  }

  return (
    <section aria-labelledby="photographer-leads">
      <h2 id="photographer-leads" className="text-3xl">
        Photographers
      </h2>
      <p className="mt-2 max-w-2xl text-sm text-muted">Pick a group, then a person. What to do next is written at the top of their details.</p>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Groups">
        {groups.map((item) => {
          const active = !searching && group === item.value
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              className={`flex flex-col items-start rounded-2xl border bg-foam p-4 text-left ${active ? 'border-ink ring-1 ring-ink' : 'border-line hover:border-ink/30'}`}
              onClick={() => {
                setGroup(item.value)
                setSearch('')
                setSelectedId(null)
              }}
            >
              <span className="text-3xl">{countOf(item.value)}</span>
              <span className="mt-1 font-medium">{item.title}</span>
              <span className="mt-1 text-sm text-muted">{item.hint}</span>
            </button>
          )
        })}
      </div>
      <input
        type="search"
        aria-label="Search by name or phone"
        placeholder="Search by name or phone"
        className={`${fieldClass} max-w-md`}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by country">
        {countryOptions.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={country === item.value}
            className={chipClass(country === item.value)}
            onClick={() => {
              setSelectedId(null)
              setCountry(item.value)
            }}
          >
            {item.label}
            <span className="ml-2 text-xs opacity-70">{item.count}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {group === 'unknown'
          ? null
          : (
              [
                ['Unavailable', onlyUnavailable, setOnlyUnavailable],
                ['No bank details', onlyNoBank, setOnlyNoBank],
              ] as const
            ).map(([label, active, set]) => (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                className={chipClass(active)}
                onClick={() => {
                  setSelectedId(null)
                  set(!active)
                }}
              >
                {label}
              </button>
            ))}
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={showTest} onChange={(event) => setShowTest(event.target.checked)} className="size-4" /> Show test accounts{testCount ? ` (${testCount})` : ''}
        </label>
      </div>
      <p className="mt-6 text-xl font-semibold" aria-live="polite">
        {searching ? 'Search results' : groups.find((item) => item.value === group)?.title} — {shownCount} {shownCount === 1 ? 'person' : 'people'}
      </p>
      {group === 'unknown' ? null : (
        <p className="mt-1 text-sm text-muted">
          {country === 'all' ? 'All countries' : country}: {approvedCount} approved / {inCountry.length} total
        </p>
      )}
      {loadError ? (
        <p role="alert" className="mt-4 text-sm text-clay">
          {loadError}
        </p>
      ) : null}
      {duplicateNotice ? (
        <p role="alert" className="mt-5 text-sm text-clay">
          {duplicateNotice}
        </p>
      ) : null}
      {group === 'unknown' ? (
        friends ? (
          <UnknownLineFriends users={shownFriends} photographers={friends.photographers} reload={reload} />
        ) : loadError ? null : (
          <p className="mt-6 text-muted">Loading…</p>
        )
      ) : visible.length === 0 && !selected ? (
        <p className="mt-8 text-muted">{!infoLoaded && group !== 'new' && group !== 'inactive' ? 'Loading…' : 'Nobody here.'}</p>
      ) : (
        <div className="mt-6 grid items-start gap-4 lg:grid-cols-[18rem_1fr]">
          <ul className="space-y-2">
            {visible.map((lead) => {
              const active = selected?.id === lead.id
              return (
                <li key={lead.id}>
                  <button
                    type="button"
                    className={`w-full rounded-2xl border px-4 py-3 text-left ${active ? 'border-ink bg-foam' : 'border-line bg-foam/60 hover:border-ink/30'}`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      setDuplicateNotice('')
                      setSelectedId(lead.id)
                    }}
                  >
                    <span className="block font-medium">{lead.name || 'Unnamed photographer'}</span>
                    <span className="mt-1 block text-sm text-muted">{shown(lead.location)}</span>
                    <span className="mt-2 flex flex-wrap gap-2">
                      <GroupLabel lead={lead} info={info[lead.id]} />
                      {lead.status === 'approved' && info[lead.id]?.available === false ? unavailableLabel : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {selected ? (
            <PhotographerDetail key={selected.id} lead={selected} info={info[selected.id]} dates={dates[selected.id]} reload={reload} onUpdated={handleUpdated} onDuplicate={handleDuplicate} />
          ) : null}
        </div>
      )}
      <LineTools lineDaily={lineDaily} lineEvents={lineEvents} waiting={friends?.users.length ?? 0} reload={reload} />
    </section>
  )
}

function nextStep(lead: PhotographerRecord, info: PhotographerDispatch | undefined) {
  const group = groupOf(lead, info)
  if (group === 'new') return 'Approve or reject this application.'
  if (group === 'on') {
    return info?.available ? 'Nothing to do: job offers reach them automatically.' : 'Set them available so they also get offers for “now” bookings.'
  }
  if (group === 'off') return 'Copy their personal LINE link and send it to them. Until they open it, message them yourself.'
  if (lead.status === 'rejected') return 'Rejected. Approve them if you change your mind.'
  if (lead.status === 'suspended') return 'Suspended. Restore them to let them work again, or deactivate them.'
  if (lead.status === 'deactivated') return 'Deactivated. Restore them to let them work again.'
  return 'Loading their LINE status…'
}

function PhotographerDetail({
  lead,
  info,
  dates,
  reload,
  onUpdated,
  onDuplicate,
}: {
  lead: PhotographerRecord
  info: PhotographerDispatch | undefined
  dates: FormDates | undefined
  reload: () => Promise<void>
  onUpdated: (photographer: PhotographerRecord) => void
  onDuplicate: (removedId: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [serverFields, setServerFields] = useState<FieldErrors>({})
  const whatsapp = lead.phone.replace(/[^\d]/g, '')

  async function patch(body: Record<string, unknown>, action: string) {
    setBusy(action)
    setError('')
    setNotice('')
    setServerFields({})
    try {
      const response = await fetch(`/api/admin/photographers/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await readError(response)
      if (response.status === 401) {
        setError('Your admin session expired. Sign in again.')
        return
      }
      if (!response.ok) {
        setServerFields(action === 'edit' && data.fields ? data.fields : {})
        setError(data.error || 'The photographer could not be updated.')
        return
      }
      if (data.duplicate) {
        onDuplicate(data.removedId ?? null)
        return
      }
      const photographer = data.photographer
      if (!photographer) {
        setError('The photographer could not be updated.')
        return
      }
      onUpdated(photographer)
      if (action === 'notify') {
        setNotice('Submitted to Netlify Forms. It is emailed to the address you set for photographer-application.')
      }
      setEditing(false)
    } catch {
      setError('The leads service is unavailable.')
    } finally {
      setBusy('')
    }
  }

  async function changeStatus(action: ProfileAction, label: string) {
    const needsConfirm = action === 'reject' || action === 'suspend' || action === 'deactivate'
    if (needsConfirm && !window.confirm(`${label} ${lead.name}?`)) return
    await patch({ action }, action)
  }

  /** The LINE, availability and payout calls, which answer with a message instead of a new application. */
  async function act(name: string, run: () => Promise<string>) {
    setBusy(name)
    setError('')
    setNotice('')
    try {
      setNotice(await run())
      await reload()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The action failed.')
    }
    setBusy('')
  }
  const path = `/api/admin/dispatch/photographers/${lead.id}`

  const toggleAvailable = () =>
    act('available', async () => {
      await post(`${path}/availability`, { available: !info?.available })
      return info?.available ? 'Set unavailable.' : 'Available for "now" bookings.'
    })

  const copyLink = () =>
    act('link', async () => {
      const url = String((await post(`${path}/line-link`, {})).url ?? '')
      try {
        await navigator.clipboard.writeText(url)
        return 'Personal link copied. It works once.'
      } catch {
        window.prompt('Copy this LINE link (it works once):', url)
        return ''
      }
    })

  const resendForm = () =>
    act('form', async () => {
      const data = await post(`${path}/send-onboarding`, {})
      return data.sent === 'all-set' ? 'Sent the "You\'re all set" card in LINE.' : 'Sent the bank-details card in LINE.'
    })

  async function unlink() {
    if (!window.confirm('Unlink this photographer from LINE? They will need a new LINE link.')) return
    await act('unlink', async () => {
      await post(`${path}/line-unlink`, {})
      return 'Removed from LINE.'
    })
  }

  const resendPayout = () =>
    act('payout', async () => {
      await post(`${path}/payout-link`, {})
      return 'Payout link sent in LINE.'
    })

  if (editing) {
    return (
      <EditForm
        lead={lead}
        busy={busy === 'edit'}
        error={error}
        serverFields={serverFields}
        onCancel={() => {
          setEditing(false)
          setError('')
          setServerFields({})
        }}
        onSave={(body) => void patch(body, 'edit')}
      />
    )
  }

  const approved = lead.status === 'approved'
  const noLine = !info?.lineLinked
  const needsLine = info && noLine ? <p className="mt-2 text-muted">Off because they are not on LINE. Copy the personal link and send it to them first.</p> : null

  return (
    <article className="min-w-0 rounded-[1.4rem] border border-line bg-foam p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-2xl">{lead.name}</h3>
          <p className="mt-1 text-sm text-muted">{shown(lead.location)}</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <GroupLabel lead={lead} info={info} />
          {approved && info?.available === false ? unavailableLabel : null}
        </span>
      </div>
      <p className="mt-3 font-medium">{nextStep(lead, info)}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {actionsFor(lead.status).map((item) => (
          <button
            key={item.action}
            type="button"
            className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium disabled:opacity-60 ${item.tone === 'primary' ? 'bg-sea text-foam hover:bg-sea-deep' : 'border border-clay text-clay hover:bg-sand'}`}
            disabled={Boolean(busy)}
            onClick={() => void changeStatus(item.action, item.label)}
          >
            {busy === item.action ? 'Saving…' : item.label}
          </button>
        ))}
        {approved && info ? (
          <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => void toggleAvailable()}>
            {info.available ? 'Set unavailable' : 'Set available'}
          </button>
        ) : null}
        <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => setEditing(true)}>
          Edit profile
        </button>
        <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => void patch({ action: 'notify' }, 'notify')}>
          {busy === 'notify' ? 'Sending…' : 'Email this application'}
        </button>
      </div>
      {notice ? <p role="status" className="mt-3 text-sm text-muted">{notice}</p> : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-clay">
          {error}
        </p>
      ) : null}

      <Section title="Contact">
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label="Email">
            {lead.email ? (
              <a href={`mailto:${lead.email}`} className="underline decoration-line underline-offset-4">
                {lead.email}
              </a>
            ) : (
              'Not provided'
            )}
          </Detail>
          <Detail label="WhatsApp">
            {whatsapp ? (
              <a href={`https://wa.me/${whatsapp}`} className="underline decoration-line underline-offset-4" target="_blank" rel="noreferrer">
                {lead.phone}
              </a>
            ) : (
              'Not provided'
            )}
          </Detail>
          <Detail label="LINE ID">{shown(lead.lineId)}</Detail>
        </dl>
      </Section>

      <Section title="LINE">
        <p>{info ? (info.lineLinked ? 'On LINE' : 'Not on LINE') : 'Loading…'}</p>
        {approved ? (
          <>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => void copyLink()}>
                Copy personal link
              </button>
              <button type="button" className={quietButton} disabled={Boolean(busy) || noLine} onClick={() => void resendForm()}>
                {busy === 'form' ? 'Sending…' : noLine ? 'Resend LINE form' : "Send 'You're all set' message"}
              </button>
              <button type="button" className={quietButton} disabled={Boolean(busy) || noLine} onClick={() => void unlink()}>
                Unlink LINE
              </button>
            </div>
            {needsLine}
          </>
        ) : (
          <p className="mt-2 text-muted">LINE actions are available once they are approved.</p>
        )}
      </Section>

      <Section title="Payout details">
        <p>
          {info
            ? info.payoutComplete
              ? `Complete${info.payoutMasked ? ` · ${info.payoutMasked}` : ''}`
              : 'No bank details yet. They are asked for after the first job.'
            : 'Loading…'}
        </p>
        {approved ? (
          <>
            <button type="button" className={`${quietButton} mt-2`} disabled={Boolean(busy) || noLine} onClick={() => void resendPayout()}>
              Resend payout link
            </button>
            {needsLine}
          </>
        ) : null}
      </Section>

      <Section title="Application">
        {lead.samplePhotos > 0 ? (
          <div className="mb-4 flex flex-wrap gap-2" aria-label="Sample photos">
            {Array.from({ length: lead.samplePhotos }, (_, n) => (
              <a key={n} href={`/api/admin/application-photo/${lead.id}/${n}`} target="_blank" rel="noreferrer">
                <img src={`/api/admin/application-photo/${lead.id}/${n}`} alt={`Sample photo ${n + 1}`} className="h-24 w-24 rounded-xl object-cover" />
              </a>
            ))}
          </div>
        ) : null}
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label="Specialties">
            {lead.specialties.length > 0
              ? lead.specialties.map((item) => labelFor(item, [...serviceOptions, ...specializationOptions])).join(', ')
              : 'Not provided'}
          </Detail>
          <Detail label="Hourly rate">{formatRate(lead.hourlyRateCents, lead.currency)}</Detail>
          <Detail label="Working areas">{shown(areaLabels(lead.workingAreas))}</Detail>
          <Detail label="Availability">{shown(choiceLabel(lead.availability, availabilityOptions))}</Detail>
          <Detail label="Experience">{shown(choiceLabel(lead.experience, experienceOptions))}</Detail>
          <Detail label="Equipment">{shown(choiceLabel(lead.equipment, equipmentOptions))}</Detail>
          <Detail label="Portfolio">
            {lead.portfolioUrls.length > 0 ? (
              <ul className="space-y-1">
                {lead.portfolioUrls.map((url) => (
                  <li key={url}>
                    <a href={url} className="break-all underline decoration-line underline-offset-4" target="_blank" rel="noreferrer">
                      {url}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              'Not provided'
            )}
          </Detail>
          <Detail label="UTM source">{shown(lead.utmSource)}</Detail>
          <Detail label="UTM campaign">{shown(lead.utmCampaign)}</Detail>
          <Detail label="Submitted">{formatWhen(lead.createdAt)}</Detail>
          <Detail label="Applied">{lead.source === 'line' ? 'via LINE' : 'via website'}</Detail>
        </dl>
        <p className="mt-4 text-muted">
          {approved
            ? 'Visible in the app. Email, WhatsApp, equipment, experience, and availability stay private.'
            : 'Hidden from the app until this application is approved. Email, WhatsApp, equipment, experience, and availability stay private.'}
        </p>
      </Section>

      <details className="mt-6 border-t border-line pt-4 text-sm">
        <summary className="min-h-11 cursor-pointer font-medium">History</summary>
        {dates ? (
          <>
            <dl className="mt-2 grid gap-4 sm:grid-cols-3">
              <Detail label="Onboarding sent">
                {dates.onboardingSentAt ? when(dates.onboardingSentAt) : 'Not yet'}
                {dates.onboardingSendOk === false ? <span className="text-clay"> · LINE refused</span> : null}
              </Detail>
              <Detail label="Form opened">{dates.formOpenedAt ? when(dates.formOpenedAt) : 'Not yet'}</Detail>
              <Detail label="Form submitted">{dates.formSubmittedAt ? when(dates.formSubmittedAt) : 'Not yet'}</Detail>
            </dl>
            <p className="mt-2 text-muted">LINE doesn’t report whether a message was read; “form opened” shows they saw it.</p>
          </>
        ) : (
          <p className="mt-2 text-muted">Onboarding dates are kept for approved photographers in Thailand only.</p>
        )}
        {info ? (
          <>
            <p className="mt-4 text-muted">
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
        ) : null}
      </details>
    </article>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-6 border-t border-line pt-4 text-sm">
      <h4 className="mb-2 font-medium">{title}</h4>
      {children}
    </div>
  )
}

function EditForm({
  lead,
  busy,
  error,
  serverFields,
  onCancel,
  onSave,
}: {
  lead: PhotographerRecord
  busy: boolean
  error: string
  serverFields: FieldErrors
  onCancel: () => void
  onSave: (body: Record<string, unknown>) => void
}) {
  const [name, setName] = useState(lead.name)
  const [email, setEmail] = useState(lead.email)
  const [phone, setPhone] = useState(lead.phone)
  const [location, setLocation] = useState(lead.location)
  const [workingAreas, setWorkingAreas] = useState<string[]>(() =>
    lead.workingAreas
      .split(',')
      .map((part) => part.trim())
      .filter(isWorkPlace),
  )
  const [legacyAreas] = useState(() => {
    const known = lead.workingAreas
      .split(',')
      .map((part) => part.trim())
      .filter(isWorkPlace)
    return known.length === 0 ? lead.workingAreas.trim() : ''
  })
  const [equipment, setEquipment] = useState(lead.equipment)
  const [experience, setExperience] = useState(lead.experience)
  const [availability, setAvailability] = useState(lead.availability)
  const [hourlyRate, setHourlyRate] = useState(rateInput(lead.hourlyRateCents))
  const [currency, setCurrency] = useState(currencyOptions.some((option) => option.value === lead.currency) ? lead.currency : 'ILS')
  const validSpecialties = lead.specialties.filter((item) => serviceOptions.some((option) => option.value === item))
  const [specialties, setSpecialties] = useState<string[]>(validSpecialties)
  const [rating, setRating] = useState(lead.rating)
  const [portfolio, setPortfolio] = useState(lead.portfolioUrls[0] ?? '')
  const [portfolio2, setPortfolio2] = useState(lead.portfolioUrls[1] ?? '')
  const [portfolio3, setPortfolio3] = useState(lead.portfolioUrls[2] ?? '')
  const [fields, setFields] = useState<FieldErrors>({})

  function toggleSpecialty(value: string) {
    setSpecialties((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]))
  }

  function toggleArea(city: string) {
    setWorkingAreas((current) => (current.includes(city) ? current.filter((item) => item !== city) : [...current, city]))
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = validatePhotographer(
      {
        name,
        email,
        phone,
        location,
        equipment,
        experience,
        availability,
        workingAreas: workingAreas.length > 0 ? workingAreas.join(', ') : legacyAreas,
        hourlyRate,
        currency,
        specialties,
        portfolios: [portfolio, portfolio2, portfolio3],
      },
      {
        location: lead.location,
        equipment: lead.equipment,
        experience: lead.experience,
        availability: lead.availability,
        workingAreas: lead.workingAreas,
        hourlyRate: rateInput(lead.hourlyRateCents),
      },
    )
    const ratingError = parseRating(rating) === null ? 'Enter a rating from 1.0 to 5.0.' : ''
    if (!result.ok || ratingError) {
      setFields({ ...(result.ok ? {} : result.fields), ...(ratingError ? { rating: ratingError } : {}) })
      return
    }
    setFields({})
    onSave({
      action: 'edit',
      rating,
      name: result.value.name,
      email: result.value.email,
      phone: result.value.phone,
      location: result.value.location,
      equipment: result.value.equipment,
      experience: result.value.experience,
      availability: result.value.availability,
      workingAreas: result.value.workingAreas,
      hourlyRate: result.value.hourlyRateCents == null ? '' : (result.value.hourlyRateCents / 100).toFixed(2),
      currency: result.value.currency ?? '',
      specialties: result.value.specialties,
      portfolios: result.value.portfolioUrls,
    })
  }

  return (
    <form className="rounded-[1.4rem] border border-line bg-foam p-5 sm:p-6" onSubmit={onSubmit} noValidate>
      <h3 className="text-2xl">Edit {lead.name}</h3>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <EditorField label="Name" error={fields.name || serverFields.name}>
          <input className={fieldClass} value={name} onChange={(event) => setName(event.target.value)} required />
        </EditorField>
        <EditorField label="Email (optional)" error={fields.email || serverFields.email}>
          <input className={fieldClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </EditorField>
        <EditorField label="WhatsApp" error={fields.phone || serverFields.phone}>
          <input className={fieldClass} value={phone} onChange={(event) => setPhone(event.target.value)} required />
        </EditorField>
        <EditorField label="Where you work (optional)" error={fields.location}>
          <select className={fieldClass} value={location} onChange={(event) => setLocation(event.target.value)}>
            <option value="">Choose a place</option>
            {placeGroups.map((group) => (
              <optgroup key={group.country} label={group.country === 'thailand' ? 'Thailand' : 'Israel'}>
                {group.places.map((place) => (
                  <option key={place} value={place}>
                    {place}
                  </option>
                ))}
              </optgroup>
            ))}
            {location && !isWorkPlace(location) ? <option value={location}>{location}</option> : null}
          </select>
        </EditorField>
        <div className="sm:col-span-2">
          <fieldset>
            <legend className="text-sm font-medium">Also available in (optional)</legend>
            {legacyAreas ? <p className="mt-2 text-sm font-normal text-muted">Saved note: {legacyAreas}</p> : null}
            <div className="mt-2 grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
              {placeGroups.flatMap((group) => group.places).map((city) => (
                <label key={city} className="flex min-h-11 items-center gap-3 rounded-2xl border border-line px-3 text-sm font-normal">
                  <input
                    type="checkbox"
                    checked={workingAreas.includes(city)}
                    onChange={() => toggleArea(city)}
                    className="size-4 accent-sea"
                  />
                  {city}
                </label>
              ))}
            </div>
            {fields.workingAreas ? <p className="mt-2 text-sm font-normal text-clay">{fields.workingAreas}</p> : null}
          </fieldset>
        </div>
        <EditorField label="Availability (optional)" error={fields.availability}>
          <select className={fieldClass} value={availability} onChange={(event) => setAvailability(event.target.value)}>
            <option value="">Not set</option>
            {withCurrent(availabilityOptions, availability).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </EditorField>
        <EditorField label="Equipment (optional)" error={fields.equipment}>
          <select className={fieldClass} value={equipment} onChange={(event) => setEquipment(event.target.value)}>
            <option value="">Not set</option>
            {withCurrent(equipmentOptions, equipment).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </EditorField>
        <EditorField label="Experience (optional)" error={fields.experience}>
          <select className={fieldClass} value={experience} onChange={(event) => setExperience(event.target.value)}>
            <option value="">Not set</option>
            {withCurrent(experienceOptions, experience).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </EditorField>
        <EditorField label="Hourly rate (optional)" error={fields.hourlyRate}>
          <select
            className={fieldClass}
            value={hourlyRate}
            onChange={(event) => {
              const next = event.target.value
              setHourlyRate(next)
              if ((rateOptions as readonly number[]).map(String).includes(next)) setCurrency('ILS')
            }}
          >
            <option value="">Not set</option>
            {withCurrent(
              rateOptions.map((amount) => ({ value: String(amount), label: `₪${amount}` })),
              hourlyRate,
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </EditorField>
        <EditorField label="Currency" error={fields.currency}>
          <select className={fieldClass} value={currency} onChange={(event) => setCurrency(event.target.value)}>
            {currencyOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </EditorField>
        <EditorField label="Rating (internal, 1.0 to 5.0)" error={fields.rating || serverFields.rating}>
          <input className={fieldClass} type="number" min="1" max="5" step="0.1" value={rating} onChange={(event) => setRating(event.target.value)} />
        </EditorField>
      </div>
      <PhotoField id={lead.id} />
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Specialties</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {serviceOptions.map((option) => (
            <label key={option.value} className="flex min-h-11 items-center gap-3 rounded-2xl border border-line px-3 text-sm">
              <input
                type="checkbox"
                checked={specialties.includes(option.value)}
                onChange={() => toggleSpecialty(option.value)}
                className="size-4 accent-sea"
              />
              {option.label}
            </label>
          ))}
        </div>
        {fields.specialties ? <p className="mt-2 text-sm text-clay">{fields.specialties}</p> : null}
      </fieldset>
      <div className="mt-4 grid gap-4">
        <EditorField label="Portfolio sample or link" error={fields.portfolio || serverFields.portfolio}>
          <input className={fieldClass} value={portfolio} onChange={(event) => setPortfolio(event.target.value)} />
        </EditorField>
        <EditorField label="Another sample or link" error={fields.portfolio2 || serverFields.portfolio2}>
          <input className={fieldClass} value={portfolio2} onChange={(event) => setPortfolio2(event.target.value)} />
        </EditorField>
        <EditorField label="Another sample or link" error={fields.portfolio3 || serverFields.portfolio3}>
          <input className={fieldClass} value={portfolio3} onChange={(event) => setPortfolio3(event.target.value)} />
        </EditorField>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-clay">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-medium text-foam disabled:opacity-60"
          disabled={busy}
        >
          {busy ? 'Saving…' : 'Save profile'}
        </button>
        <button type="button" className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm font-medium" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function PhotoField({ id }: { id: string }) {
  const url = `/api/admin/photographers/${id}/photo`
  const [src, setSrc] = useState<string | null>(`${url}?t=${Date.now()}`)
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)

  async function upload(file: File | undefined) {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return setMessage('Choose a JPG, PNG, or WebP photo.')
    if (file.size > 3 * 1024 * 1024) return setMessage('The photo must be 3 MB or smaller.')
    setWorking(true)
    setMessage('')
    try {
      const response = await fetch(url, { method: 'PUT', body: file })
      if (!response.ok) setMessage((await readError(response)).error ?? "Request failed.")
      else setSrc(`${url}?t=${Date.now()}`)
    } catch {
      setMessage('Could not upload the photo.')
    }
    setWorking(false)
  }

  async function remove() {
    setWorking(true)
    setMessage('')
    try {
      const response = await fetch(url, { method: 'DELETE' })
      if (!response.ok) setMessage((await readError(response)).error ?? "Request failed.")
      else setSrc(null)
    } catch {
      setMessage('Could not remove the photo.')
    }
    setWorking(false)
  }

  return (
    <div className="mt-4">
      <p className="text-sm font-medium">Profile photo (JPG, PNG, or WebP, up to 3 MB)</p>
      <div className="mt-2 flex items-center gap-4">
        {src ? (
          <img src={src} alt="Profile preview" className="size-20 rounded-full border border-line object-cover" onError={() => setSrc(null)} />
        ) : (
          <div className="grid size-20 place-items-center rounded-full border border-dashed border-line text-xs text-muted">No photo</div>
        )}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={working} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = '' }} className="text-sm" />
        {src && (
          <button type="button" disabled={working} onClick={() => void remove()} className="min-h-11 rounded-full border border-line px-4 text-sm font-medium">
            Remove
          </button>
        )}
      </div>
      {message && <p className="mt-2 text-sm text-red-700">{message}</p>}
    </div>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-[0.12em] text-muted uppercase">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  )
}

function EditorField({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-medium">
      {label}
      {children}
      {error ? <span className="mt-2 block text-sm font-normal text-clay">{error}</span> : null}
    </label>
  )
}
