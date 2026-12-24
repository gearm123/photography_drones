// The photographer rich menu (Available / Offline / My jobs / My earnings) and the LINE calls that publish it.
// Shared by scripts/line-rich-menu.mjs and the admin "Set up LINE menu" button.
// The image is pre-rendered (netlify/functions/assets/rich-menu.png, embedded in lineRichMenuImage.ts);
// `node scripts/line-rich-menu.mjs --regenerate` rebuilds both, so the function needs no image library.
const WIDTH = 2500
const HEIGHT = 843
const cells = [
  { label: 'Available', th: 'ว่าง', data: 'a=menu&m=available', text: 'Available', color: '#2f7d6d' },
  { label: 'Offline', th: 'ออฟไลน์', data: 'a=menu&m=offline', text: 'Offline', color: '#7a7a7a' },
  { label: 'My jobs', th: 'งานของฉัน', data: 'a=menu&m=jobs', text: 'My jobs', color: '#2c5f8a' },
  { label: 'My earnings', th: 'รายได้', data: 'a=menu&m=earnings', text: 'My earnings', color: '#b5651d' },
]
const cellWidth = WIDTH / cells.length

import { richMenuPng } from './lineRichMenuImage.ts'

export const richMenu = {
  size: { width: WIDTH, height: HEIGHT },
  selected: false,
  name: 'Tripframe photographer menu',
  chatBarText: 'Menu · เมนู',
  areas: cells.map((cell, index) => ({
    bounds: { x: Math.round(index * cellWidth), y: 0, width: Math.round(cellWidth), height: HEIGHT },
    action: { type: 'postback', data: cell.data, displayText: cell.text },
  })),
}

export const richMenuSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${cells
  .map(
    (cell, index) =>
      `<rect x="${index * cellWidth}" y="0" width="${cellWidth}" height="${HEIGHT}" fill="${cell.color}" stroke="#ffffff" stroke-width="6"/>` +
      `<text x="${index * cellWidth + cellWidth / 2}" y="${HEIGHT / 2}" font-family="sans-serif" font-size="96" font-weight="bold" fill="#ffffff" text-anchor="middle">${cell.label}</text>` +
      `<text x="${index * cellWidth + cellWidth / 2}" y="${HEIGHT / 2 + 110}" font-family="sans-serif" font-size="72" fill="#ffffff" text-anchor="middle">${cell.th}</text>`,
  )
  .join('')}</svg>`

/** Creates the menu, uploads its image, makes it the default for everyone, then reads the default back. Throws with LINE's status and message. */
export async function publishRichMenu(token: string): Promise<{ richMenuId: string; defaultRichMenuId: string }> {
  const call = async (url: string, init: RequestInit) => {
    const response = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers }, signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error(`LINE ${new URL(url).pathname} returned ${response.status}: ${(await response.text()).slice(0, 300)}`)
    return response
  }
  const image = Buffer.from(richMenuPng, 'base64')
  const created = (await (await call('https://api.line.me/v2/bot/richmenu', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(richMenu) })).json()) as { richMenuId: string }
  await call(`https://api-data.line.me/v2/bot/richmenu/${created.richMenuId}/content`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(image) })
  await call(`https://api.line.me/v2/bot/user/all/richmenu/${created.richMenuId}`, { method: 'POST', headers: {} })
  const current = (await (await call('https://api.line.me/v2/bot/user/all/richmenu', { method: 'GET', headers: {} })).json()) as { richMenuId?: string }
  return { richMenuId: created.richMenuId, defaultRichMenuId: current.richMenuId ?? '' }
}
