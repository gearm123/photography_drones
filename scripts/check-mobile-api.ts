import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import adminLeads from '../netlify/functions/admin-leads.ts'
import { cancelBooking, cancelPreview, createBooking, readBooking, summary } from '../netlify/functions/bookingApi.ts'
import { lineAdminAlert, lineAdminNewBooking } from '../netlify/functions/adminLine.ts'
import { jobOfferText } from '../src/lib/dispatchMessages.ts'
import { logMessenger } from '../netlify/functions/dispatchStore.ts'
import { sendCustomerEmail } from '../netlify/functions/customerEmail.ts'
import { cancelQuote, captureBooking, refundBooking } from '../netlify/functions/bookingPayments.ts'
import { canTransition } from '../src/lib/bookingTransitions.ts'
import { createPaypalOrder, paypalLocale, paypalOrderLocale, paypalPayer } from '../netlify/functions/paypal.ts'
import { launchRegions, regionById, regionByIdOrName, regionFor } from '../src/lib/regions.ts'
import { customerBookingUrl } from '../src/lib/bookingLink.ts'
import { placeOf } from '../src/lib/publicPlace.ts'
import { route as bookingRoute } from '../netlify/functions/booking.ts'
import { scheduledStart } from '../src/lib/bookingRequest.ts'
import { handlePublicPhotographers, type QueryDatabase } from '../src/lib/publicPhotographerApi.ts'
import { lateCancelFee, noShowFee, bookingTotal, clearPricingCache, defaultPricing, loadPricing, pricingWarnings, publicPricing, toPublicPricing, validatePricing } from '../src/lib/pricing.ts'
import { profileVisibility } from '../src/lib/publicPhotographer.ts'
import { fetchPhotographer, fetchPhotographers, PhotographerApiError } from '../src/mobile/photographerApi.ts'

const privateLead = {
  id: '9',
  name: 'Ada Lens',
  email: 'secret@example.com',
  phone: '+351900000000',
  location: 'Chaweng',
  equipment: 'Secret camera',
  experience: 'Secret years',
  availability: 'Secret nights',
  workingAreas: 'Chaweng and Lamai',
  specialties: ['drone'],
  hourlyRateCents: '7550',
  currency: 'EUR',
  portfolioUrls: ['https://example.com/ada'],
  status: 'pending',
}

const tiers = publicPricing('Thailand').tiers
assert.deepEqual(
  tiers.map((tier) => [tier.id, tier.firstHourPrice, tier.extraHourPrice, tier.hourlyPrice]),
  [['phone', 1150, 600, 1150], ['camera', 2000, 1000, 2000], ['drone', 3000, 1500, 3000]],
)
assert.equal(JSON.stringify(tiers).includes('pay'), false)
assert.deepEqual(tiers.map((tier) => bookingTotal(tier, 1)), [1150, 2000, 3000])
assert.deepEqual(tiers.map((tier) => bookingTotal(tier, 3)), [2350, 4000, 6000])

assert.equal(JSON.stringify(toPublicPricing(defaultPricing)).includes('payFirstHour'), false)
assert.equal(validatePricing(defaultPricing).ok, true)
assert.equal(validatePricing({ ...defaultPricing, minHours: 5 }).ok, false)
assert.equal(validatePricing({ ...defaultPricing, tiers: defaultPricing.tiers.map((t) => ({ ...t, extraHourPrice: t.firstHourPrice + 1 })) }).ok, false)
assert.equal(validatePricing({ ...defaultPricing, tiers: defaultPricing.tiers.map((t) => ({ ...t, payFirstHour: 1.5 })) }).ok, false)
assert.deepEqual(pricingWarnings(defaultPricing), [])
const rows = [{ country: 'Thailand', currency: 'THB', default_hours: 2, min_hours: 1, max_hours: 8, active: true, tiers: JSON.stringify(defaultPricing.tiers.map((t) => ({ ...t, firstHourPrice: t.firstHourPrice + 50 }))) }]
let reads = 0
const pricingDb: QueryDatabase = { async sql() { reads += 1; return rows } }
clearPricingCache()
assert.equal((await loadPricing(pricingDb, 'Thailand')).tiers[0]?.firstHourPrice, 1200)
await loadPricing(pricingDb, 'thailand')
assert.equal(reads, 1)
const noRows: QueryDatabase = { async sql() { return [] } }
const failing: QueryDatabase = { async sql() { throw new Error('down') } }
clearPricingCache()
assert.equal((await loadPricing(noRows, 'Fiji')).tiers[0]?.firstHourPrice, 1150)
assert.equal((await loadPricing(failing, 'Fiji2')).tiers[0]?.firstHourPrice, 1150)
clearPricingCache()


