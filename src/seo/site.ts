import { supportEmail } from '../content/photographerOffer.ts'
import type { Locale } from '../i18n/types.ts'

/** Public site origin. The build copies it into every public page. */
export const SITE_ORIGIN = 'https://gettripframe.com'

/** Where customers book. */
export const BOOKING_URL = 'https://book.gettripframe.com'

export const SITE_NAME = 'Tripframe'
export const SUPPORT_EMAIL = supportEmail

export const INDEXABLE_LOCALES = ['en', 'he', 'fr', 'ru', 'th'] as const satisfies readonly Locale[]

const OG_LOCALE: Record<Locale, string> = {
  en: 'en_US',
  he: 'he_IL',
  fr: 'fr_FR',
  ru: 'ru_RU',
  th: 'th_TH',
}

export function localePath(locale: Locale): string {
  return locale === 'en' ? '/' : `/${locale}/`
}

export function localeUrl(locale: Locale): string {
  return new URL(localePath(locale), `${SITE_ORIGIN}/`).href
}

export function localeFromPath(pathname: string): Locale {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/he' || path === '/fr' || path === '/ru' || path === '/th') return path.slice(1) as Locale
  return 'en'
}

export function ogLocale(locale: Locale): string {
  return OG_LOCALE[locale]
}

export function htmlTag(kind: Locale | 'admin'): string {
  if (kind === 'admin') return '<html lang="en" class="admin-route">'
  const dir = kind === 'he' ? 'rtl' : 'ltr'
  return `<html lang="${kind}" dir="${dir}">`
}
