import { useCallback, useEffect, useState } from 'react'
import { bookingTotal, defaultPricing, pricingWarnings, serviceTierNames, validatePricing, type PricingConfig } from '../lib/pricing.ts'

const fieldClass = 'mt-1 w-full rounded-2xl border border-line bg-foam px-3 py-2 text-base text-ink outline-none'

type Draft = {
  country: string
  currency: string
  defaultHours: string
  minHours: string
  maxHours: string
  active: boolean
  noShowFee: string
  lateCancelFee: string
  cancelFreeWindowNowMinutes: string
  cancelFreeHoursScheduled: string
  tiers: Record<string, { firstHourPrice: string; extraHourPrice: string; payFirstHour: string; payExtraHour: string }>
}

function toDraft(config: PricingConfig): Draft {
  return {
    country: config.country,
    currency: config.currency,
    defaultHours: String(config.defaultHours),
    minHours: String(config.minHours),
    maxHours: String(config.maxHours),
    active: config.active,
    noShowFee: config.noShowFee == null ? '' : String(config.noShowFee),
    lateCancelFee: config.lateCancelFee == null ? '' : String(config.lateCancelFee),
    cancelFreeWindowNowMinutes: String(config.cancelFreeWindowNowMinutes),
    cancelFreeHoursScheduled: String(config.cancelFreeHoursScheduled),
    tiers: Object.fromEntries(
      config.tiers.map((tier) => [
        tier.id,
        {
          firstHourPrice: String(tier.firstHourPrice),
          extraHourPrice: String(tier.extraHourPrice),
          payFirstHour: String(tier.payFirstHour),
          payExtraHour: String(tier.payExtraHour),
        },
      ]),
    ),
  }
}

/** Empty or non-numeric fields become NaN, which validatePricing rejects. */
function toConfig(draft: Draft): unknown {
  const num = (value: string) => (value.trim() === '' ? NaN : Number(value))
  return {
    country: draft.country,
    currency: draft.currency,
    defaultHours: num(draft.defaultHours),
    minHours: num(draft.minHours),
    maxHours: num(draft.maxHours),
    active: draft.active,
    // An empty fee means the service's first-hour price.
    noShowFee: draft.noShowFee.trim() === '' ? null : num(draft.noShowFee),
    lateCancelFee: draft.lateCancelFee.trim() === '' ? null : num(draft.lateCancelFee),
    cancelFreeWindowNowMinutes: num(draft.cancelFreeWindowNowMinutes),
    cancelFreeHoursScheduled: num(draft.cancelFreeHoursScheduled),
    tiers: Object.entries(draft.tiers).map(([id, tier]) => ({
      id,
      firstHourPrice: num(tier.firstHourPrice),
      extraHourPrice: num(tier.extraHourPrice),
      payFirstHour: num(tier.payFirstHour),
      payExtraHour: num(tier.payExtraHour),
    })),
  }
}

async function request(url: string, init?: RequestInit): Promise<{ pricing?: unknown }> {
  const response = await fetch(url, init)
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as { pricing?: unknown; error?: string } | null
  if (!response.ok || !data) throw new Error(data?.error ?? 'The pricing service is unavailable.')
  return data
}

