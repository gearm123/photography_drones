import assert from 'node:assert/strict'
import type { QueryDatabase } from '../src/lib/publicPhotographerApi.ts'
import type { LineApi, LineMessage } from '../netlify/functions/line.ts'
import { autoLink, createApplication, linkLineUser, notifyApplicant, phoneKnown, suggestMatch } from '../netlify/functions/lineOnboarding.ts'
import { uploadSamplePhoto, type PhotoStore } from '../netlify/functions/applicationPhotos.ts'
import { checkApplication, createOnboardingToken, onboardingPhone, payoutFormApi } from '../netlify/functions/payoutOnboarding.ts'
import { assignLineUser, confirmLineUser, listOnboarding, listUnlinkedLineUsers, sendOnboarding, sendPhotographerOnboarding } from '../netlify/functions/adminDispatchApi.ts'
import { decryptText } from '../netlify/functions/payoutCrypto.ts'

const KEY = 'a-long-enough-test-key-123'
process.env.PAYOUT_ENCRYPTION_KEY = KEY
process.env.LINE_CHANNEL_SECRET = 'secret'
process.env.LINE_CHANNEL_ACCESS_TOKEN = 'token'

type Row = Record<string, unknown>
const photographers: { id: string; name: string; phone: string; normalized: string | null; status: string; location?: string }[] = [
  { id: '1', name: 'Ada Lens', phone: '0811111111', normalized: '+66811111111', status: 'approved', location: 'Koh Samui' },
  { id: '2', name: 'Bo Frame', phone: '+66822222222', normalized: '+66822222222', status: 'approved' },
  { id: '3', name: 'Cy One', phone: '0833333333', normalized: '+66833333333', status: 'approved' },
  { id: '4', name: 'Cy Two', phone: '+66 83 333 3333', normalized: '+66833333333', status: 'approved' },
  { id: '5', name: 'Di Pending', phone: '0844444444', normalized: '+66844444444', status: 'pending' },
  { id: '6', name: 'Ed Abroad', phone: '+972521234567', normalized: '+972521234567', status: 'approved', location: 'Tel Aviv' },
  { id: '7', name: 'Eve Offline', phone: '0855555555', normalized: '+66855555555', status: 'approved', location: 'Phuket' },
]
const applications: { id: string; values: unknown[] }[] = []
const samplePhotos = new Map<string, number>()
const blobs = new Map<string, { bytes: ArrayBuffer; type: string }>()
const photoStore: PhotoStore = {
  async put(key, bytes, type) { blobs.set(key, { bytes, type }) },
  async get(key) { return blobs.get(key) ?? null },
  async delete(key) { blobs.delete(key) },
}
const availableIds = new Set<string>()
const track = new Map<string, { sentAt?: boolean; ok?: boolean; opened?: boolean; submitted?: boolean }>()
const userTrack = new Map<string, { sentOk?: boolean; opened?: boolean }>()
const channels = new Map<string, string>()
const languages = new Map<string, string>()
const methods = new Map<string, string>()
const unlinked = new Map<string, Row>()
const tokens = new Map<string, { user: string; used: boolean }>()
const payoutTokens: string[] = []