// Dispatch bookings: regions, start window, status machine, and what the public booking read reveals.
const samui = { lat: 9.55, lng: 100.03 }
assert.equal(regionFor(samui.lat, samui.lng)?.id, 'koh-samui')
assert.equal(regionFor(40.4, -3.7), null)
const region = regionFor(samui.lat, samui.lng)!
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000)
assert.ok(scheduledStart(hoursFromNow(4.01).toISOString(), region))
assert.ok(scheduledStart(hoursFromNow(167.9).toISOString(), region))
assert.equal(scheduledStart(hoursFromNow(3.9).toISOString(), region), null)
assert.equal(scheduledStart(hoursFromNow(168.1).toISOString(), region), null)
assert.equal(scheduledStart('not a date', region), null)
// No zone: read as Bangkok time (UTC+7).
const bangkokLocal = new Date(Date.now() + 5 * 3600_000 + 7 * 3600_000).toISOString().slice(0, 16)
assert.ok(Math.abs(scheduledStart(bangkokLocal, region)!.getTime() - (Date.now() + 5 * 3600_000)) < 60_000)
assert.equal(canTransition('payment_pending', 'searching'), true)
assert.equal(canTransition('searching', 'assigned'), true)
assert.equal(canTransition('searching', 'completed'), false)
assert.equal(canTransition('completed', 'cancelled'), false)

