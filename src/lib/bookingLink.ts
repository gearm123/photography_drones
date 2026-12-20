/**
 * The page where a customer follows their booking. The access token is in `bt`, not `token`: PayPal adds its own `token`
 * (the order id) to the return URL and the two collided. Links made earlier carry `token` and still work in the app.
 * Falls back to the plain done page when no web booking site is set. */
export function customerBookingUrl(booking: { id: unknown; customer_token: unknown }, siteUrl?: string): string {
  const site = siteUrl?.trim().replace(/\/+$/, '')
  if (!site) return 'https://photography-invite.netlify.app/pay/done'
  return `${site}/booking/${String(booking.id)}?bt=${encodeURIComponent(String(booking.customer_token))}`
}
