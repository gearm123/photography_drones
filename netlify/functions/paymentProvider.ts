import { airwallexProvider } from './airwallex.ts'

export type Booking = {
  id: string
  customerToken: string
  totalAmount: number
  currency: string
  paymentId: string | null
}

export type PaymentProvider = {
  name: string
  /** The status a new booking starts in. */
  initialStatus: 'requested' | 'awaiting_payment'
  createPayment(booking: Booking): Promise<{ paymentId: string | null; checkoutUrl: string | null }>
  capture(booking: Booking): Promise<void>
  cancel(booking: Booking): Promise<void>
}

const mock: PaymentProvider = {
  name: 'mock',
  initialStatus: 'awaiting_payment',
  async createPayment(booking) {
    return { paymentId: `mock_${booking.id}`, checkoutUrl: `/pay/${booking.id}?token=${booking.customerToken}` }
  },
  async capture() {},
  async cancel() {},
}

/** Payment happens outside the site: the admin sends a payment link and marks it paid. */
const manual: PaymentProvider = {
  name: 'manual',
  initialStatus: 'requested',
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
  if (name === 'airwallex') return airwallexProvider()
  return name === 'mock' ? mock : null
}