process.env.PAYMENT_PROVIDER = 'mock'
const stored: Record<string, unknown>[] = []
const bookingDb: QueryDatabase = {
  async sql(strings, ...values) {
    const text = strings.join(' ')
    if (text.includes('INSERT INTO bookings')) {
      const row = { id: 1, reference: 'TF-4821', status: 'payment_pending', payment_provider: 'mock', total_amount: values[9], currency: 'THB', service: values[6], hours: values[7], start_at: values[11], mode: values[12], region_id: values[4], lat: values[13], lng: values[14], place_name: values[15], location_notes: values[16], pin: values[24], customer_token: values[20] }
      stored.push(row)
      return [row]
    }
    if (text.includes("SET status = 'cancelled'") && text.includes('RETURNING')) {
      if (extra.status !== values[1]) return []
      extra = { ...extra, status: 'cancelled' }
      return [{ id: 1 }]
    }
    if (text.startsWith('UPDATE bookings')) return []
    if (text.includes('FROM bookings b') || text.includes('SELECT * FROM bookings WHERE')) return stored.map((row) => ({ ...row, ...extra }))
    return []
  },
}
let extra: Record<string, unknown> = {}
const post = (body: unknown) => createBooking(new Request('http://x/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), bookingDb, 'http://x')
const request = { service: 'drone', hours: 2, mode: 'scheduled', startAt: hoursFromNow(5).toISOString(), location: { ...samui, placeName: 'Chaweng Beach', notes: 'By the pier' }, customerName: 'Tess', customerPhone: '+66812345678' }
assert.equal((await post({ ...request, startAt: hoursFromNow(200).toISOString() })).status, 400)
assert.equal((await post({ ...request, startAt: undefined })).status, 400)
assert.equal((await post({ ...request, location: { ...request.location, lat: 40.4, lng: -3.7 } })).status, 400)
assert.equal((await post({ ...request, mode: 'later' })).status, 400)
const made = await post(request)
assert.equal(made.status, 200)
const madeBody = (await made.json()) as { bookingId: string; customerToken: string; total: number }
assert.equal(madeBody.total, 4500)
assert.match(String(stored[0]?.pin), /^\d{4}$/)
assert.equal(stored[0]?.region_id, 'koh-samui')
assert.equal((await post({ ...request, mode: 'now', startAt: undefined })).status, 200)
assert.equal(stored[1]?.mode, 'now')

const read = async () => {
  const response = await readBooking(new Request(`http://x/api/bookings/1?token=${madeBody.customerToken}`), bookingDb)
  return (await response.json()) as Record<string, any>
}
const searching = { status: 'searching', photographer_name: 'Ada Lens', assigned_photographer_id: null, photographer_phone_normalized: '+66811111111' }
extra = searching
let seen = await read()
assert.equal(seen.pin, stored[0]?.pin)
assert.equal(seen.photographer, null)
assert.equal(JSON.stringify(seen).includes('Ada'), false)
extra = { ...searching, status: 'assigned', assigned_photographer_id: 9, photographer_rating: '4.5', photographer_photo_version: 17 }
seen = await read()
assert.deepEqual(seen.photographer, { firstName: 'Ada', photoUrl: 'http://x/api/photographer-photo/9?v=17', rating: 4.5, whatsappUrl: 'https://wa.me/66811111111' })
assert.equal(seen.location.placeName, 'Chaweng Beach')
const wrong = await readBooking(new Request('http://x/api/bookings/1?token=nope'), bookingDb)
assert.equal(wrong.status, 404)

// Fees and cancelling.
assert.equal(lateCancelFee(defaultPricing, 'drone'), 3000)
assert.equal(noShowFee({ ...defaultPricing, noShowFee: 700 }, 'drone'), 700)
assert.equal(validatePricing({ ...defaultPricing, lateCancelFee: 0 }).ok, false)
assert.equal(validatePricing({ ...defaultPricing, cancelFreeHoursScheduled: 100 }).ok, false)
const held = { status: 'assigned', mode: 'scheduled', service: 'camera', total_amount: 4000, authorization_id: 'AUTH1', created_at: new Date(), assigned_at: new Date() }
assert.deepEqual(cancelQuote({ ...held, start_at: hoursFromNow(30) }, defaultPricing), { cancellable: true, fee: 0, free: true })
assert.deepEqual(cancelQuote({ ...held, start_at: hoursFromNow(10) }, defaultPricing), { cancellable: true, fee: 2000, free: false })
assert.equal(cancelQuote({ ...held, mode: 'now', assigned_at: new Date(Date.now() - 2 * 60_000) }, defaultPricing).fee, 0)
assert.equal(cancelQuote({ ...held, mode: 'now', assigned_at: new Date(Date.now() - 9 * 60_000) }, defaultPricing).fee, 2000)
assert.equal(cancelQuote({ ...held, status: 'searching' }, defaultPricing).fee, 0)
assert.equal(cancelQuote({ ...held, status: 'in_progress' }, defaultPricing).cancellable, false)

const customerReq = (path: string, method: string) => new Request(`http://x/api/bookings/1/${path}?token=${madeBody.customerToken}`, { method })
extra = { status: 'in_progress' }
assert.equal((await cancelBooking(customerReq('cancel', 'POST'), bookingDb)).status, 409)
extra = { status: 'searching' }
assert.equal(((await (await cancelPreview(customerReq('cancel-preview', 'GET'), bookingDb)).json()) as { fee: number }).fee, 0)
assert.equal((await cancelBooking(customerReq('cancel', 'POST'), bookingDb)).status, 200)
assert.equal(extra.status, 'cancelled')
assert.equal((await cancelBooking(customerReq('cancel', 'POST'), bookingDb)).status, 409)

// PayPal calls, with fetch replaced.
process.env.PAYPAL_ENV = 'sandbox'
process.env.PAYPAL_CLIENT_ID = 'id'
process.env.PAYPAL_CLIENT_SECRET = 'secret'
const calls: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  const url = String(input)
  calls.push(`${url.replace('https://api-m.sandbox.paypal.com', '')} ${init?.body && url.includes('/v2/') ? init.body : ''}`.trim())
  return new Response(JSON.stringify(url.includes('oauth2') ? { access_token: 't', expires_in: 3600 } : { id: url.includes('reauthorize') ? 'AUTH2' : 'CAP1' }), { status: 200 })
}) as typeof fetch
try {
  extra = { id: 1, status: 'assigned', total_amount: 4000, currency: 'THB', authorization_id: 'AUTH1', authorized_at: new Date(Date.now() - 4 * 86_400_000), captured_amount: 2000, refunded_amount: 0 }
  assert.equal(await captureBooking(1, 2000, bookingDb), 2000)
  assert.deepEqual(calls.filter((call) => call.includes('/v2/')).map((call) => call.split(' ')[0]), ['/v2/payments/authorizations/AUTH1/reauthorize', '/v2/payments/authorizations/AUTH2/capture'])
  assert.ok(calls.some((call) => call.includes('"final_capture":true') && call.includes('"value":"2000.00"')))
  extra = { ...extra, capture_id: 'CAP1' }
  assert.equal(await refundBooking(1, 500, bookingDb), 500)
  await assert.rejects(() => refundBooking(1, 5000, bookingDb))
  assert.ok(calls.some((call) => call.startsWith('/v2/payments/captures/CAP1/refund')))
} finally {
  globalThis.fetch = realFetch
}

const pending = profileVisibility(privateLead)
assert.equal(pending.publish, false)
assert.equal(JSON.stringify(pending).includes('secret@example.com'), false)

