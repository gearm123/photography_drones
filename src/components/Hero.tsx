import { useLanguage } from '../i18n/LanguageContext.tsx'
import { BOOKING_URL } from '../seo/site.ts'

export function Hero() {
  const { t } = useLanguage()

  return (
    <section className="grid lg:min-h-[calc(100svh-7.5rem)] lg:grid-cols-2">
      <div className="order-2 flex flex-col justify-center px-5 py-12 sm:px-10 lg:order-1 lg:px-14 lg:py-16 xl:px-20">
        <p className="text-xs font-medium tracking-[0.18em] text-clay uppercase">{t.hero.eyebrow}</p>
        <h1 className="mt-5 max-w-xl text-[2.7rem] text-ink sm:text-6xl lg:text-[4.1rem]">{t.hero.title}</h1>
        <p className="mt-6 max-w-lg text-lg text-muted sm:text-xl">{t.hero.subtitle}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <a href={BOOKING_URL} data-book className="inline-flex min-h-12 items-center justify-center rounded-full bg-ink px-6 text-base font-medium text-foam hover:bg-sea">
            {t.hero.book}
          </a>
          <a href="#photographers" className="inline-flex min-h-12 items-center justify-center rounded-full border border-ink/15 bg-foam px-6 text-base font-medium text-ink hover:border-ink/40">
            {t.hero.join}
          </a>
        </div>
        <p className="mt-6 max-w-md text-sm text-muted">{t.hero.note}</p>
      </div>
      <div className="order-1 relative min-h-[52vh] lg:order-2 lg:min-h-full">
        <img
          src="/images/hero-family-900.webp"
          srcSet="/images/hero-family-900.webp 900w, /images/hero-family-1800.webp 1800w"
          sizes="(min-width: 1024px) 50vw, 100vw"
          width={1800}
          height={1200}
          alt={t.hero.imageAlt}
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover object-[center_38%]"
        />
      </div>
    </section>
  )
}