export function PricingAdmin() {
  const [configs, setConfigs] = useState<PricingConfig[] | null>(null)
  const [editing, setEditing] = useState<{ draft: Draft; isNew: boolean } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setConfigs(((await request('/api/admin/pricing')).pricing ?? []) as PricingConfig[])
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The pricing service is unavailable.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function save(config: PricingConfig) {
    setBusy(true)
    setError('')
    try {
      await request('/api/admin/pricing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(config),
      })
      setEditing(null)
      await load()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The prices could not be saved.')
    }
    setBusy(false)
  }

  const checked = editing ? validatePricing(toConfig(editing.draft)) : null
  const warnings = checked?.ok ? pricingWarnings(checked.value) : []
  const duplicate = Boolean(editing?.isNew && configs?.some((item) => item.country.toLowerCase() === editing.draft.country.trim().toLowerCase()))

  function setField(patch: Partial<Draft>) {
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current))
  }

  function setTier(id: string, patch: Partial<Draft['tiers'][string]>) {
    setEditing((current) =>
      current ? { ...current, draft: { ...current.draft, tiers: { ...current.draft.tiers, [id]: { ...current.draft.tiers[id]!, ...patch } } } } : current,
    )
  }

  return (
    <section aria-labelledby="pricing">
      <h2 id="pricing" className="text-3xl">
        Pricing
      </h2>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        Prices are per country. New prices apply to new bookings within about a minute; existing bookings keep their totals. A country that is inactive
        uses the Thailand prices.
      </p>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-clay">
          {error}
        </p>
      ) : null}
      {configs === null ? (
        error ? null : <p className="mt-6 text-muted">Loading prices…</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {configs.map((config) => (
            <li key={config.country} className="flex flex-wrap items-center justify-between gap-3 rounded-[1.4rem] border border-line bg-foam p-4 sm:p-5">
              <div>
                <h3 className="text-xl">
                  {config.country} <span className="text-sm text-muted">· {config.currency} · {config.active ? 'Active' : 'Inactive'}</span>
                </h3>
                <p className="mt-1 text-sm text-muted">
                  {config.tiers.map((tier) => `${tier.id} ${tier.firstHourPrice}/${tier.extraHourPrice}`).join(' · ')}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" disabled={busy} className="min-h-11 rounded-full border border-line px-4 text-sm font-medium" onClick={() => setEditing({ draft: toDraft(config), isNew: false })}>
                  Edit
                </button>
                <button type="button" disabled={busy} className="min-h-11 rounded-full border border-line px-4 text-sm font-medium" onClick={() => void save({ ...config, active: !config.active })}>
                  {config.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!editing ? (
        <button
          type="button"
          className="mt-4 min-h-11 rounded-full bg-sea px-5 text-sm font-medium text-foam hover:bg-sea-deep"
          onClick={() => setEditing({ draft: toDraft({ ...defaultPricing, country: '', active: false }), isNew: true })}
        >
          Add a country
        </button>
      ) : (
        <form
          className="mt-6 rounded-[1.4rem] border border-line bg-foam p-5 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault()
            if (checked?.ok && !duplicate) void save(checked.value)
          }}
        >
          <h3 className="text-2xl">{editing.isNew ? 'New country (inactive until you activate it)' : `Edit ${editing.draft.country}`}</h3>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <label className="text-sm font-medium">
              Country
              <input className={fieldClass} value={editing.draft.country} readOnly={!editing.isNew} onChange={(event) => setField({ country: event.target.value })} />
            </label>
            <label className="text-sm font-medium">
              Currency
              <input className={fieldClass} value={editing.draft.currency} maxLength={3} onChange={(event) => setField({ currency: event.target.value })} />
            </label>
            <span />
            {(['minHours', 'defaultHours', 'maxHours'] as const).map((key) => (
              <label key={key} className="text-sm font-medium">
                {key === 'minHours' ? 'Min hours' : key === 'defaultHours' ? 'Default hours' : 'Max hours'}
                <input className={fieldClass} inputMode="numeric" value={editing.draft[key]} onChange={(event) => setField({ [key]: event.target.value })} />
              </label>
            ))}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-4">
            {(
              [
                ['noShowFee', 'No-show fee (empty = first-hour price)'],
                ['lateCancelFee', 'Late-cancel fee (empty = first-hour price)'],
                ['cancelFreeWindowNowMinutes', 'Free cancel, "now" (minutes after assignment)'],
                ['cancelFreeHoursScheduled', 'Free cancel, scheduled (hours before start)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="text-sm font-medium">
                {label}
                <input className={fieldClass} inputMode="numeric" value={editing.draft[key]} onChange={(event) => setField({ [key]: event.target.value })} />
              </label>
            ))}
          </div>
          <div className="mt-6 space-y-4">
            {(Object.keys(serviceTierNames) as (keyof typeof serviceTierNames)[]).map((id) => {
              const tier = editing.draft.tiers[id]!
              const totals = checked?.ok ? checked.value.tiers.find((item) => item.id === id) : null
              return (
                <fieldset key={id} className="rounded-2xl border border-line p-4">
                  <legend className="px-2 text-sm font-medium">{serviceTierNames[id]}</legend>
                  <div className="grid gap-3 sm:grid-cols-4">
                    {(
                      [
                        ['firstHourPrice', 'Customer: first hour'],
                        ['extraHourPrice', 'Customer: each extra hour'],
                        ['payFirstHour', 'Pay: first hour'],
                        ['payExtraHour', 'Pay: each extra hour'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="text-sm">
                        {label}
                        <input className={fieldClass} inputMode="numeric" value={tier[key]} onChange={(event) => setTier(id, { [key]: event.target.value })} />
                      </label>
                    ))}
                  </div>
                  <p className="mt-3 text-sm text-muted">
                    {totals
                      ? [1, 2, 3, 4].map((hours) => `${hours}h: ${bookingTotal(totals, hours).toLocaleString('en')} ${checked?.ok ? checked.value.currency : ''}`).join(' · ')
                      : 'Fix the errors to see example totals.'}
                  </p>
                </fieldset>
              )
            })}
          </div>
          <label className="mt-4 flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={editing.draft.active} onChange={(event) => setField({ active: event.target.checked })} />
            Active (customers in this country see these prices)
          </label>
          {checked && !checked.ok ? <p className="mt-3 text-sm text-clay">{checked.error}</p> : null}
          {duplicate ? <p className="mt-3 text-sm text-clay">That country already exists. Edit it instead.</p> : null}
          {warnings.map((warning) => (
            <p key={warning} className="mt-2 text-sm text-clay">
              Warning: {warning}
            </p>
          ))}
          <div className="mt-6 flex gap-2">
            <button type="submit" disabled={busy || !checked?.ok || duplicate} className="min-h-11 rounded-full bg-sea px-5 text-sm font-medium text-foam hover:bg-sea-deep disabled:opacity-60">
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" disabled={busy} className="min-h-11 rounded-full border border-line px-5 text-sm font-medium" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
