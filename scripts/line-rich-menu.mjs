// Creates the photographer rich menu on the LINE channel and makes it the default for everyone:
// Available / Offline / My jobs / My earnings.
//
//   LINE_CHANNEL_ACCESS_TOKEN=... node scripts/line-rich-menu.mjs
//   node scripts/line-rich-menu.mjs --dry-run <folder>   writes the menu image and JSON, calls nothing
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const WIDTH = 2500
const HEIGHT = 843
const cells = [
  { label: 'Available', th: 'ว่าง', data: 'a=menu&m=available', text: 'Available', color: '#2f7d6d' },
  { label: 'Offline', th: 'ออฟไลน์', data: 'a=menu&m=offline', text: 'Offline', color: '#7a7a7a' },
  { label: 'My jobs', th: 'งานของฉัน', data: 'a=menu&m=jobs', text: 'My jobs', color: '#2c5f8a' },
  { label: 'My earnings', th: 'รายได้', data: 'a=menu&m=earnings', text: 'My earnings', color: '#b5651d' },
]
const cellWidth = WIDTH / cells.length

const menu = {
  size: { width: WIDTH, height: HEIGHT },
  selected: true,
  name: 'Tripframe photographer menu',
  chatBarText: 'Menu · เมนู',
  areas: cells.map((cell, index) => ({
    bounds: { x: Math.round(index * cellWidth), y: 0, width: Math.round(cellWidth), height: HEIGHT },
    action: { type: 'postback', data: cell.data, displayText: cell.text },
  })),
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${cells
  .map(
    (cell, index) =>
      `<rect x="${index * cellWidth}" y="0" width="${cellWidth}" height="${HEIGHT}" fill="${cell.color}" stroke="#ffffff" stroke-width="6"/>` +
      `<text x="${index * cellWidth + cellWidth / 2}" y="${HEIGHT / 2}" font-family="sans-serif" font-size="96" font-weight="bold" fill="#ffffff" text-anchor="middle">${cell.label}</text>` +
      `<text x="${index * cellWidth + cellWidth / 2}" y="${HEIGHT / 2 + 110}" font-family="sans-serif" font-size="72" fill="#ffffff" text-anchor="middle">${cell.th}</text>`,
  )
  .join('')}</svg>`

const image = await sharp(Buffer.from(svg)).png().toBuffer()

if (process.argv[2] === '--dry-run') {
  const folder = process.argv[3]
  if (!folder) throw new Error('Pass a folder: node scripts/line-rich-menu.mjs --dry-run <folder>')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'rich-menu.png'), image)
  writeFileSync(join(folder, 'rich-menu.json'), JSON.stringify(menu, null, 2))
  console.log(`Wrote ${join(folder, 'rich-menu.png')} (${image.length} bytes) and rich-menu.json`)
} else {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()
  if (!token) throw new Error('Set LINE_CHANNEL_ACCESS_TOKEN.')
  const call = async (url, init) => {
    const response = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } })
    if (!response.ok) throw new Error(`${url} returned ${response.status}: ${await response.text()}`)
    return response
  }
  const created = await (await call('https://api.line.me/v2/bot/richmenu', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(menu) })).json()
  await call(`https://api-data.line.me/v2/bot/richmenu/${created.richMenuId}/content`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: image })
  await call(`https://api.line.me/v2/bot/user/all/richmenu/${created.richMenuId}`, { method: 'POST', headers: {} })
  console.log(`Rich menu ${created.richMenuId} created and set as the default.`)
}
