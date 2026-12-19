/** The page where a customer follows their booking. Falls back to the plain done page when no web booking site is set. */
export function customerBookingUrl(booking: { id: unknown; customer_token: unknown }, siteUrl?: string): string {
  const site = siteUrl?.trim().replace(/\/+$/, '')
  if (!site) return 'https://photography-invite.netlify.app/pay/done'
  return `${site}/booking/${String(booking.id)}?token=${encodeURIComponent(String(booking.customer_token))}`
}
