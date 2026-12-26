import { useEffect, useState } from 'react'
import { funnelDevices, funnelPeriods, type DeviceCounts, type FunnelPeriod, type FunnelReport } from '../lib/funnel.ts'
import { request } from './adminRequest.ts'

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—')

export function FunnelAdmin() {
  const [period, setPeriod] = useState<FunnelPeriod>('today')
  const [source, setSource] = useState('facebook')
  const [report, setReport] = useState<FunnelReport | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setReport(null)
    setError('')
    request(`/api/admin/funnel?period=${period}&source=${encodeURIComponent(source)}`)
      .then((data) => {
        if (active) setReport(data as unknown as FunnelReport)
      })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'The funnel could not be loaded.')
      })
    return () => {
      active = false
    }
  }, [period, source])

  const sources = [...new Set(['facebook', source, ...(report?.sources ?? [])])].filter((value) => value !== 'all')

  return (
    <section>
      <h2 className="text-3xl">Booking funnel</h2>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {funnelPeriods.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={period === item.value}
            className={`inline-flex min-h-11 items-center rounded-full px-5 text-sm font-medium ${period === item.value ? 'bg-ink text-foam' : 'border border-line bg-foam text-ink hover:border-ink/30'}`}
            onClick={() => setPeriod(item.value)}
          >
            {item.label}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-2 text-sm">
          Source
          <select className="min-h-11 rounded-full border border-line bg-foam px-4 text-sm" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="all">All</option>
            {sources.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <p role="alert" className="mt-6 text-sm text-clay">
          {error}
        </p>
      ) : null}
      {!report && !error ? <p className="mt-6 text-muted">Loading funnel…</p> : null}
      {report ? <Report report={report} /> : null}
    </section>
  )
}

function Report({ report }: { report: FunnelReport }) {
  const rows = [
    { label: 'Visits', visits: report.visits, byDevice: report.visitsByDevice },
    ...report.steps.map((step) => ({ label: step.event, visits: step.visits, byDevice: step.byDevice })),
  ]
  return (
    <>
      <FunnelTable first="Step" rows={rows} total={report.visits} />
      <p className="mt-4 text-sm">Visits by app: {report.visitsByApp.map((item) => `${item.app} ${item.visits}`).join(' · ')}</p>
      <p className="mt-4 text-sm">Median time to ready: {report.readyMedianMs === null ? '—' : `${report.readyMedianMs} ms`}</p>
      <h3 className="mt-8 text-xl">Form errors by field</h3>
      {report.formErrors.length ? (
        <FunnelTable first="Field" rows={report.formErrors.map((item) => ({ label: item.field, visits: item.visits, byDevice: item.byDevice }))} total={report.visits} />
      ) : (
        <p className="mt-3 text-sm text-muted">None.</p>
      )}
      <h3 className="mt-8 text-xl">Bookings (all sources)</h3>
      <p className="mt-3 text-sm">
        Created: {report.bookings.created} · Paid: {report.bookings.paid} · Unpaid or expired: {report.bookings.unpaid}
      </p>
    </>
  )
}

function FunnelTable({ first, rows, total }: { first: string; rows: { label: string; visits: number; byDevice: DeviceCounts }[]; total: number }) {
  return (
    <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-foam">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            {[first, 'Visits', '%', ...funnelDevices].map((heading) => (
              <th key={heading} className="px-4 py-3 font-medium capitalize">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-line">
              <td className="px-4 py-2">{row.label}</td>
              <td className="px-4 py-2">{row.visits}</td>
              <td className="px-4 py-2">{percent(row.visits, total)}</td>
              {funnelDevices.map((device) => (
                <td key={device} className="px-4 py-2">
                  {row.byDevice[device]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
