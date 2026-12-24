export async function request(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } })
  if (response.status === 401) throw new Error('Your admin session expired. Sign in again.')
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : 'The photographer service is unavailable.')
  return data
}

export const post = (url: string, body: unknown) =>
  request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const when = (value: string | null) =>
  value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : ''