const approved = profileVisibility({ ...privateLead, status: 'approved' })
assert.equal(approved.publish, true)
if (approved.publish) {
  assert.equal(approved.active, true)
  assert.equal(approved.profile.name, 'Ada Lens')
  assert.equal(JSON.stringify(approved.profile).includes('secret@example.com'), false)
  assert.equal(JSON.stringify(approved.profile).includes('+351900000000'), false)
}

const suspended = profileVisibility({ ...privateLead, status: 'suspended' })
assert.equal(suspended.publish, true)
if (suspended.publish) assert.equal(suspended.active, false)

const profiles = [
  {
    photographer_id: 1,
    display_name: 'Ada Lens',
    location: 'Chaweng',
    working_areas: 'Chaweng and Lamai',
    specialties: ['drone'],
    hourly_rate_cents: 7550,
    currency: 'EUR',
    portfolio_urls: ['https://example.com/ada'],
    active: true,
    email: 'secret@example.com',
    phone: '+351900000000',
    equipment: 'Secret camera',
    experience: 'Secret years',
    availability: 'Secret nights',
  },
  {
    photographer_id: 2,
    display_name: 'Bo Hidden',
    location: 'Porto',
    working_areas: 'Porto',
    specialties: ['mobile'],
    hourly_rate_cents: 6000,
    currency: 'EUR',
    portfolio_urls: ['https://example.com/bo'],
    active: false,
    email: 'hidden@example.com',
    phone: '+351911111111',
    equipment: 'Hidden body',
    experience: 'Hidden years',
    availability: 'Hidden days',
  },
  {
    photographer_id: 3,
    display_name: 'Cia Frame',
    location: 'Koh Tao',
    working_areas: 'Koh Tao',
    specialties: ['hotels'],
    hourly_rate_cents: 9000,
    currency: 'EUR',
    portfolio_urls: ['https://example.com/cia'],
    photo_version: 1700000000000n,
    active: true,
    email: 'cia-private@example.com',
    phone: '+351922222222',
    equipment: 'Hotel kit',
    experience: 'Resort years',
    availability: 'Mornings',
  },
]

const queries: string[] = []

const db: QueryDatabase = {
  async sql(strings, ...values) {
    const text = strings.join(' ')
    queries.push(text)
    if (!text.includes('FROM photographer_profiles') || !text.includes('active = true')) {
      throw new Error(`Public query missed the active profile table: ${text}`)
    }
    if (/photographer_leads|\bemail\b|\bphone\b|\bequipment\b|\bexperience\b|\bavailability\b/.test(text)) {
      throw new Error(`Public query referenced private data: ${text}`)
    }
    let rows = profiles.filter((profile) => profile.active === true)
    if (/WHERE photographer_id =/.test(text)) rows = rows.filter((profile) => profile.photographer_id === values[0])
    if (text.includes('ANY(specialties)')) {
      rows = rows.filter((profile) => profile.specialties.includes(String(values[0])))
    }
    if (!text.includes('LIMIT 1') && typeof values.at(-1) === 'number') {
      rows = rows.slice(0, values.at(-1) as number)
    }
    return rows
  },
}

const server = createServer((incoming, outgoing) => {
  void serve(incoming, outgoing)
})

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Test server did not start')
const baseUrl = `http://127.0.0.1:${address.port}`

