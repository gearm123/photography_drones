import { airwallexProvider } from './airwallex.ts'
import { paypalProvider } from './paypal.ts'

export type Booking = {
  id: string
  customerToken: string
  totalAmount: number
  currency: string
  paymentId: string | null
  /** Set when the provider needs them to create the payment. */
  reference?: string
  returnUrl?: string
  /** Prefills the payment page; PayPal only. */
  payer?: { name?: string; phone?: string; email?: string }
  /** Language of the PayPal page, such as "th-TH". */
  locale?: string
}

export type PaymentProvider = {
  name: string
  /** The status a new booking starts in. */
  initialStatus: 'payment_pending'
  createPayment(booking: Booking): Promise<{ paymentId: string | null; checkoutUrl: string | null }>
  capture(booking: Booking): Promise<void>
  cancel(booking: Booking): Promise<void>
}

const mock: PaymentProvider = {
  name: 'mock',
  initialStatus: 'payment_pending',
  async createPayment(booking) {
    return { paymentId: `mock_${booking.id}`, checkoutUrl: `/pay/${booking.id}?token=${booking.customerToken}` }
  },
  async capture() {},
  async cancel() {},
}

/** Payment happens outside the site: the admin sends a payment link and marks it paid. */
const manual: PaymentProvider = {
  name: 'manual',
  initialStatus: 'payment_pending',
  async createPayment() {
    return { paymentId: null, checkoutUrl: null }
  },
  async capture() {},
  async cancel() {},
}

/**
 * The provider with this name, by default the one in PAYMENT_PROVIDER ("manual" when unset),
 * or null when it is unknown or not configured.
 */
export function paymentProvider(name = process.env.PAYMENT_PROVIDER?.trim() || 'manual'): PaymentProvider | null {
  if (name === 'manual') return manual
  // Closing a PayPal booking needs no PayPal call, so this works even when PayPal is not configured.
  if (name === 'paypal') return paypalProvider
  if (name === 'airwallex') return airwallexProvider()
  return name === 'mock' ? mock : null
}