const db: QueryDatabase = {
  async sql(strings, ...v) {
    const t = strings.join('?')
    if (t.includes('DELETE FROM line_onboarding_tokens')) { for (const [k, x] of tokens) if (x.user === v[0] && !x.used) tokens.delete(k); return [] }
    if (t.includes('INSERT INTO line_onboarding_tokens')) { tokens.set(String(v[0]), { user: String(v[1]), used: false }); return [] }
    if (t.includes('FROM photographer_payout_tokens')) return []
    if (t.includes('FROM line_onboarding_tokens WHERE token') && !t.includes('UPDATE')) {
      const x = tokens.get(String(v[0]))
      return x && (!t.includes('used_at IS NULL') || !x.used) ? [{ line_user_id: x.user }] : []
    }
    if (t.includes('INSERT INTO photographer_availability (photographer_id, onboarding_sent_at')) { track.set(String(v[0]), { ...track.get(String(v[0])), sentAt: true, ok: v[1] === true }); return [] }
    if (t.includes('INSERT INTO photographer_availability (photographer_id, form_opened_at')) { track.set(String(v[0]), { ...track.get(String(v[0])), opened: true }); return [] }
    if (t.includes('INSERT INTO photographer_availability (photographer_id, form_submitted_at')) { track.set(String(v[0]), { ...track.get(String(v[0])), submitted: true }); return [] }
    if (t.includes('UPDATE photographer_availability SET onboarding_sent_at')) {
      const [sent, ok, opened, submitted, id] = v
      const cur = track.get(String(id)) ?? {}
      track.set(String(id), { sentAt: cur.sentAt || Boolean(sent), ok: cur.ok ?? (ok === null ? undefined : ok === true), opened: cur.opened || Boolean(opened), submitted: cur.submitted || Boolean(submitted) })
      return []
    }
    if (t.includes('UPDATE line_unlinked_users SET onboarding_sent_at')) { userTrack.set(String(v[1]), { ...userTrack.get(String(v[1])), sentOk: v[0] === true }); Object.assign(unlinked.get(String(v[1])) ?? {}, { onboarding_sent_at: new Date(), onboarding_send_ok: v[0] === true }); return [] }
    if (t.includes('UPDATE line_unlinked_users SET form_opened_at')) { userTrack.set(String(v[0]), { ...userTrack.get(String(v[0])), opened: true }); Object.assign(unlinked.get(String(v[0])) ?? {}, { form_opened_at: new Date() }); return [] }
    if (t.includes('SELECT count(*) AS n FROM line_unlinked_users')) return [{ n: unlinked.size }]
    if (t.includes('SELECT photographer_id FROM photographer_payout_methods')) return photographers.filter((p) => methods.get(p.id) === 'bank').map((p) => ({ photographer_id: p.id }))
    if (t.includes('COALESCE(av.available, false) AS available')) {
      return photographers.filter((p) => p.status === 'approved').map((p) => ({ id: p.id, name: p.name, location: p.location ?? '', phone: p.phone, phone_normalized: p.normalized, available: availableIds.has(p.id), line_linked: channels.has(p.id), onboarding_sent_at: track.get(p.id)?.sentAt ? new Date() : null, onboarding_send_ok: track.get(p.id)?.ok ?? null, form_opened_at: track.get(p.id)?.opened ? new Date() : null, form_submitted_at: track.get(p.id)?.submitted ? new Date() : null }))
    }
    if (t.includes('UPDATE line_onboarding_tokens SET used_at = now()')) {
      const x = tokens.get(String(v[0]))
      if (!x || x.used) return []
      x.used = true
      return [{ line_user_id: x.user }]
    }
    if (t.includes('UPDATE line_onboarding_tokens SET used_at = NULL')) { tokens.get(String(v[0]))!.used = false; return [] }
    if (t.includes('UPDATE line_unlinked_users SET entered_name')) {
      const u = unlinked.get(String(v[3]))
      if (!u) return []
      Object.assign(u, { entered_name: v[0], entered_phone: v[1], payout_encrypted: v[2], submitted_at: new Date() })
      return [{ language: u.language }]
    }
    if (t.includes('SELECT language, payout_encrypted')) { const u = unlinked.get(String(v[0])); return u ? [{ ...u }] : [] }
    if (t.includes('SELECT entered_phone FROM line_unlinked_users')) { const u = unlinked.get(String(v[0])); return u ? [{ ...u }] : [] }
    if (t.includes('FROM line_unlinked_users') && t.includes('display_name')) return [...unlinked.entries()].map(([id, u]) => ({ line_user_id: id, last_seen_at: new Date(), ...u }))
    if (t.includes('SELECT line_user_id, language FROM line_unlinked_users')) {
      const one = String(v[0])
      return [...unlinked.entries()].filter(([id, u]) => (one ? id === one : !u.submitted_at)).map(([id, u]) => ({ line_user_id: id, language: u.language }))
    }
    if (t.includes('SELECT l.name, av.channel, av.language')) {
      const p = photographers.find((x) => x.id === String(v[0]) && x.status === 'approved')
      return p ? [{ name: p.name, channel: channels.get(p.id) ?? null, language: languages.get(p.id) ?? null }] : []
    }
    if (t.includes('FROM photographer_leads l LEFT JOIN photographer_availability')) {
      return photographers.filter((p) => ['approved', 'pending'].includes(p.status) && !channels.has(p.id)).map((p) => ({ id: p.id, name: p.name, phone: p.phone, phone_normalized: p.normalized }))
    }
    if (t.includes('SELECT id, name, status FROM photographer_leads WHERE id')) {
      const p = photographers.find((x) => x.id === String(v[0]) && ['approved', 'pending'].includes(x.status))
      return p ? [{ id: p.id, name: p.name, status: p.status }] : []
    }
    if (t.includes('SELECT 1 FROM photographer_leads WHERE phone_normalized')) return photographers.some((p) => p.normalized === v[0] || p.phone === v[1]) ? [{}] : []
    if (t.includes('INSERT INTO photographer_leads')) {
      const id = String(photographers.length + 1)
      applications.push({ id, values: v })
      photographers.push({ id, name: String(v[0]), phone: String(v[1]), normalized: String(v[2]), status: 'pending', location: String(v[3]) })
      return [{ id }]
    }
    if (t.includes('UPDATE photographer_leads SET sample_photos')) { samplePhotos.set(String(v[1]), Number(v[0])); return [] }
    if (t.includes('SELECT channel, language FROM photographer_availability WHERE photographer_id')) return channels.has(String(v[0])) ? [{ channel: channels.get(String(v[0])), language: languages.get(String(v[0])) ?? null }] : []
    if (t.includes('SELECT 1 FROM photographer_availability WHERE channel')) return [...channels.values()].includes(String(v[0])) ? [{}] : []
    if (t.includes('SELECT 1 FROM photographer_availability WHERE photographer_id')) return channels.has(String(v[0])) ? [{}] : []
    if (t.includes('INSERT INTO photographer_availability (photographer_id, channel')) { channels.set(String(v[0]), String(v[1])); return [] }
    if (t.includes('INSERT INTO photographer_availability (photographer_id, language')) { languages.set(String(v[0]), String(v[1])); return [] }
    if (t.includes('DELETE FROM line_unlinked_users')) { unlinked.delete(String(v[0])); return [] }
    if (t.includes('INSERT INTO photographer_payout_methods')) { methods.set(String(v[0]), 'bank'); methods.set(`enc${v[0]}`, String(v[1])); return [] }
    if (t.includes('FROM photographer_payout_methods')) return methods.has(String(v[0])) ? [{}] : []
    if (t.includes('INSERT INTO photographer_payout_tokens')) { payoutTokens.push(String(v[0])); return [] }
    return []
  },
}
const pushed: { to: string; messages: LineMessage[] }[] = []
const line: LineApi = { async push(to, messages) { pushed.push({ to, messages }) }, async reply() {} }
const last = () => JSON.stringify(pushed.at(-1)!.messages)
const THAI = /[\u0E01-\u0E3A\u0E40-\u0E5B]/

