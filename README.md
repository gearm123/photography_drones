# Tripframe

Early-access landing page for an on-demand photography marketplace. Photographers apply on this website. Travelers book a photographer in the iPhone and Android apps through the booking API below. The website itself does not take bookings or payments, or create accounts. Payment happens on a third-party payment link that we send after confirming a photographer.

## Local development

```bash
npm install
npm run dev
```

The page runs at `http://localhost:5173`. Form submissions need the Netlify dev server, which also starts the local database:

```bash
npm run db:migrate
npm run dev:netlify
```

Open `http://localhost:8888`.

## Database

Lead rows are stored in Netlify Database (PostgreSQL).

- `traveler_leads` — name, email, destination, service tier
- `photographer_leads` — private application: name, email, WhatsApp number, location, working areas, equipment, experience, availability, specialties, proposed hourly rate, portfolio links, and status
- `photographer_profiles` — public profile for the apps: name, location, working areas, specialties, hourly rate, and portfolio links. A row is active only while the application status is approved
- `photographer_emails` — leftover delivery rows from the earlier mail provider. New notices go through Netlify Forms and do not write to this table.

Migrations live in `netlify/database/migrations`. Netlify applies them on deploy. Apply them locally with `npm run db:migrate`. Database credentials stay on the server. The website posts photographer applications to `/api/photographer-leads`. It does not collect new traveler sign-ups.

## Letting the database sleep

The database is billed while it is awake, so nothing asks it anything while no booking or job is open. Netlify Blobs holds a flag (`netlify/functions/openWork.ts`): every request that writes marks it, and the scheduled jobs skip the database until then. Prices, photographers and photo visibility are answered from Blobs until the flag changes (at most 24 hours, so a change made directly in the database can take that long to show). Visitor events wait in Blobs and are saved when the admin is opened, or every 6 hours. A new route that writes must call `thenMarkWork`.

## Admin

Open `/admin` and sign in with the `ADMIN_PASSWORD` environment variable. The password stays on the server. After sign-in you can filter applications by pending, approved, or rejected, open a profile and its portfolio links, approve or reject an application, and edit, suspend, or deactivate a photographer. The same page can send the application to you again through Netlify Forms. Set the variable to at least 8 characters in Netlify, or in a local `.env` file when using `netlify dev`. Do not commit `.env`.

## Email

A new photographer application is saved in the database and submitted to the Netlify Form `photographer-application`. Netlify emails the addresses you add for that form. The form field named `email` is the photographer, so a reply to the notification goes to them.

Netlify does not send a separate confirmation, approval, or rejection to the photographer. Approving or rejecting in `/admin` does not send another email. The application is saved even when the form submission fails. Open the application and choose **Email this application** to submit it again.

After the first deploy that includes `public/forms.html`:

1. In Netlify, open **Forms** and confirm form detection is enabled. The form name is `photographer-application`.
2. Open **Form submission notifications** and add an email notification for that form. Use the inbox that should receive new applications.
3. Trigger a deploy if the form does not appear yet, then use **Email this application** for any application that arrived before this was set up.

`EMAIL_FROM` and `ADMIN_EMAIL` are no longer used.

Customers are emailed through Resend (`netlify/functions/customerEmail.ts`), from `bookings@gettripframe.com`: payment authorized, photographer assigned, nobody found, photographer dropped out, and cancelled by the admin. Each goes out once per booking, except assigned and dropped out, which go out once per assignment (`booking_emails`). Set `RESEND_API_KEY`, and `SUPPORT_EMAIL` for the reply-to. Without the key or a customer email nothing is sent, and a failed email never fails the booking. A manual payment marked as paid sends no authorization email, since that money is not held.

## Mobile app API

The iPhone and Android apps read approved photographers and prices from public GET endpoints. They do not use the admin cookie, and the responses leave out email, WhatsApp, equipment, experience, and availability.

- `GET /api/photographers` — active profiles, newest published first. Optional `specialty` is `mobile`, `professional`, `drone`, or `hotels`. Optional `limit` is 1–100. Optional `region` is a case-insensitive exact match and never matches `locationMissing` photographers.
- `GET /api/photographers/:id` — one active profile. Unknown, pending, rejected, suspended, and deactivated photographers return 404.

- `GET /api/photographer-photo/:id?v=` � profile photo (JPG, PNG, or WebP) with a one-year immutable cache. 404 when there is no photo or the photographer is not published. Profiles include `photoUrl`, an absolute URL with `v` set to the upload version, or `null`. Admins upload (max 3 MB) or remove it in the photographer edit form; files are stored in Netlify Blobs keyed by photographer id.

