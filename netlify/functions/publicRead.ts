import { handlePublicPhotographers, publicJson } from '../../src/lib/publicPhotographerApi.ts'
import { database } from './leadHttp.ts'
import { cachedRead } from './openWork.ts'

/** The public photographer routes, answered from Blobs until something changes. */
export async function readPhotographers(req: Request): Promise<Response> {
  if (req.method !== 'GET') return handlePublicPhotographers(req, database())
  const url = new URL(req.url)
  const asked = ['specialty', 'limit', 'region'].map((name) => (url.searchParams.get(name) ?? '').slice(0, 60))
  const found = await cachedRead(`${url.origin}${url.pathname}:${asked.join(':')}`, async () => {
    const response = await handlePublicPhotographers(req, database())
    const value = { status: response.status, body: (await response.json()) as unknown }
    return { value, keep: value.status === 200 || value.status === 404 }
  })
  return publicJson(found.status, found.body)
}
