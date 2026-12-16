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
  createPayment(booking: Booking): Promise<{ paymentId: string; checkoutUrl: string }>
  capture(booking: Booking): Promise<void>
  cancel(booking: Booking): Promise<void>
}

const mock: PaymentProvider = {
  name: 'mock',
  async createPayment(booking) {
    return { paymentId: `mock_${booking.id}`, checkoutUrl: `/pay/${booking.id}?token=${booking.customerToken}` }
  },
  async capture() {},
  async cancel() {},
}

/** The provider named by PAYMENT_PROVIDER (default "mock"), or null when it is unknown or not configured. */
export function paymentProvider(): PaymentProvider | null {
  const name = process.env.PAYMENT_PROVIDER?.trim() || 'mock'
  if (name === 'airwallex') return airwallexProvider()
  return name === 'mock' ? mock : null
}
