import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'
import { fetchLivePricing, priceCacheWaitMs } from './livePricing.mjs'

const distIndex = path.resolve('dist/index.html')
const serverEntry = path.resolve('dist-server/entry-server.js')
const template = readFileSync(distIndex, 'utf8')

if (!template.includes('<!--app-html-->') || !template.includes('<!--seo:start-->') || !template.includes('<!--seo:end-->')) {
  throw new Error('Prerender placeholders missing from dist/index.html')
}

const { render, seoHead, htmlTag, publicPricing, setBuildPricing, supportEmail, SITE_ORIGIN, BOOKING_URL, INDEXABLE_LOCALES, localeUrl, landingSlugs, renderLanding, delivery, photoAnswer, photoQuestion } = await import(pathToFileURL(serverEntry).href)

// The admin is the one source of prices. This must run before any page is rendered.
await new Promise((resolve) => setTimeout(resolve, priceCacheWaitMs(process.env)))
const livePricing = await fetchLivePricing(`${SITE_ORIGIN}/api/pricing?country=Thailand`)
setBuildPricing(livePricing)
console.log(`Prices in the pages: ${livePricing ? 'live' : 'built-in defaults'}`)

function applyHead(html, kind) {
  return html
    .replace('<html lang="en">', htmlTag(kind))
    .replace(/<!--seo:start-->[\s\S]*?<!--seo:end-->/, `<!--seo:start-->\n${seoHead(kind)}\n    <!--seo:end-->`)
}

function page(kind) {
  const body = kind === 'admin' ? '' : render(kind).replace(/<link rel="preload" as="image"[^>]*>/g, '')
  let html = applyHead(template, kind).replace('<!--app-html-->', body)
  if (kind === 'admin') html = html.replace(/<link rel="preload" as="image"[\s\S]*?\/>\s*/g, '')
  return html
}

const english = page('en')
const visible = english.replaceAll('<!-- -->', '')
if (!visible.includes('Your Trip Deserves More Than Selfies.')) {
  throw new Error('Prerendered HTML is missing the headline')
}
if (!visible.includes('Join Our Photographer Network') || !visible.includes(`href="${BOOKING_URL}"`) || !visible.includes('Book a photographer')) {
  throw new Error('Prerendered HTML is missing the photographer form or the booking button')
}
if (visible.includes('App Store') || visible.includes('still being built') || !visible.includes('id="photographers"')) {
  throw new Error('Prerendered HTML mentions unreleased apps or lost the #photographers section')
}
if (!visible.includes('Why photographers join Tripframe.') || !visible.includes('All levels are welcome') || !visible.includes('Koh Samui')) {
  throw new Error('Prerendered HTML is missing the photographer program')
}
if (!visible.includes('Photographer questions.') || !visible.includes(supportEmail)) {
  throw new Error('Prerendered HTML is missing photographer support')
}
if (visible.includes('Get Early Access') || visible.includes('id="travelers"')) {
  throw new Error('Prerendered HTML still includes the traveler signup form')
}
if (!visible.includes('Language selection') || !visible.includes('>EN<') || !visible.includes('href="/he/"') || !visible.includes('href="/fr/"') || !visible.includes('href="/ru/"') || !visible.includes('href="/th/"')) {
  throw new Error('Prerendered HTML is missing the language links')
}
if (!visible.includes(`rel="canonical" href="${SITE_ORIGIN}/"`) || !visible.includes('"@type":"FAQPage"') || !visible.includes('hreflang="x-default"')) {
  throw new Error('Prerendered HTML is missing search metadata')
}

writeFileSync(distIndex, english)

for (const locale of ['he', 'fr', 'ru', 'th']) {
  const html = page(locale)
  if (!html.includes(`lang="${locale}"`) || !html.includes('"@type":"FAQPage"') || !html.includes(`hreflang="${locale}"`)) {
    throw new Error(`Prerendered ${locale} page is missing search metadata`)
  }
  const directory = path.resolve('dist', locale)
  mkdirSync(directory, { recursive: true })
  writeFileSync(path.join(directory, 'index.html'), html)
}

