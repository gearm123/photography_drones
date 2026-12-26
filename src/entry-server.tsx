import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import App from './App.tsx'
import { delivery, photoAnswer, photoQuestion } from './content/delivery.ts'
import { supportEmail } from './content/photographerOffer.ts'
import { landingHead } from './landing/head.ts'
import { LandingPage } from './landing/LandingPage.tsx'
import { landingPages } from './landing/pages.ts'
import { publicPricing, setBuildPricing } from './lib/pricing.ts'
import { LanguageProvider } from './i18n/LanguageContext.tsx'
import type { Locale } from './i18n/types.ts'
import { seoHead } from './seo/documentHead.ts'
import { BOOKING_URL, INDEXABLE_LOCALES, SITE_ORIGIN, htmlTag, localeUrl } from './seo/site.ts'

export function render(locale: Locale = 'en') {
  return renderToString(
    <StrictMode>
      <LanguageProvider initialLocale={locale}>
        <App />
      </LanguageProvider>
    </StrictMode>,
  )
}

export const landingSlugs = landingPages.map((page) => page.slug)

export function renderLanding(slug: string) {
  const page = landingPages.find((item) => item.slug === slug)
  if (!page) throw new Error(`Unknown landing page ${slug}`)
  return {
    head: landingHead(page),
    body: renderToString(
      <LanguageProvider>
        <LandingPage page={page} />
      </LanguageProvider>,
    ),
  }
}

export { BOOKING_URL, INDEXABLE_LOCALES, SITE_ORIGIN, htmlTag, localeUrl, publicPricing, setBuildPricing, seoHead, supportEmail, delivery, photoAnswer, photoQuestion }