try {
  const listed = await fetchPhotographers(baseUrl)
  assert.deepEqual(
    listed.map((photographer) => photographer.name),
    ['Ada Lens', 'Cia Frame'],
  )
  assert.equal(JSON.stringify(listed).includes('secret@example.com'), false)
  assert.equal(JSON.stringify(listed).includes('hidden@example.com'), false)
  assert.equal(JSON.stringify(listed).includes('Bo Hidden'), false)

  const drones = await fetchPhotographers(baseUrl, 'drone')
  assert.deepEqual(
    drones.map((photographer) => photographer.id),
    ['1'],
  )
  assert.equal(drones[0]?.hourlyRateCents, 7550)
  assert.deepEqual(drones[0]?.portfolioUrls, ['https://example.com/ada'])

  const hotels = await fetchPhotographers(baseUrl, 'hotels')
  assert.equal(hotels.length, 1)
  assert.equal(hotels[0]?.name, 'Cia Frame')
  assert.equal(hotels[0]?.photoUrl, `${baseUrl}/api/photographer-photo/3?v=1700000000000`)
  assert.equal(drones[0]?.photoUrl, null)

  const one = await fetchPhotographer(baseUrl, '1')
  assert.equal(one.location, 'Chaweng')
  assert.equal(JSON.stringify(one).includes('Secret camera'), false)

  await assert.rejects(() => fetchPhotographer(baseUrl, '2'), (error: unknown) => {
    return error instanceof PhotographerApiError && error.status === 404
  })

  const limited = await fetch(new URL('/api/photographers?limit=1', baseUrl))
  const limitedBody = (await limited.json()) as { photographers: { name: string }[] }
  assert.equal(limited.status, 200)
  assert.deepEqual(
    limitedBody.photographers.map((photographer) => photographer.name),
    ['Ada Lens'],
  )

  const badSpecialty = await fetch(new URL('/api/photographers?specialty=weddings', baseUrl))
  assert.equal(badSpecialty.status, 400)

  const posted = await fetch(new URL('/api/photographers', baseUrl), { method: 'POST' })
  assert.equal(posted.status, 405)

  const admin = await fetch(new URL('/api/admin/leads', baseUrl))
  assert.equal(admin.status, 401)
  const adminBody = await admin.text()
  assert.equal(adminBody.includes('secret@example.com'), false)
  assert.equal(adminBody.includes('Ada Lens'), false)

  // Launch regions: ids, derivation within 80 km, country for pricing, and the photographer's location text.
  const hub = { 'koh-samui': [9.512, 100.0136], 'koh-phangan': [9.739, 100.014], 'koh-tao': [10.0956, 99.8404] } as const
  for (const [id, [lat, lng]] of Object.entries(hub)) {
    assert.equal(regionFor(lat, lng)?.id, id, `${id} from its centre`)
    assert.equal(regionFor(lat + 0.05, lng - 0.05)?.id, id, `${id} from a few km away`)
    assert.equal(regionById(id)?.country, 'Thailand')
    assert.equal(regionByIdOrName(regionById(id)!.name)?.id, id)
    // The region name is what dispatch matches against the photographer's place.
    assert.equal(placeOf(regionById(id)!.name).region, regionById(id)!.name)
  }
  assert.equal(regionFor(9.55, 100.03)?.id, 'koh-samui', 'Chaweng')
  assert.equal(regionFor(9.75, 100.03)?.id, 'koh-phangan', 'Thong Sala side of Phangan')
  assert.equal(regionFor(10.09, 99.83)?.id, 'koh-tao', 'Sairee')
  assert.equal(regionFor(11.5, 99.0), null, 'more than 80 km from every region')
  for (const place of ['Koh Samui', 'Chaweng', 'Lamai', 'Bophut', 'Maenam', 'Choeng Mon']) assert.equal(placeOf(place).region, 'Koh Samui', place)
  assert.equal(placeOf('Koh Phangan').region, 'Koh Phangan')
  assert.equal(placeOf('Koh Tao').region, 'Koh Tao')
  assert.ok(launchRegions.every((item) => regionById(item.id) === item))
  assert.equal(toPublicPricing(await loadPricing(pricingDb, 'Thailand')).currency, 'THB')

  // ?region= takes a name or an id.
  const listedBy = async (query: string) => ((await (await handlePublicPhotographers(new Request(`http://x/api/photographers?region=${query}`), db)).json()) as { photographers: { name: string }[] }).photographers.map((item) => item.name)
  assert.deepEqual(await listedBy('koh-samui'), ['Ada Lens'])
  assert.deepEqual(await listedBy('Koh%20Samui'), ['Ada Lens'])
  assert.deepEqual(await listedBy('koh-tao'), ['Cia Frame'])
  assert.deepEqual(await listedBy('Koh%20Tao'), ['Cia Frame'])
  assert.deepEqual(await listedBy('koh-phangan'), [])

  // POST /api/bookings/lookup must reach the lookup, not the /:id route (which answers 405).
  const lookup = await bookingRoute(
    new Request('http://x/api/bookings/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reference: 'TF-1', phone: '12' }) }),
    () => ({ async sql() { throw new Error('bad input must not reach the database') } }),
  )
  assert.equal(lookup.status, 404)
  assert.equal(((await lookup.json()) as { error: string }).error, 'Booking not found.')

  // The PayPal payer is prefilled from the booking, with no empty fields.
  assert.deepEqual(paypalPayer({ name: 'Tess Traveler', phone: '+66 81 234 5678' }), { name: { given_name: 'Tess' }, phone: { phone_type: 'MOBILE', phone_number: { national_number: '812345678' } } })
  assert.deepEqual(paypalPayer({ name: 'Tess', phone: '081-234-5678', email: 'tess@example.com' }), { name: { given_name: 'Tess' }, email_address: 'tess@example.com', phone: { phone_type: 'MOBILE', phone_number: { national_number: '812345678' } } })
  assert.deepEqual(paypalPayer({ name: ' ', phone: 'abc', email: '' }), null)
  assert.deepEqual(paypalPayer({ name: 'Dan', phone: '+972501234567' })?.phone, { phone_type: 'MOBILE', phone_number: { national_number: '501234567' } })

  for (const [input, expected] of [['th-TH', 'th-TH'], ['en-US', 'en-US'], ['he-IL', 'he-IL'], ['th_th', 'th-TH'], ['english', 'en-US'], ['', 'en-US'], [undefined, 'en-US'], [5, 'en-US']] as const) assert.equal(paypalLocale(input), expected)
  // The checkout locale is the browser's language in the phone number's country.
  for (const [browser, phone, expected] of [
    ['en-US', '+972501234567', 'en-IL'], ['he-IL', '+972501234567', 'he-IL'], ['en-GB', '+4915112345678', 'en-DE'], ['he', '+972501234567', 'he-IL'],
    ['en-CA', '+14165551234', 'en-CA'], ['en-US', '+14165551234', 'en-US'], ['en-GB', '+12125551234', 'en-US'], [undefined, '+972501234567', 'en-IL'],
    ['en-GB', '+37251234567', 'en-GB'], ['fr-FR', 'abc', 'fr-FR'], ['th-TH', undefined, 'th-TH'],
  ] as const) assert.equal(paypalOrderLocale(browser, phone), expected)
  // A rejected locale is retried once with en-US, keeping the payer; a rejected payer is still dropped.
  for (const rejectPayer of [false, true]) {
    const tries: [string, boolean, string | null][] = []
    const saved = [globalThis.fetch, console.error] as const
    console.error = () => {}
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).includes('/oauth2/token')) return Response.json({ access_token: 'x', expires_in: 3600 })
      const body = JSON.parse(String(init?.body))
      const locale = body.payment_source.paypal.experience_context.locale
      tries.push([locale, Boolean(body.payer), new Headers(init?.headers).get('paypal-request-id')])
      if (locale !== 'en-US') return Response.json({ name: 'INVALID_REQUEST', details: [{ field: '/payment_source/paypal/experience_context/locale' }] }, { status: 400 })
      if (rejectPayer && body.payer) return Response.json({ name: 'UNPROCESSABLE_ENTITY' }, { status: 422 })
      return Response.json({ id: 'O2', links: [{ rel: 'payer-action', href: 'https://pay.example/O2' }] })
    }) as typeof fetch
    try {
      await createPaypalOrder({ env: 'sandbox', clientId: 'c', secret: 's', webhookId: '' }, { reference: 'TF-8', totalAmount: 1150, currency: 'THB', payer: { phone: '+4915112345678' }, locale: 'he-IL' })
      assert.deepEqual(tries, [
        ['he-DE', true, 'tripframe-order-TF-8'],
        ['en-US', true, 'tripframe-order-TF-8-enus'],
        ...(rejectPayer ? [['en-US', false, 'tripframe-order-TF-8-nopayer-enus']] : []),
      ])
    } finally {
      ;[globalThis.fetch, console.error] = saved
    }
  }
  // The order asks for guest checkout, and a rejected payer is retried once without it.
  const sent: Record<string, any>[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('/oauth2/token')) return Response.json({ access_token: 'x', expires_in: 3600 })
    const body = JSON.parse(String(init?.body))
    sent.push(body)
    return body.payer ? Response.json({ name: 'UNPROCESSABLE_ENTITY' }, { status: 422 }) : Response.json({ id: 'O1', links: [{ rel: 'payer-action', href: 'https://pay.example/O1' }] })
  }) as typeof fetch
  const quiet = console.error
  console.error = () => {}
  try {
    const order = await createPaypalOrder({ env: 'sandbox', clientId: 'c', secret: 's', webhookId: '' }, { reference: 'TF-9', totalAmount: 1150, currency: 'THB', payer: { name: 'Tess T', phone: '+66812345678' }, locale: 'th-TH' })
    assert.equal(order.approveUrl, 'https://pay.example/O1')
    assert.equal(sent.length, 2)
    assert.ok(sent[0]!.payer)
    assert.equal(sent[1]!.payer, undefined)
    const experience = sent[1]!.payment_source.paypal.experience_context
    assert.deepEqual([experience.landing_page, experience.locale, experience.user_action, experience.shipping_preference, experience.brand_name], ['GUEST_CHECKOUT', 'th-TH', 'PAY_NOW', 'NO_SHIPPING', 'Tripframe'])
  } finally {
    globalThis.fetch = realFetch
    console.error = quiet
  }

  assert.ok(queries.length > 0)
  console.log('mobile photographer api checks passed')
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
}