const newFriend = (id: string, language: 'en' | 'th' | null) => unlinked.set(id, { display_name: `Name ${id}`, language, entered_name: null, entered_phone: null, submitted_at: null, payout_encrypted: null })
const form = (token: string, extra: Row = {}) =>
  payoutFormApi(
    new Request('http://x/api/payout-form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, fullName: 'Ada Lens', countryCode: '+66', phone: '081 111 1111', bankName: 'Kasikornbank (KBank)', accountNumber: '123-4-56789-0', promptPay: '', ...extra }) }),
    { db, line, autoLink: (user, phone) => autoLink(db, line, user, phone), phoneKnown: (phone) => phoneKnown(db, phone), apply: (user, phone, name, application, t) => createApplication(db, line, photoStore, t, user, phone, name, application).then(() => undefined) },
  )

// ---- Phone and matching ----
assert.equal(onboardingPhone('+66', '081 111 1111'), '+66811111111', 'a leading 0 is dropped for the country code')
assert.equal(onboardingPhone('+66', '811111111'), '+66811111111')
assert.equal(onboardingPhone('+972', '052-123-4567'), '+972521234567')
assert.equal(onboardingPhone('+66', '+66 81 111 1111'), '+66811111111', 'a typed + wins')
assert.equal(onboardingPhone('+66', 'abc'), null)
assert.equal(onboardingPhone('+66', '12'), null)
{
  const candidates = [{ id: '1', name: 'A', phone: '0811111111', phoneNormalized: null }, { id: '2', name: 'B', phone: null, phoneNormalized: '+66822222222' }, { id: '3', name: 'C', phone: null, phoneNormalized: '+66822222222' }]
  assert.deepEqual(suggestMatch('+66811111111', candidates), { id: '1', name: 'A' }, 'falls back to the phone as typed')
  assert.equal(suggestMatch('+66822222222', candidates), null, 'two photographers: no suggestion')
  assert.equal(suggestMatch('+66899999999', candidates), null)
  assert.equal(suggestMatch(null, candidates), null)
}

// ---- The form link ----
newFriend('UNEW', 'en')
const token = await createOnboardingToken(db, 'UNEW')
assert.match(token, /^[A-Za-z0-9_-]{16,64}$/)
{
  const open = await payoutFormApi(new Request(`http://x/api/payout-form?token=${token}`), { db, line })
  assert.equal(open.status, 200)
  const info = (await open.json()) as { onboarding?: boolean; banks: string[] }
  assert.ok(info.onboarding && info.banks.includes('Kasikornbank (KBank)'))
  assert.equal(userTrack.get('UNEW')?.opened, true, 'opening the link is tracked on the LINE user')
  assert.equal((await payoutFormApi(new Request('http://x/api/payout-form?token=nope-nope-nope-nope-nope'), { db, line })).status, 410)
}
assert.equal((await form(token, { fullName: 'A' })).status, 400)
assert.equal((await form(token, { phone: 'abc' })).status, 400)
assert.equal((await form(token, { bankName: 'Nowhere Bank' })).status, 400)
assert.equal(tokens.get(token)!.used, false, 'a rejected form does not use the link')

// ---- Exactly one match: linked at once, "You're all set", no waiting message ----
pushed.length = 0
const done = await form(token)
assert.equal(done.status, 200)
assert.deepEqual(await done.json(), { ok: true, onboarding: true, linked: true })
assert.equal(channels.get('1'), 'UNEW', 'linked to Ada without an admin')
assert.deepEqual(track.get('1'), { sentAt: true, ok: true, opened: true, submitted: true }, 'sent, opened and submitted move onto the photographer')
assert.equal(languages.get('1'), 'en', 'the language they chose moves with them')
assert.equal(methods.get('1'), 'bank')
assert.equal(decryptText(methods.get('enc1')!, KEY).includes('"accountNumber":"123456789 0"'.replace(' ', '')), true, 'payout details moved, encrypted')
assert.equal(methods.get('enc1')!.includes('1234567890'), false, 'stored encrypted')
assert.equal(unlinked.has('UNEW'), false)
assert.equal(pushed.length, 1)
assert.ok(last().includes("You're all set! How jobs work") && !THAI.test(last()), 'all set, in English only')
assert.equal(last().includes("We're checking"), false)
assert.equal((await form(token)).status, 410, 'the link works once')

// ---- A phone that is known but cannot be linked on its own (two photographers share it): saved for the admin, waiting message only ----
newFriend('UNONE', 'th')
const t2 = await createOnboardingToken(db, 'UNONE')
pushed.length = 0
const noMatch = await form(t2, { fullName: 'Zed Zed', phone: '0833333333' })
assert.deepEqual(await noMatch.json(), { ok: true, onboarding: true })
assert.equal(channels.has('UNONE'), false)
assert.ok(unlinked.has('UNONE') && unlinked.get('UNONE')!.entered_name === 'Zed Zed' && unlinked.get('UNONE')!.entered_phone === '+66833333333')
assert.equal(pushed.length, 1)
assert.ok(last().includes('ขอบคุณครับ คุณZed! เรากำลังตรวจสอบบัญชีของคุณ คุณจะได้รับข้อความที่นี่ทันทีเมื่อเริ่มรับงานได้') && !last().includes("You're all set"))

// ---- Several match, or the photographer is not approved or already linked: no automatic link ----
newFriend('UPEND', 'th')
for (const [user, phone] of [['USEV', '0833333333'], ['UTAKEN', '0811111111']] as const) {
  newFriend(user, 'en')
  const t = await createOnboardingToken(db, user)
  pushed.length = 0
  await form(t, { fullName: 'Someone', phone })
  assert.equal([...channels.values()].includes(user), false, `${user} is not linked automatically`)
  assert.ok(last().includes("Thanks, Someone! We're checking your account. You'll get a message here as soon as you can start receiving jobs."), user)
}

// ---- The admin side (it pushes through the real LINE client, so fetch is faked) ----
const realFetch = globalThis.fetch
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string; messages?: LineMessage[] }
  if (body.to) pushed.push({ to: body.to, messages: body.messages ?? [] })
  return new Response('{}', { status: 200 })
}) as typeof fetch
{
  const list = (await (await listUnlinkedLineUsers(db)).json()) as { users: { userId: string; enteredName: string | null; enteredPhone: string | null; suggestion: { id: string } | null }[]; photographers: { id: string }[] }
  const byId = Object.fromEntries(list.users.map((u) => [u.userId, u]))
  assert.equal(byId.UNONE!.enteredName, 'Zed Zed')
  assert.equal(byId.UNONE!.suggestion, null)
  assert.equal(byId.USEV!.suggestion, null, 'several matches: manual')
  assert.equal(byId.UTAKEN!.suggestion, null, 'Ada is linked now')
  assert.deepEqual(list.photographers.map((p) => p.id), ['2', '3', '4', '5', '6', '7'], 'approved photographers and pending applicants without LINE')

  // A phone that matches one photographer after the fact: Confirm links and moves the details.
  unlinked.get('UNONE')!.entered_phone = '+66822222222'
  unlinked.get('UNONE')!.payout_encrypted = methods.get('enc1')!
  const after = (await (await listUnlinkedLineUsers(db)).json()) as { users: { userId: string; suggestion: { id: string } | null }[] }
  assert.equal(after.users.find((u) => u.userId === 'UNONE')!.suggestion!.id, '2')
  const post = (body: unknown) => new Request('http://x/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  pushed.length = 0
  assert.equal((await confirmLineUser(post({ userId: 'USEV' }), db)).status, 409, 'nothing to confirm without a single match')
  assert.equal((await confirmLineUser(post({ userId: 'UNONE' }), db)).status, 200)
  assert.equal(channels.get('2'), 'UNONE')
  assert.equal(methods.get('2'), 'bank')
  assert.ok(last().includes('พร้อมแล้ว! วิธีการรับงาน') && !last().includes('Welcome'), 'all set, in Thai')
  assert.equal((await confirmLineUser(post({ userId: 'UNONE' }), db)).status, 409, 'already linked: nothing left to confirm')

  // Manual Assign of a photographer who already has payout details: straight to "all set".
  methods.set('3', 'bank')
  unlinked.get('USEV')!.language = 'en'
  pushed.length = 0
  payoutTokens.length = 0
  assert.equal((await assignLineUser(post({ userId: 'USEV', photographerId: '3' }), db)).status, 200)
  assert.ok(last().includes("You're all set! How jobs work") && !THAI.test(last()))
  assert.deepEqual(payoutTokens, [], 'no bank card, no payout link')
  // Without payout details the bank card follows, in their language.
  unlinked.get('UPEND')!.language = 'th'
  unlinked.get('UPEND')!.payout_encrypted = null
  pushed.length = 0
  assert.equal((await assignLineUser(post({ userId: 'UPEND', photographerId: '4' }), db)).status, 200)
  assert.ok(last().includes('เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน') && payoutTokens.length === 1)
  assert.equal((await assignLineUser(post({ userId: 'UTAKEN', photographerId: '4' }), db)).status, 409, 'photographer already linked')
  assert.equal((await linkLineUser(db, line, 'UGONE', '1')).ok, false)
}

// ---- A pending website applicant who adds the bot: linked to their application, told we are checking ----
{
  newFriend('UWEB', 'th')
  const t = await createOnboardingToken(db, 'UWEB')
  pushed.length = 0
  const answer = await form(t, { fullName: 'Di Pending', phone: '0844444444' })
  assert.deepEqual(await answer.json(), { ok: true, onboarding: true, linked: true })
  assert.equal(channels.get('5'), 'UWEB')
  assert.ok(last().includes('ขอบคุณครับ! เราได้รับใบสมัครของคุณแล้ว') && !last().includes('พร้อมแล้ว'), 'waiting message, not the onboarding card')
  assert.equal(methods.get('5'), 'bank', 'bank details wait on the application')
  pushed.length = 0
  await notifyApplicant(db, line, '5', 'approve')
  assert.ok(last().includes('พร้อมแล้ว! วิธีการรับงาน'), 'approval sends "You\'re all set"')
}

// ---- A new application made in the form: nobody has this phone ----
{
  assert.deepEqual(checkApplication({ island: 'Koh Tao', services: ['phone', 'drone'], years: '3', portfolio: '@sam_shots' }), { ok: true, value: { island: 'Koh Tao', specialties: ['mobile', 'drone'], years: 3, experience: '3 years', portfolioUrls: ['https://instagram.com/sam_shots'] } })
  assert.equal(checkApplication({ island: 'Phuket', services: ['phone'], years: 1 }).ok, false, 'three islands only')
  assert.equal(checkApplication({ island: 'Koh Tao', services: [], years: 1 }).ok, false)
  assert.equal(checkApplication({ island: 'Koh Tao', services: ['camera'], years: 'x' }).ok, false)
  assert.equal(checkApplication({ island: 'Koh Tao', services: ['camera'], years: 0, portfolio: 'not a link!' }).ok, false)
  const keep = checkApplication({ island: 'Koh Tao', services: ['camera'], years: 0, portfolio: 'https://example.com/me' })
  assert.deepEqual(keep.ok && [keep.value.experience, keep.value.portfolioUrls], ['Less than 1 year', ['https://example.com/me']])

  newFriend('UAPP', 'th')
  const t = await createOnboardingToken(db, 'UAPP')
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
  const upload = (n: number, body: BodyInit) => uploadSamplePhoto(new Request(`http://x/api/payout-form/photo?token=${t}&n=${n}`, { method: 'POST', body }), db, photoStore)
  assert.equal((await upload(0, jpeg)).status, 200)
  assert.equal((await upload(1, jpeg)).status, 200)
  assert.equal((await upload(2, new Uint8Array([1, 2, 3, 4]))).status, 415, 'only photos')
  assert.equal((await upload(3, jpeg)).status, 400)
  const fields = { fullName: 'Sam Shots', phone: '087 777 7777', island: 'Koh Tao', services: ['phone', 'drone'], years: 3, portfolio: '@sam_shots' }
  assert.equal((await form(t, { ...fields, island: '' })).status, 400, 'an application needs its fields')
  assert.equal(tokens.get(t)!.used, false, 'a rejected form keeps the link')
  pushed.length = 0
  const answer = await form(t, fields)
  assert.deepEqual(await answer.json(), { ok: true, onboarding: true, application: true })
  const made = photographers.find((p) => p.name === 'Sam Shots')!
  assert.equal(made.status, 'pending')
  const row = applications.at(-1)!
  assert.deepEqual(row.values.slice(0, 4), ['Sam Shots', '+66877777777', '+66877777777', 'Koh Tao'])
  assert.deepEqual([row.values[5], row.values[6], row.values[7], row.values[8]], ['3 years', ['mobile', 'drone'], 'multiple', 'https://instagram.com/sam_shots'])
  assert.equal(channels.get(made.id), 'UAPP', 'linked to the new application')
  assert.equal(methods.get(made.id), 'bank')
  assert.equal(unlinked.has('UAPP'), false)
  assert.equal(samplePhotos.get(made.id), 2)
  assert.ok(blobs.has(`lead/${made.id}/0`) && blobs.has(`lead/${made.id}/1`) && !blobs.has(`pending/${t}/0`), 'the photos moved to the application')
  assert.equal(pushed.length, 1)
  assert.ok(last().includes('ขอบคุณครับ! เราได้รับใบสมัครของคุณแล้ว จะแจ้งผลทาง LINE นี้ภายใน 1–2 วันครับ'))
  pushed.length = 0
  await notifyApplicant(db, line, made.id, 'reject')
  assert.ok(last().includes('ขอบคุณที่สมัครเป็นช่างภาพกับ Tripframe ครับ') && pushed.at(-1)!.to === 'UAPP')
  assert.equal(await phoneKnown(db, '+66877777777'), true, 'a second form with this phone is not a new application')
}

// ---- Tracking of the messages ----
assert.equal(userTrack.get('UNONE')?.sentOk, undefined)

// ---- Send onboarding ----
{
  const post = (body: unknown) => new Request('http://x/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  pushed.length = 0
  newFriend('UA', null)
  newFriend('UB', 'th')
  newFriend('UC', 'en')
  unlinked.get('UC')!.submitted_at = new Date()
  const one = (await (await sendOnboarding(post({ userId: 'UA' }), db)).json()) as { sent: number }
  assert.equal(one.sent, 1)
  assert.ok(pushed.at(-1)!.to === 'UA' && !last().includes('a=lang') && last().includes('ยินดีต้อนรับสู่ Tripframe!') && !last().includes('Welcome to Tripframe!'), 'no language step: the Thai card')
  pushed.length = 0
  const all = (await (await sendOnboarding(post({ all: true }), db)).json()) as { sent: number; failed: number }
  assert.equal(all.failed, 0)
  assert.deepEqual(pushed.map((p) => p.to).sort(), ['UA', 'UB'], 'those who sent the form are skipped')
  assert.equal(userTrack.get('UA')?.sentOk, true, 'a send is tracked, with whether LINE accepted it')
  assert.equal((await sendOnboarding(post({}), db)).status, 400)
}

// ---- Send onboarding from a photographer's profile ----
{
  const post = (id: string) => new Request(`http://x/api/admin/dispatch/photographers/${id}/send-onboarding`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  channels.delete('4')
  methods.delete('4')
  const unlinkedAnswer = await sendPhotographerOnboarding(post('4'), db)
  assert.equal(unlinkedAnswer.status, 409)
  assert.deepEqual(await unlinkedAnswer.json(), { error: 'Not on LINE yet — send them the add-friend link.' })
  // Linked, no payout details: the bank-details card in Thai.
  channels.set('4', 'UCY2')
  pushed.length = 0
  payoutTokens.length = 0
  assert.deepEqual(await (await sendPhotographerOnboarding(post('4'), db)).json(), { ok: true, sent: 'bank-details' })
  assert.ok(pushed.at(-1)!.to === 'UCY2' && last().includes('เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน') && payoutTokens.length === 1)
  // With payout details: "You're all set", in the language they chose.
  methods.set('4', 'bank')
  languages.set('4', 'en')
  pushed.length = 0
  assert.deepEqual(await (await sendPhotographerOnboarding(post('4'), db)).json(), { ok: true, sent: 'all-set' })
  assert.ok(last().includes("You're all set! How jobs work") && !THAI.test(last()))
  assert.equal((await sendPhotographerOnboarding(post('99'), db)).status, 404)
}

// ---- The overview ----
{
  availableIds.add('4')
  methods.delete('3')
  const view = (await (await listOnboarding(db)).json()) as { counts: Record<string, number>; photographers: { id: string; stage: string; island: string; onboardingSendOk: boolean | null; formOpenedAt: string | null }[] }
  assert.deepEqual(view.counts, { ready: 1, waitingBank: 1, readyUnavailable: 2, notOnLine: 1, unlinkedWaiting: unlinked.size })
  assert.deepEqual(view.photographers.map((p) => p.id), ['1', '2', '3', '7', '4'], 'ready but unavailable, then waiting for bank, then not on LINE, then ready; Thailand only')
  assert.deepEqual(view.photographers.map((p) => p.stage), ['ready_unavailable', 'ready_unavailable', 'waiting_bank', 'not_on_line', 'ready'])
  assert.equal(view.photographers[0]!.island, 'Koh Samui')
  assert.equal(view.photographers[0]!.onboardingSendOk, true)
  assert.notEqual(view.photographers[0]!.formOpenedAt, null)
}

globalThis.fetch = realFetch

console.log('onboarding checks passed')