Every approved photographer with a name is listed, so `specialties` can be `[]`, `workingAreas` and `location` can be empty, and `hourlyRateCents` and `currency` can be `null`. Currencies are `ILS`, `USD`, `EUR`, `GBP`, and `THB`.

- `country` — `Thailand`, `Israel`, or `null` for an unrecognized place.
- `region` — derived from `location`. Chaweng, Lamai, Bophut, Maenam, and Choeng Mon are in `Koh Samui`; other places are their own region.
- `locationMissing` — temporary launch rule: an approved photographer with no location and a +66 phone has `country` `Thailand`, `region` `null`, and `locationMissing` `true`. Without a location or a Thai phone they are not listed.
- `rating` — 1.0 to 5.0, default 3.0, set in the admin edit form.
- `services` — Tripframe tiers in the order `phone`, `camera`, `drone`. `phone` is always there; `camera` and `drone` come from the applicant's equipment or specialties.

Prices live in the `pricing_configs` table and are edited in `/admin` under **Pricing**: one row per country with currency, default/min/max hours, and per-service customer prices and photographer pay. New countries start inactive. The server reads a row for up to 60 seconds, so changes reach new bookings within about a minute. Without an active row the hardcoded defaults in `src/lib/pricing.ts` apply, and existing bookings keep their stored totals. Photographer pay is never returned by a public endpoint. The build reads the live prices from `/api/pricing` into the prerendered pages, and uses the defaults only if that fails. Set `PRICE_BUILD_HOOK_URL` to a Netlify build hook so that saving prices rebuilds the pages.

`GET /api/pricing?country=Thailand` returns `currency`, `defaultHours`, `minHours`, `maxHours`, and `tiers` of `{ id, name, firstHourPrice, extraHourPrice, hourlyPrice }` for the customer. A booking total is `firstHourPrice + extraHourPrice * (hours - 1)` (`bookingTotal` in `src/lib/pricing.ts`); `hourlyPrice` equals `firstHourPrice` for older app builds. A missing or unknown `country` gets the fallback prices. Prices are set in `src/lib/pricing.ts`.

