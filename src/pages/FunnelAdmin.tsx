import { useCallback, useEffect, useRef, useState } from 'react'
import { funnelDevices, funnelPeriods, type DeviceCounts, type FunnelPeriod, type FunnelReport, type NotReady, type Tally, type VisitRow } from '../lib/funnel.ts'
import { request } from './adminRequest.ts'
import { RefreshBar, useRefresh } from './useRefresh.tsx'

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—')

export function FunnelAdmin() {
  const [period, setPeriod] = useState<FunnelPeriod>('today')
  const [source, setSource] = useState('facebook')
  const [country, setCountry] = useState('all')
  const [report, setReport] = useState<FunnelReport | null>(null)
  const [error, setError] = useState('')

  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  // Only the answer to the latest question is shown.
  const latest = useRef(0)

  const load = useCallback(async () => {
    const asked = ++latest.current
    try {
      const data = await request(`/api/admin/funnel?period=${period}&source=${encodeURIComponent(source)}&country=${encodeURIComponent(country)}`)
      if (asked !== latest.current) return
      setReport(data as unknown as FunnelReport)
      setError('')
      setUpdatedAt(new Date())
    } catch (failure) {
      if (asked === latest.current) setError(failure instanceof Error ? failure.message : 'The funnel could not be loaded.')
    }
  }, [period, source, country])

  useEffect(() => {
    setReport(null)
    setError('')
    void load()
  }, [load])
  const { live, refresh } = useRefresh(load)

  const sources = [...new Set(['facebook', source, ...(report?.sources ?? [])])].filter((value) => value !== 'all')
  const countries = [...new Set([country, ...(report?.countries ?? [])])].filter((value) => value !== 'all')

  return (
    <section>
      <h2 className="text-3xl">Booking funnel</h2>
      <RefreshBar updatedAt={updatedAt} live={live} refresh={refresh} />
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
        <label className="ml-2 flex items-center gap-2 text-sm">
          Country
          <select className="min-h-11 rounded-full border border-line bg-foam px-4 text-sm" value={country} onChange={(event) => setCountry(event.target.value)}>
            <option value="all">All</option>
            {countries.map((value) => (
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
    ...report.steps.flatMap((step) => [
      { label: step.event, visits: step.visits, byDevice: step.byDevice },
      // What was touched sits indented under "interact".
      ...(step.event === 'interact' ? report.touches.map((touch) => ({ label: touch.detail, visits: touch.visits, byDevice: touch.byDevice, sub: true })) : []),
    ]),
  ]
  return (
    <>
      <FunnelTable first="Step" rows={rows} total={report.visits} />
      <p className="mt-4 text-sm">Hidden copies: {report.hiddenCopies}</p>
      <p className="mt-1 text-sm text-muted">Opened hidden and never ready. Not counted anywhere else on this tab.</p>
      <p className="mt-4 text-sm">Visits by app: {report.visitsByApp.map((item) => `${item.app} ${item.visits}`).join(' · ')}</p>
      <p className="mt-4 text-sm">Median time to ready: {report.readyMedianMs === null ? '—' : `${report.readyMedianMs} ms`}</p>
      <h3 className="mt-8 text-xl">By country</h3>
      <p className="mt-1 text-sm text-muted">All countries for this period and source.</p>
      <SimpleTable
        headings={['Country', 'Visits', 'Ready', '% ready']}
        rows={report.byCountry.map((item) => [item.country, item.visits, item.ready, percent(item.ready, item.visits)])}
      />
      <h3 className="mt-8 text-xl">Visits without ready</h3>
      {report.notReady.length ? <NotReadyTable groups={report.notReady} /> : <p className="mt-3 text-sm text-muted">None.</p>}
      <h3 className="mt-8 text-xl">JavaScript errors</h3>
      {report.jsErrors.length ? (
        <SimpleTable
          headings={['', ...report.jsErrors.map((group) => group.device)]}
          rows={[
            ['Visits', ...report.jsErrors.map((group) => group.visits)],
            ['Kind', ...report.jsErrors.map((group) => listed(group.errors))],
            ['Where', ...report.jsErrors.map((group) => listed(group.wheres))],
          ]}
        />
      ) : (
        <p className="mt-3 text-sm text-muted">None.</p>
      )}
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
      <h3 className="mt-8 text-xl">Visits</h3>
      <p className="mt-1 text-sm text-muted">Newest first, up to 200. Thailand time.</p>
      {report.visitList.length ? <VisitTable visits={report.visitList} /> : <p className="mt-3 text-sm text-muted">None.</p>}
    </>
  )
}

const listed = (tally: Tally) => tally.map((item) => `${item.value} ${item.visits}`).join(' · ') || '—'

function NotReadyTable({ groups }: { groups: NotReady[] }) {
  const lines: [string, (group: NotReady) => string | number][] = [
    ['Visits', (group) => group.visits],
    ['Median ms at left', (group) => group.leftMedianMs ?? '—'],
    ['Last stage', (group) => listed(group.stages)],
    ['Browser versions', (group) => listed(group.browserVersions)],
    ['Net', (group) => listed(group.nets)],
    ['js_error', (group) => listed(group.errors)],
  ]
  return <SimpleTable headings={['', ...groups.map((group) => group.device)]} rows={lines.map(([label, value]) => [label, ...groups.map(value)])} />
}

const seconds = (ms: number | null) => (ms === null ? '—' : (ms / 1000).toFixed(1))

function VisitTable({ visits }: { visits: VisitRow[] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-foam">
      <table className="w-full whitespace-nowrap text-left text-sm">
        <thead className="text-muted">
          <tr>
            {['Thailand time', 'Device', 'In-app browser', 'Browser version', 'Opened hidden', 'Furthest step', 'Ready after (s)', 'Left after (s)', 'Error type', 'Touched'].map((heading) => (
              <th key={heading} className="px-4 py-3 font-medium">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visits.map((visit, index) => (
            <tr key={index} className="border-t border-line">
              {[
                visit.time,
                visit.device,
                visit.app,
                visit.browserVersion ?? '—',
                visit.hidden === null ? '—' : visit.hidden ? 'yes' : 'no',
                visit.step,
                seconds(visit.readyMs),
                seconds(visit.leftMs),
                visit.errors.join(', ') || '—',
                visit.touched.join(', ') || '—',
              ].map((cell, column) => (
                <td key={column} className="px-4 py-2">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The first cell of each row names it. */
function SimpleTable({ headings, rows }: { headings: string[]; rows: (string | number)[][] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-foam">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            {headings.map((heading) => (
              <th key={heading} className="px-4 py-3 font-medium capitalize">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-t border-line align-top">
              {row.map((cell, index) => (
                <td key={headings[index]} className="px-4 py-2">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FunnelTable({ first, rows, total }: { first: string; rows: { label: string; visits: number; byDevice: DeviceCounts; sub?: boolean }[]; total: number }) {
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
            <tr key={row.sub ? `touch-${row.label}` : row.label} className={`border-t border-line ${row.sub ? 'text-muted' : ''}`}>
              <td className={row.sub ? 'py-2 pl-9 pr-4' : 'px-4 py-2'}>{row.sub ? `touched ${row.label}` : row.label}</td>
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