async function serve(incoming: IncomingMessage, outgoing: ServerResponse) {
  const url = new URL(incoming.url ?? '/', baseUrl)
  const request = new Request(url, { method: incoming.method })
  const response = url.pathname.startsWith('/api/admin/')
    ? await adminLeads(request)
    : await handlePublicPhotographers(request, db)
  const body = Buffer.from(await response.arrayBuffer())
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  outgoing.end(body)
}

// The public status carries the photographer's check-in and the paid session window (PIN time + booked hours).
{
  const base = { reference: 'TF-1', status: 'in_progress', total_amount: 1150, currency: 'THB', service: 'phone', hours: 2, mode: 'now', start_at: '2026-12-20T03:00:00Z' }
  const waiting = summary({ ...base, status: 'en_route' })
  assert.deepEqual([waiting.photographerCheckedIn, waiting.photographerCheckedInAt, waiting.sessionStartedAt, waiting.sessionEndsAt], [false, null, null, null])
  const running = summary({ ...base, checked_in_at: '2026-12-20T03:05:00Z', session_started_at: '2026-12-20T03:10:00Z' })
  assert.equal(running.photographerCheckedIn, true)
  assert.equal(running.photographerCheckedInAt, '2026-12-20T03:05:00.000Z')
  assert.equal(running.sessionStartedAt, '2026-12-20T03:10:00.000Z')
  assert.equal(running.sessionEndsAt, '2026-12-20T05:10:00.000Z')
  // The search timer counts from the search, falling back to payment and then creation.
  const times = { created_at: '2026-12-20T01:00:00Z', paid_at: '2026-12-20T01:05:00Z' }
  assert.equal(summary({ ...base, ...times, dispatch_started_at: '2026-12-20T01:06:00Z' }).searchStartedAt, '2026-12-20T01:06:00.000Z')
  assert.equal(summary({ ...base, ...times }).searchStartedAt, '2026-12-20T01:05:00.000Z')
  assert.equal(summary({ ...base, created_at: times.created_at }).searchStartedAt, '2026-12-20T01:00:00.000Z')
}