Fees per country (Pricing tab in `/admin`): `noShowFee` and `lateCancelFee` (empty = the service's first-hour price), `cancelFreeWindowNowMinutes` (default 5) and `cancelFreeHoursScheduled` (default 24).

`src/mobile/photographerApi.ts` is the fetch client for the React Native app. Run `npm run test:mobile-api` to call those endpoints the same way the app does. Admin routes such as `GET /api/admin/leads` still require the admin session.

## Bookings and payments

- `POST /api/bookings` - dispatch model: no photographer is chosen; one is assigned after payment. Body `{ service, hours, mode, startAt?, location: { lat, lng, placeName, notes? }, regionId?, customerName, customerPhone, customerEmail?, pushToken?, source? }`. `mode` is `now` (as soon as possible, no `startAt`) or `scheduled` (`startAt` required, between 4 hours and 7 days from now; ISO 8601, and a time without a zone is read in the region's time zone, Asia/Bangkok for Thailand). The region is the nearest launch region within 80 km of `lat`/`lng` (`src/lib/regions.ts`; 400 if none), or an explicit `regionId`. `source` is `web` or `app` (default `app`) and decides where PayPal sends the customer afterwards. `pushToken` is an optional Expo push token used for notifications; it is never returned. `hours` is a whole number within the pricing limits. Prices come from `src/lib/pricing.ts`, never from the request. A random 4-digit `pin` is stored for the customer to give the photographer. Returns `{ bookingId, reference, customerToken, checkoutUrl, status, total, currency }`.
- `GET /api/bookings/:id?token=` - `{ reference, status, total, currency, service, hours, mode, startAt, regionId, location: { lat, lng, placeName, notes }, etaMinutes, pin, rating, ratingComment, photographer, paymentLink, paymentProviderName, checkoutAvailable }`. `pin` is for the customer only (the token is the customer's). `photographer` is `null` until the booking is assigned, then only the assigned one: `{ firstName, photoUrl, rating, whatsappUrl }`; never other photographers. `paymentLink`/`paymentProviderName` are `null` unless the status is `payment_pending`. A wrong token returns 404.
- Status flow (`src/lib/bookingTransitions.ts` is the one place that allows a change): `payment_pending` -> `searching` (paid) -> `assigned` -> `en_route` -> `in_progress` -> `completed`; also `completed_no_show`, `payment_issue`, `cancelled`, `no_match`, `expired`. Statuses from before dispatch (`requested`, `awaiting_payment`, `authorized`, `confirmed`) remain for old rows. Photographer assignment and ETA are not exposed in any endpoint or in `/admin` yet; set `assigned_photographer_id` and `eta_minutes` in the database for now.
- `GET /api/bookings/:id/cancel-preview?token=` - `{ cancellable, fee, free, currency, status }`: what cancelling costs right now. `POST /api/bookings/:id/cancel?token=` cancels: `payment_pending`/`searching` void the PayPal hold (free); `assigned`/`en_route` are free inside the free window (a "now" booking: `cancelFreeWindowNowMinutes` after assignment; a scheduled one: until `cancelFreeHoursScheduled` before start), otherwise the late-cancel fee is captured and the rest released. `in_progress` or later returns 409. Returns `{ ok, status, fee, currency }`. Same CORS as the other public booking routes.
- `POST /api/bookings/lookup` � body `{ reference, phone }`. Returns `{ bookingId, customerToken }` when the reference and the phone number (compared as digits) both match, otherwise 404. Limited to 10 requests a minute per IP. CORS is open like the other public booking routes.
- `POST /api/bookings/:id/push-token?token=` � body `{ pushToken }` (an `ExponentPushToken[...]`). Sets the booking's push token. A wrong booking token returns 404.
- `/pay/:id?token=` — booking summary page. The redirect that serves it is in `netlify.toml`, so it needs Netlify (or `netlify dev`).

Payments go through `netlify/functions/paymentProvider.ts`. `PAYMENT_PROVIDER` is `manual` (default), `mock`, or `airwallex`. A new `manual` booking, or one that is paid (`searching`), submits the `new-booking` Netlify Form. To get the email, add a notification for `new-booking` in the Netlify Forms settings.

**manual**: `checkoutUrl` is `null` and the booking starts as `requested`. In `/admin` → Bookings, send a payment link (`payment_pending`), then **Mark as paid** (`searching`) once the money has arrived; nothing checks this for you. Allowed link domains are in `src/lib/paymentLinks.ts`. Cancelling a confirmed booking does not refund it.

**mock**: **no money is taken**, and anyone with a booking link can press "Simulate payment".

**airwallex**: `/pay` sends the customer to Airwallex's hosted payment page, which holds the amount (card, Apple Pay, Google Pay). Confirming in `/admin` captures it; cancelling releases it. Set these on the Netlify site, then redeploy:

- `PAYMENT_PROVIDER=airwallex`
- `AIRWALLEX_ENV` — `demo` (api-demo.airwallex.com) or `prod` (api.airwallex.com)
- `AIRWALLEX_CLIENT_ID` and `AIRWALLEX_API_KEY`
- `AIRWALLEX_WEBHOOK_SECRET` — shown when you register the webhook

PayPal (optional, alongside the manual payment link):
- `PAYPAL_ENV` � `sandbox` (api-m.sandbox.paypal.com) or `live` (api-m.paypal.com)
- `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`
- `PAYMENT_WINDOW_HOURS` � optional, default 6. A scheduled function runs every 15 minutes and marks `payment_pending` bookings `expired` when they have been unpaid this long, or (scheduled bookings) start within 2 hours
- `BOOKING_SITE_URL` � optional. The web booking app's origin, such as `https://book.example.com`. PayPal sends customers whose booking has `source` `web` back to `{BOOKING_SITE_URL}/booking/{id}`. Without it, or for app bookings, they land on `/pay/done`
- `PAYPAL_WEBHOOK_ID` � shown when you register the webhook

In `/admin` > Bookings, **Photographer confirmed** on a requested booking creates a PayPal order, stores its approval link as the payment link, sets the booking to payment pending, and sends the push notification. **Send payment link** stays as the manual fallback. Register the webhook `https://photography-invite.netlify.app/api/paypal-webhook` in PayPal with the events `CHECKOUT.ORDER.APPROVED` (the server captures the order) and `PAYMENT.CAPTURE.COMPLETED` (the booking becomes paid and moves to `searching`). A payment whose amount or currency does not match the booking is not confirmed; it is flagged as **Needs review** on the booking. Refunds stay manual in PayPal. Customers land on `/pay/done` after paying.

In the Airwallex dashboard:

- Register the webhook URL `https://photography-invite.netlify.app/api/airwallex-webhook` for `payment_intent.requires_capture` and `payment_intent.cancelled`.
- Give the API key read and write access to Payment Acceptance.
- Enable cards, Apple Pay and Google Pay, with THB among the accepted currencies.

Card holds typically expire after about 5 days, so confirm or cancel a booking before then; an expired hold cancels the booking. Airwallex accepts only HTTPS return addresses, so it returns to `/pay`, which opens `tripframe://booking/<id>`.

## Deploy

Push this folder to GitHub, then create a Netlify site from that repository. `netlify.toml` already sets the build command, publish directory, and Node 22.

On that first Netlify deploy, `@netlify/database` provisions PostgreSQL and Netlify applies `netlify/database/migrations` before the site is published. You do not create the tables by hand and you do not set `NETLIFY_DB_URL`.

Before the deploy, set these environment variables on the Netlify site:

- `ADMIN_PASSWORD` — at least 8 characters

Without `ADMIN_PASSWORD`, the public form can still save applications, but `/admin` cannot sign in. Form notification emails are configured in the Netlify UI, not with an environment variable.

The public site address (`SITE_ORIGIN`) and the booking site (`BOOKING_URL`) are set in `src/seo/site.ts`. The build copies them into the pages, structured data, `robots.txt` and `sitemap.xml`; they are `https://gettripframe.com` and `https://book.gettripframe.com`. `netlify.toml` redirects the public pages from the old `netlify.app` address; `/api`, `/admin`, `/pay`, `/payout-details`, `/line` and `/forms.html` still answer there. The list of pages in the sitemap is in `scripts/prerender.mjs`. The `/koh-samui-*/` landing pages are built from `src/landing/` (text in `pages.ts`, images and their sources in `images.ts`); see them with `npm run build && npm run preview`.

Optional: `VITE_GA_ID` (a GA4 ID such as `G-XXXXXXXXXX`, read at build time) adds the Google tag with a consent banner to the public pages. `/admin`, `/pay` and `/payout-details` never load it.

## PayPal authorize-then-capture

With `PAYMENT_PROVIDER=paypal`, `POST /api/bookings` creates a PayPal order with intent `AUTHORIZE` and returns its approval link as `checkoutUrl` (web bookings return to the customer's booking page under `BOOKING_SITE_URL`). On `CHECKOUT.ORDER.APPROVED` the webhook authorizes the order, stores `authorization_id`, sets `searching` and calls `dispatchStart` (a stub in `netlify/functions/dispatch.ts`). Money is only held. `netlify/functions/bookingPayments.ts` has `captureBooking(id, amount?)` (partial or full; reauthorizes first when the hold is over 3 days old), `voidBooking(id)` and `refundBooking(id, amount?)`. Nothing calls `captureBooking` at photographer arrival yet. Capture on a successful return page visit is not implemented; the webhook is the only way a booking moves to `searching`. In `/admin`: **Cancel (no fee)**, **Cancel (charge fee)** and **Refund**.

## Dispatch engine

`netlify/functions/dispatchEngine.ts` holds the rules; storage, messaging, payments and the clock are passed in (`Deps`), so `scripts/check-dispatch.ts` tests it with in-memory fakes. `dispatchStore.ts` is the SQL version. When a booking becomes `searching`, `dispatchStart` offers it to the top 5 eligible photographers (rating, then reliability); after 2 minutes everyone else eligible gets wave 2. Eligible means: active profile, same region (or no location, treated as anywhere in Thailand), offers the service, messenger-linked, no overlapping assigned booking (start to start + hours + 1 hour), and for "now" bookings `photographer_availability.available`. First `acceptOffer(offerId, etaMinutes)` wins in one SQL update: the booking becomes `assigned`, the winner gets the customer's first name, WhatsApp link, place and notes (never the PIN), the others are told it is taken. Nothing is captured at accept.

Then `enRoute`, `photographerAtLocation` (check-in within 300 m), `arriveBooking` (the customer's PIN, 5 attempts, then `captureBooking` in full and `in_progress`; a failed capture sets `payment_issue`, alerts admin, and `retryPayment` tries again), `customerNoShow` (15+ minutes after check-in, before the PIN: captures `noShowFee`, releases the rest, `completed_no_show`) and `completeBooking`. A photographer who cancels, or has not checked in by start + 30 minutes (scheduled) or accept + ETA + 30 minutes (now), is penalised in `photographer_reliability` and the booking is offered again. `dispatch-tick` runs every minute: wave 2, "now" bookings nobody accepted in 30 minutes become `no_match` and the hold is voided, scheduled bookings without a photographer 6 hours before start alert admin (and become `no_match` 2 hours before start; one that a photographer accepted and then left keeps searching until start). From 24 hours before the start, an assigned scheduled booking whose PayPal hold is over 3 days old has it renewed once; a failure alerts admin and emails the `new-booking` form marked "Payment problem".

Messaging goes through the `Messenger` interface. The default `log` messenger links every photographer and writes to `dispatch_outbox`, shown at `GET /api/admin/outbox` (admin session). Photographer-facing endpoints for these functions (accept, decline, en route, check-in, arrive) are not built yet.

`/admin` has a **Dispatch** tab (refreshes every 10 seconds): bookings grouped by status with offers per wave, the assigned photographer, ETA, check-in and PIN attempts; manual assign, re-dispatch, cancel (with or without fee), refund, and the log-messenger outbox. The **Simulate ...** buttons move a booking through the flow without a photographer app (the PIN one really captures the payment); they are refused while `PAYPAL_ENV` is `live`. The Photographers tab shows each approved photographer's availability toggle and reliability counters.

## Admin LINE messages

Set `ADMIN_LINE_PHOTOGRAPHER_ID` to the id of a photographer whose LINE is linked (this also needs `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN`). That LINE account gets two messages for each paid booking (a summary, then the job offer to forward) and one for every admin alert, on top of the emails. Unset or not linked sends nothing.

## LINE messenger

`MESSENGER=line` (default `log`) sends offers, assignments and 2-hour reminders to photographers on LINE; it needs `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN`, and falls back to the log messenger if either is missing. Optional: `PHOTOGRAPHER_SIGNUP_URL` (the sign-up link sent to unknown numbers, default the site). In the LINE console set the webhook URL to `https://photography-invite.netlify.app/api/line-webhook` (signature checked with `x-line-signature`, each `webhookEventId` handled once). Then run `LINE_CHANNEL_ACCESS_TOKEN=... node scripts/line-rich-menu.mjs` once to create the menu (Available / Offline / My jobs / My earnings); `--dry-run <folder>` only writes the image and JSON.

Linking: a photographer adds the account and types the phone number they signed up with; if it matches exactly one approved photographer who is not linked to another LINE user, their LINE user id is stored in `photographer_availability.channel`. (LINE has no way to ask for a phone number, so they type it.) Unknown numbers get the sign-up link; `/admin` > Photographers has **Unlink LINE**. Offers are Flex messages in Thai and English with Accept 20/40/60 (now) or Accept (scheduled) and Can't; taps call `acceptOffer`/`declineOffer`. The assignment card shows the customer's first name, WhatsApp and map links and notes, never the PIN, with On my way, I'm here (share LINE location, within 300 m), Enter PIN (the charge happens here), Customer didn't show (15+ minutes after check-in, from My jobs) and Done. Answers use reply tokens; only offers, assignments and reminders are pushed. Earnings use the current pay in the pricing config. Run `npm run test:mobile-api` for the mocked-LINE tests.

## Earnings, ratings and payouts

When a booking becomes `completed` or `completed_no_show`, one `photographer_ledger` row is written: the photographer's pay from the pricing config (first-hour pay plus extra-hour pay; for a no-show, the captured fee times `payFirstHour / firstHourPrice`, which is the fee minus the platform's commission) and the amount captured. The admin **complete** action writes it too. `POST /api/bookings/:id/rate?token=` takes `{ rating: 1-5, comment? }` once, only for a `completed` booking, and sets the photographer's rating (in `photographer_profiles` and `photographer_leads`, which dispatch ranks on) to the average of all their ratings.

`/admin` > **Payouts**: pick a date range (Thailand dates) to see what each photographer is owed (unpaid ledger rows in the range), edit their payout method (PromptPay, TrueMoney or bank), and **Mark paid** with the transfer reference and date. That fixes the paid rows to a payout, so they cannot be paid twice, and sends a LINE receipt when `MESSENGER=line`. Payout details are encrypted with AES-256-GCM using `PAYOUT_ENCRYPTION_KEY` (16+ characters; without it nothing can be saved or read, and losing it makes saved details unreadable). Admin sees them decrypted; receipts and LINE never include the account number. LINE **My earnings** shows the unpaid balance, the last payout and recent unpaid jobs.
