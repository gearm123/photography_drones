/** Payment links sent to customers must be on one of these domains or a subdomain of one. */
export const PAYMENT_LINK_DOMAINS: Record<string, string> = {
  'paypal.com': 'PayPal',
  'paypal.me': 'PayPal',
  'tranzila.com': 'Tranzila',
  'meshulam.co.il': 'Grow',
  'grow.link': 'Grow',
  'greeninvoice.co.il': 'Morning',
}

function domainOf(host: string): string | undefined {
  return Object.keys(PAYMENT_LINK_DOMAINS).find((domain) => host === domain || host.endsWith(`.${domain}`))
}

/** The link in normal form, or null when it is not an https link on an allowed domain. */
export function checkPaymentLink(value: string): string | null {
  const raw = value.trim()
  if (raw.length > 500) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || !domainOf(url.hostname)) return null
    return url.toString()
  } catch {
    return null
  }
}

export function paymentProviderName(link: string): string {
  const host = new URL(link).hostname
  const domain = domainOf(host)
  return domain ? PAYMENT_LINK_DOMAINS[domain] : host
}