// The PayPal return link carries our token as `bt`: PayPal adds its own `token` (the order id) next to it.
{
  const url = new URL(customerBookingUrl({ id: 17, customer_token: 'a b/c' }, 'https://site.example/'))
  assert.equal(url.pathname, '/booking/17')
  assert.equal(url.searchParams.get('bt'), 'a b/c')
  assert.equal(url.searchParams.has('token'), false)
}

// Customer emails: once per booking, skipped without a key or address, never throwing, and without the PIN.
{
  const saved = [globalThis.fetch, console.error] as const
  console.error = () => {}
  const sent: { reply_to?: string; from: string; to: string[]; text: string }[] = []
  let fail = false
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (fail) throw new Error('down')
    sent.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  const claims = new Set<string>()
  const row = { id: 7, reference: 'TF-7', customer_name: 'Ada', customer_email: 'ada@example.com', customer_token: 'tok', pin: '8642', place_name: 'Chaweng Beach', mode: 'scheduled', start_at: '2027-01-02T03:00:00Z' }
  const emailDb: QueryDatabase = {
    async sql(strings, ...values) {
      const text = strings.join(' ')
      if (text.includes('SELECT')) return [row]
      const claim = `${values[0]}:${values[1]}`
      if (text.includes('DELETE')) return claims.delete(claim)
      if (claims.has(claim)) return []
      claims.add(claim)
      return [{ kind: values[1] }]
    },
  }
  delete process.env.RESEND_API_KEY
  await sendCustomerEmail(emailDb, 7, 'assigned')
  assert.equal(sent.length, 0)
  process.env.RESEND_API_KEY = 'key'
  process.env.SUPPORT_EMAIL = 'help@example.com'
  fail = true
  await sendCustomerEmail(emailDb, 7, 'assigned')
  assert.equal(claims.size, 0)
  fail = false
  await sendCustomerEmail(emailDb, 7, 'assigned')
  await sendCustomerEmail(emailDb, 7, 'assigned')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.from, 'Tripframe <bookings@gettripframe.com>')
  assert.equal(sent[0]!.reply_to, 'help@example.com')
  assert.match(sent[0]!.text, /Chaweng Beach[\s\S]*10:00 \(Thailand time\)[\s\S]*\/booking\/7\?bt=tok/)
  assert.equal(sent[0]!.text.includes('8642'), false)
  row.customer_email = ''
  await sendCustomerEmail(emailDb, 7, 'no_match')
  assert.equal(sent.length, 1)
  delete process.env.RESEND_API_KEY
  delete process.env.SUPPORT_EMAIL
  ;[globalThis.fetch, console.error] = saved
}

