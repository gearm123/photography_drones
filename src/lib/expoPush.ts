export const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[^\]\s]{4,200}\]$/

const messages: Record<string, (b: Record<string, unknown>) => { title: string; body: string }> = {
  payment_pending: (b) => ({
    title: 'Your photographer is confirmed',
    body: `Tap to pay ฿${b.total_amount} and lock in your booking ${b.reference}.`,
  }),
  searching: (b) => ({ title: 'Payment received', body: `${b.reference} is paid. We're finding your photographer.` }),
  assigned: (b) => ({ title: 'Photographer assigned', body: `${b.reference} has a photographer. Tap to see details.` }),
  en_route: (b) => ({ title: 'Your photographer is on the way', body: `${b.reference}: show them your PIN when they arrive.` }),
  no_match: (b) => ({ title: 'No photographer available', body: `${b.reference}: we could not find one. Your card was not charged.` }),
  confirmed: (b) => ({ title: "You're booked!", body: `${b.reference} is confirmed. See you at ${b.meeting_point}.` }),
  cancelled: (b) => ({ title: 'Booking cancelled', body: `${b.reference} was cancelled.` }),
  completed: () => ({ title: 'Thanks for shooting with Tripframe', body: 'Your photos are on the way.' }),
}

/** Never throws: a failed push must not block the admin action. */
export async function sendBookingPush(booking: Record<string, unknown>, status: string): Promise<void> {
  const token = typeof booking.push_token === 'string' ? booking.push_token : ''
  const message = messages[status]
  if (!token || !message) return
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ to: token, sound: 'default', ...message(booking), data: { bookingId: String(booking.id), customerToken: String(booking.customer_token), reference: String(booking.reference) } }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) console.error(`booking push failed: ${response.status}`)
  } catch (error) {
    console.error(`booking push failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}
