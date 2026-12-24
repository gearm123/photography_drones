// The LINE parts of the Photographers tab: people who added the bot but are not matched yet, and the tools.
import { useState } from 'react'
import { post, when } from './adminRequest.ts'

const buttonClass = 'inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-medium hover:border-ink/30 disabled:opacity-60'

type UnknownFriend = {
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

export type LineFriends = { users: UnknownFriend[]; photographers: { id: string; name: string }[] }

export function UnknownLineFriends({ users, photographers, reload }: LineFriends & { reload: () => Promise<void> }) {
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function act(key: string, run: () => Promise<string>) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      setNotice(await run())
    } catch (problem) {
      setError(problem instanceof Error ? problem.message.replace('already linked', 'already on LINE') : 'The action failed.')
    }
    await reload()
    setBusy('')
  }

  const match = (user: UnknownFriend, photographerId: string) =>
    act(user.userId, async () => {
      // The suggested match goes through "confirm", which the server checks against the phone again.
      if (photographerId === user.suggestion?.id) await post('/api/admin/dispatch/line-confirm', { userId: user.userId })
      else await post('/api/admin/dispatch/line-assign', { userId: user.userId, photographerId })
      return 'Matched. They are now on LINE.'
    })

  const resend = (user: UnknownFriend) =>
    act(`form:${user.userId}`, async () => {
      const data = await post('/api/admin/dispatch/line-onboard', { userId: user.userId })
      if (Number(data.failed)) throw new Error('LINE did not accept the message.')
      return 'Form sent.'
    })

  return (
    <div className="mt-6 text-sm">
      {notice ? <p role="status" className="mb-3 text-muted">{notice}</p> : null}
      {error ? <p role="alert" className="mb-3 text-clay">{error}</p> : null}
      {users.length === 0 ? <p className="text-muted">Nobody here.</p> : null}
      <ul className="space-y-3">
        {users.map((user) => {
          const chosen = picked[user.userId] ?? user.suggestion?.id ?? ''
          return (
            <li key={user.userId} className="rounded-2xl border border-line bg-foam p-4">
              <p className="font-medium">{user.displayName ?? 'Unknown name'}</p>
              <p className="mt-1 text-muted">
                Last active {when(user.seenAt)} · {user.formOpenedAt ? `opened the form ${when(user.formOpenedAt)}` : 'has not opened the form'}
              </p>
              <p className="mt-1">
                {user.submittedAt ? (
                  <>
                    Entered: <strong>{user.enteredName}</strong> · {user.enteredPhone} · sent {when(user.submittedAt)}
                  </>
                ) : (
                  <span className="text-muted">{user.language ? 'No form yet' : 'No language chosen yet'}</span>
                )}
              </p>
              <p className="mt-1 text-muted">
                {user.onboardingSentAt ? `We sent the form ${when(user.onboardingSentAt)}` : 'We have not sent the form'}
                {user.onboardingSendOk === false ? <span className="text-clay"> · LINE refused</span> : null}
              </p>
              {user.suggestion ? <p className="mt-2">Suggested match (same phone): <strong>{user.suggestion.name}</strong></p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <select
                  aria-label={`Photographer for ${user.displayName ?? user.userId}`}
                  className="min-h-11 max-w-full rounded-full border border-line bg-white px-3"
                  value={chosen}
                  onChange={(event) => setPicked((current) => ({ ...current, [user.userId]: event.target.value }))}
                >
                  <option value="">Choose a photographer</option>
                  {photographers.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
                <button type="button" className={buttonClass} disabled={Boolean(busy) || !chosen} onClick={() => void match(user, chosen)}>
                  {busy === user.userId ? 'Saving…' : 'This is them'}
                </button>
                <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void resend(user)}>
                  {busy === `form:${user.userId}` ? 'Sending…' : 'Resend form'}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function LineTools({
  lineDaily,
  lineEvents,
  waiting,
  reload,
}: {
  /** New applications made in LINE per day, newest first. */
  lineDaily: { date: string; count: number }[]
  /** /line bridge page events over the last 7 days. */
  lineEvents: { platform: string; event: string; count: number }[]
  /** Unknown LINE friends, for "Resend LINE form to all". */
  waiting: number
  reload: () => Promise<void>
}) {
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  async function sendAll() {
    setBusy('all')
    setResult(null)
    try {
      const data = await post('/api/admin/dispatch/line-onboard', { all: true })
      setResult({ ok: Number(data.failed) === 0, text: `LINE form sent to ${String(data.sent)}${Number(data.failed) ? `, ${String(data.failed)} failed` : ''}.` })
      await reload()
    } catch (problem) {
      setResult({ ok: false, text: problem instanceof Error ? problem.message : 'The form could not be sent.' })
    }
    setBusy('')
  }

  async function setUpMenu() {
    setBusy('menu')
    setResult(null)
    try {
      const data = await post('/api/admin/dispatch/line-menu', {})
      setResult({ ok: true, text: `LINE menu created. Default menu id: ${String(data.defaultRichMenuId || 'none')}` })
    } catch (problem) {
      setResult({ ok: false, text: problem instanceof Error ? problem.message : 'The LINE menu could not be set up.' })
    }
    setBusy('')
  }

  return (
    <details className="mt-10 rounded-2xl border border-line p-4 text-sm">
      <summary className="min-h-11 cursor-pointer font-medium">Tools and statistics</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={Boolean(busy) || waiting === 0} onClick={() => void sendAll()}>
          {busy === 'all' ? 'Sending…' : 'Resend LINE form to all'}
        </button>
        <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => void setUpMenu()}>
          {busy === 'menu' ? 'Setting up…' : 'Set up LINE menu'}
        </button>
      </div>
      <p className="mt-2 text-muted">“Resend LINE form to all” goes to unknown LINE friends who have not sent the form yet.</p>
      {result ? (
        <p role={result.ok ? 'status' : 'alert'} className={`mt-2 break-words ${result.ok ? 'text-muted' : 'text-clay'}`}>{result.text}</p>
      ) : null}
      <p className="mt-4 text-muted">
        New LINE applications per day: {lineDaily.length === 0 ? 'none yet' : lineDaily.map((day) => `${day.date.slice(5)}: ${day.count}`).join(' · ')}
      </p>
      <div className="mt-2 text-muted">
        <p>LINE page, last 7 days:</p>
        {[['iphone', 'iPhone'], ['android', 'Android']].map(([platform, label]) => {
          const count = (event: string) => lineEvents.find((item) => item.platform === platform && item.event === event)?.count ?? 0
          return (
            <p key={platform}>
              {label}: {count('view')} views · {count('stay')} stayed · {count('tap')} taps · {count('left')} left
            </p>
          )
        })}
      </div>
    </details>
  )
}