const admin = page('admin')
if (!admin.includes('noindex, nofollow') || admin.includes('Your Trip Deserves More Than Selfies.')) {
  throw new Error('Admin page is still indexable or still contains the public homepage')
}
mkdirSync(path.resolve('dist/admin'), { recursive: true })
writeFileSync(path.resolve('dist/admin/index.html'), admin)

// Customer landing pages: the homepage's head (fonts, styles) with their own tags, and no app script.
for (const slug of landingSlugs) {
  const { head, body } = renderLanding(slug)
  const html = template
    .replace(/<!--seo:start-->[\s\S]*?<!--seo:end-->/, () => head)
    .replace(/<script\b(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/script>\s*/g, (tag) => (tag.includes('application/ld+json') ? tag : ''))
    .replace(/<link\s+rel="(?:preload|modulepreload)"[\s\S]*?\/?>\s*/g, '')
    .replace('<!--app-html-->', () => body)
    .replace('</body>', '  <script src="/live-prices.js" defer></script>\n  </body>')
  if (!html.includes('<h1') || !html.includes('"@type":"FAQPage"') || !html.includes('rel="stylesheet"') || html.includes('type="module"')) {
    throw new Error(`Landing page ${slug} was not built correctly`)
  }
  mkdirSync(path.resolve('dist', slug), { recursive: true })
  writeFileSync(path.resolve('dist', slug, 'index.html'), html)
}

// Prices on the travelers page are the same ones the landing pages get. Drone is not on sale yet.
const pricing = publicPricing('thailand')
const priceList = '<ul id="prices">' + pricing.tiers.filter((tier) => tier.id !== 'drone').map((tier) => `<li data-service="${tier.id}"><strong>${tier.name}</strong> — from ฿${tier.firstHourPrice.toLocaleString('en-US')} first hour, +฿${tier.extraHourPrice.toLocaleString('en-US')} per extra hour</li>`).join('') + '</ul>'
const customersPath = path.resolve('dist/customers/index.html')
const customers = readFileSync(customersPath, 'utf8')
if (!customers.includes('<!--prices-->')) throw new Error('Customers page is missing the price placeholder')
writeFileSync(customersPath, customers.replace('<!--prices-->', priceList))

// The static files carry placeholders, so each address is set in one place: src/seo/site.ts and src/content/photographerOffer.ts.
function fillFile(file) {
  const filled = readFileSync(file, 'utf8')
    .replaceAll('{{SITE_ORIGIN}}', SITE_ORIGIN)
    .replaceAll('{{BOOKING_URL}}', BOOKING_URL)
    .replaceAll('{{SUPPORT_EMAIL}}', supportEmail)
    .replaceAll('{{PHOTO_QUESTION}}', photoQuestion)
    .replaceAll('{{PHOTO_ANSWER}}', photoAnswer)
  if (filled.includes('{{')) throw new Error(`Unfilled placeholder in ${file}`)
  writeFileSync(file, filled)
}
for (const name of ['customers/index.html', 'terms/index.html', 'refunds/index.html', 'privacy/index.html', 'line/index.html', 'robots.txt']) {
  fillFile(path.resolve('dist', name))
}

// The public pages search engines should list. Add new pages here; lastmod is the day the content last changed.
const languages = [...INDEXABLE_LOCALES.map((code) => [code, localeUrl(code)]), ['x-default', localeUrl('en')]]
  .map(([code, href]) => `    <xhtml:link rel="alternate" hreflang="${code}" href="${href}"/>\n`)
  .join('')
const sitemapPages = [
  ...INDEXABLE_LOCALES.map((code) => ({ url: localeUrl(code), lastmod: '2026-12-25', alternates: languages })),
  { url: `${SITE_ORIGIN}/customers/`, lastmod: '2026-12-25' },
  ...landingSlugs.map((slug) => ({ url: `${SITE_ORIGIN}/${slug}/`, lastmod: '2026-12-25' })),
  { url: `${SITE_ORIGIN}/privacy/`, lastmod: '2026-12-24' },
  { url: `${SITE_ORIGIN}/terms/`, lastmod: '2026-12-25' },
  { url: `${SITE_ORIGIN}/refunds/`, lastmod: '2026-12-25' },
]
writeFileSync(path.resolve('dist/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapPages.map((page) => `  <url>\n    <loc>${page.url}</loc>\n    <lastmod>${page.lastmod}</lastmod>\n${page.alternates ?? ''}  </url>\n`).join('')}</urlset>
`)

// The Google tag goes on public pages only. /admin, /pay, /payout-details and the 404 page never get it.
const gaId = loadEnv('production', process.cwd(), 'VITE_').VITE_GA_ID?.trim()
if (gaId) {
  if (!/^G-[A-Z0-9]+$/i.test(gaId)) throw new Error('VITE_GA_ID must look like G-XXXXXXXXXX')
  const pages = ['index.html', ...INDEXABLE_LOCALES.filter((code) => code !== 'en').map((code) => `${code}/index.html`), 'customers/index.html', 'privacy/index.html', 'terms/index.html', 'refunds/index.html', 'line/index.html', ...landingSlugs.map((slug) => `${slug}/index.html`)]
  for (const name of pages) {
    const file = path.resolve('dist', name)
    const banner = name === 'line/index.html' ? ' data-banner="top"' : ''
    writeFileSync(file, readFileSync(file, 'utf8').replace('</body>', `  <script src="/analytics.js" data-ga="${gaId}"${banner} defer></script>\n  </body>`))
  }
}

const privacy = readFileSync(path.resolve('dist/privacy/index.html'), 'utf8')
if (!privacy.includes('WebPage') || !privacy.includes('BreadcrumbList') || !privacy.includes(`rel="canonical" href="${SITE_ORIGIN}/privacy/"`)) {
  throw new Error('Privacy page is missing search metadata')
}

// Every customer page states the delivery terms.
for (const name of ['index.html', 'he/index.html', 'fr/index.html', 'ru/index.html', 'th/index.html', 'customers/index.html', 'terms/index.html', 'refunds/index.html', ...landingSlugs.map((slug) => `${slug}/index.html`)]) {
  const html = readFileSync(path.resolve('dist', name), 'utf8')
  if (!html.includes(`${delivery.photosPerHour} `) || !/WhatsApp|וואטסאפ/.test(html) || html.includes('Google Drive') || (!/^(terms|refunds)/.test(name) && !html.includes('"@type":"FAQPage"') && !html.includes('"@type": "FAQPage"'))) {
    throw new Error(`${name} is missing the photo delivery terms`)
  }
}

// What photographers owe Tripframe is not a customer term.
if (/tell Tripframe/i.test(photoAnswer)) throw new Error('Photographer wording reached the customer terms')

// Draft notes must never reach a public page.
for (const name of readdirSync(path.resolve('dist'), { recursive: true })) {
  if (name.endsWith('.html') && !name.startsWith('admin') && /to review|to be confirmed/i.test(readFileSync(path.resolve('dist', name), 'utf8'))) {
    throw new Error(`Draft note ("TO REVIEW" or "to be confirmed") left on ${name}`)
  }
}

// Search engines and share previews must only ever see the real domain.
for (const name of readdirSync(path.resolve('dist'), { recursive: true })) {
  if (/\.(html|xml|txt)$/.test(name) && /photography-invite\.netlify\.app|tripframe-book\.netlify\.app/.test(readFileSync(path.resolve('dist', name), 'utf8'))) {
    throw new Error(`Old address left on ${name}`)
  }
}

// Every page in the sitemap must redirect from the old address.
const redirects = readFileSync(path.resolve('netlify.toml'), 'utf8')
for (const { url } of sitemapPages) {
  const from = url.replace(SITE_ORIGIN, 'https://photography-invite.netlify.app')
  if (!redirects.includes(`from = "${from}"`) || !redirects.includes(`to = "${url}"`)) throw new Error(`netlify.toml does not redirect ${from}`)
}

console.log(`Prerendered public pages, sitemap and admin${gaId ? ' with the Google tag' : ''}`)