// Admin LINE: the summary and the job offer alone for a paid booking; skipped when unset or unlinked; never throwing.
{
  const saved = [globalThis.fetch, console.error] as const
  console.error = () => {}
  const pushed: { to: string; messages: { text: string }[] }[] = []
  let fail = false
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (fail) throw new Error('down')
    pushed.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  const booking = { id: 7, reference: 'TF-7', mode: 'now', service: 'drone', hours: 2, start_at: '2027-01-02T03:00:00Z', region: 'Koh Samui', place_name: 'Chaweng Beach', photographer_pay: 1800, currency: 'THB' }
  let channel: string | null = 'U1'
  const adminDb: QueryDatabase = { async sql(strings) { return strings.join(' ').includes('photographer_availability') ? [{ channel }] : [booking] } }
  process.env.LINE_CHANNEL_SECRET = 'secret'
  process.env.LINE_CHANNEL_ACCESS_TOKEN = 'token'
  delete process.env.ADMIN_LINE_PHOTOGRAPHER_ID
  await lineAdminNewBooking(adminDb, 7)
  process.env.ADMIN_LINE_PHOTOGRAPHER_ID = '3'
  channel = null
  await lineAdminNewBooking(adminDb, 7)
  assert.equal(pushed.length, 0)
  channel = 'U1'
  await lineAdminNewBooking(adminDb, 7)
  assert.equal(pushed[0]!.to, 'U1')
  assert.equal(pushed[0]!.messages.length, 2)
  assert.match(pushed[0]!.messages[0]!.text, /^NEW BOOKING\nBook now\nReference: TF-7\nPlace: Chaweng Beach\nStart: .*10:00 \(Thailand\)\nHours: 2\n[\s\S]*Minutes left to find someone: 30\nhttps:\/\/gettripframe\.com\/admin$/)
  assert.equal(pushed[0]!.messages[1]!.text, jobOfferText({ region: 'Koh Samui', mode: 'now', startAt: '2027-01-02T03:00:00.000Z', hours: 2, service: 'drone', photographerPay: 1800, currency: 'THB' }))
  await lineAdminAlert(adminDb, 'Subject', 'Detail')
  assert.equal(pushed[1]!.messages[0]!.text, 'Subject\nDetail')
  fail = true
  await lineAdminNewBooking(adminDb, 7)
  await lineAdminAlert(adminDb, 'Subject', 'Detail')
  for (const name of ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN', 'ADMIN_LINE_PHOTOGRAPHER_ID']) delete process.env[name]
  ;[globalThis.fetch, console.error] = saved
}

// Assigned, dropped, assigned again: one email per assignment event, and a repeated event sends nothing.
{
  const savedFetch = globalThis.fetch
  const subjects: string[] = []
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    subjects.push(JSON.parse(String(init?.body)).subject)
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  const claims = new Set<string>()
  const db: QueryDatabase = {
    async sql(strings, ...values) {
      const text = strings.join(' ')
      if (text.includes('SELECT')) return [{ id: 8, reference: 'TF-8', customer_email: 'ada@example.com', customer_token: 'tok', start_at: '2027-01-02T03:00:00Z' }]
      if (!text.includes('booking_emails')) return []
      const claim = String(values[1])
      if (claims.has(claim)) return []
      claims.add(claim)
      return [{ kind: claim }]
    },
  }
  process.env.RESEND_API_KEY = 'key'
  const messenger = logMessenger(db)
  const at = (assignedAt: string) => ({ id: '8', reference: 'TF-8', assignedAt: new Date(assignedAt) }) as Parameters<typeof messenger.notifyCustomer>[0]
  const [one, two] = [at('2027-01-01T01:00:00Z'), at('2027-01-01T02:00:00Z')]
  for (const [booking, event] of [[one, 'assigned'], [one, 'photographer_dropped'], [two, 'assigned'], [two, 'photographer_dropped']] as const) {
    await messenger.notifyCustomer(booking, event)
    await messenger.notifyCustomer(booking, event)
  }
  assert.deepEqual(subjects.map((s) => s.replace('TF-8: your photographer ', '')), ['is confirmed', 'cancelled', 'is confirmed', 'cancelled'])
  delete process.env.RESEND_API_KEY
  globalThis.fetch = savedFetch
}
