import { Footer } from '../components/Footer.tsx'
import { Logo } from '../components/Header.tsx'
import { Eyebrow } from '../components/Reveal.tsx'
import { bookingTotal, publicPricing } from '../lib/pricing.ts'
import { BOOKING_URL } from '../seo/site.ts'
import { LANDING_IMAGE_SIZE, landingImagePath, landingImages } from './images.ts'
import { MAIN_LANDING_SLUG, landingPages, type LandingPageContent } from './pages.ts'

// Rendered to plain HTML at build time and never hydrated, so no Reveal or other effects here.

const baht = (amount: number) => `฿${amount.toLocaleString('en-US')}`

const button = 'inline-flex min-h-12 items-center justify-center rounded-full bg-ink px-6 text-base font-medium text-foam hover:bg-sea'
const section = 'border-t border-line px-5 py-14 sm:px-8 sm:py-20'
const heading = 'text-3xl sm:text-4xl'

function BookButton({ page }: { page: string }) {
  return (
    <a href={BOOKING_URL} data-book={page} className={button}>
      Book a photographer
    </a>
  )
}

function Prices({ examples }: { examples?: boolean }) {
  // Drone is not on sale yet. public/live-prices.js replaces these figures with the live ones.
  const tiers = publicPricing('thailand').tiers.filter((tier) => tier.id !== 'drone')
  return (
    <>
      <ul id="prices" className="mt-6 grid gap-3">
        {tiers.map((tier) => (
          <li key={tier.id} data-service={tier.id} className="rounded-2xl border border-line bg-foam px-4 py-3">
            <strong>{tier.name}</strong>
            {` — from ${baht(tier.firstHourPrice)} first hour, +${baht(tier.extraHourPrice)} per extra hour`}
          </li>
        ))}
      </ul>
      {examples ? (
        <table className="mt-6 w-full text-start text-sm sm:text-base">
          <caption className="mb-3 text-start font-medium">Example totals</caption>
          <thead>
            <tr className="border-b border-ink/20">
              <th scope="col" className="py-2 text-start font-medium">Hours</th>
              {tiers.map((tier) => (
                <th key={tier.id} scope="col" className="py-2 text-end font-medium">
                  {tier.id === 'phone' ? 'Phone' : 'Camera'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4].map((hours) => (
              <tr key={hours} className="border-b border-line">
                <th scope="row" className="py-2 text-start font-normal">{hours}</th>
                {tiers.map((tier) => (
                  <td key={tier.id} data-total={tier.id} data-hours={hours} className="py-2 text-end">
                    {baht(bookingTotal(tier, hours))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  )
}

export function LandingPage({ page }: { page: LandingPageContent }) {
  const others = landingPages.filter((item) => item.slug !== page.slug)

  return (
    <div id="top">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line/80 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
          <Logo href="/" />
          <a
            href={BOOKING_URL}
            data-book={page.slug}
            className="inline-flex min-h-11 items-center rounded-full bg-ink px-4 text-sm font-medium whitespace-nowrap text-foam hover:bg-sea"
          >
            Book a photographer
          </a>
        </div>
      </header>
      <main id="main">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-10 sm:px-8 sm:py-16 lg:grid-cols-2 lg:gap-14">
          <div>
            <nav aria-label="Breadcrumb" className="text-sm text-muted">
              <a href="/" className="underline underline-offset-4">Tripframe</a>
              {page.slug !== MAIN_LANDING_SLUG ? (
                <>
                  <span aria-hidden="true"> / </span>
                  <a href={`/${MAIN_LANDING_SLUG}/`} className="underline underline-offset-4">Koh Samui photographer</a>
                </>
              ) : null}
              <span aria-hidden="true"> / </span>
              <span aria-current="page">{page.name}</span>
            </nav>
            <div className="mt-6">
              <Eyebrow>{page.eyebrow}</Eyebrow>
            </div>
            <h1 className="mt-4 text-[2.5rem] sm:text-5xl lg:text-[3.5rem]">{page.h1}</h1>
            <div className="mt-6">
              <BookButton page={page.slug} />
            </div>
            {page.intro.map((text) => (
              <p key={text} className="mt-5 text-muted">{text}</p>
            ))}
          </div>
          <img
            src={landingImagePath(page.image)}
            alt={landingImages[page.image].alt}
            {...LANDING_IMAGE_SIZE}
            className="aspect-[3/2] h-auto w-full rounded-[1.7rem] object-cover lg:aspect-[4/5]"
          />
        </div>

        {page.sections.map((block) => (
          <section key={block.title} className={section}>
            <div className="mx-auto max-w-3xl">
              <h2 className={heading}>{block.title}</h2>
              {block.paragraphs.map((text) => (
                <p key={text} className="mt-4 text-muted">{text}</p>
              ))}
              {block.items ? (
                <ul className="mt-6 grid gap-4">
                  {block.items.map((item) => (
                    <li key={item.title} className="rounded-[1.4rem] border border-line bg-foam p-5">
                      <h3 className="text-xl">{item.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-muted">{item.body}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
        ))}

        <section className={`${section} bg-sand/70`}>
          <div className="mx-auto max-w-3xl">
            <h2 className={heading}>{page.booking.title}</h2>
            <ol className="mt-8 grid gap-6">
              {page.booking.steps.map((step, index) => (
                <li key={step.title} className="border-t border-ink/15 pt-5">
                  <p className="font-display text-2xl text-sea">{String(index + 1).padStart(2, '0')}</p>
                  <h3 className="mt-2 text-xl">{step.title}</h3>
                  <p className="mt-2 text-muted">{step.body}</p>
                </li>
              ))}
            </ol>
            <p className="mt-6 font-medium">{page.booking.after}</p>
          </div>
        </section>

        <section className={section}>
          <div className="mx-auto max-w-3xl">
            <h2 className={heading}>{page.prices.title}</h2>
            <p className="mt-4 text-muted">{page.prices.intro}</p>
            <Prices examples={page.prices.examples} />
            <p className="mt-4 text-sm text-muted">{page.prices.after}</p>
          </div>
        </section>

        <section className={section}>
          <div className="mx-auto max-w-3xl">
            <h2 className={heading}>Questions and answers</h2>
            <div className="mt-6 divide-y divide-line border-y border-line">
              {page.faqs.map((item) => (
                <details key={item.question} className="py-4">
                  <summary className="cursor-pointer text-lg font-medium">{item.question}</summary>
                  <p className="mt-3 text-sm leading-relaxed text-muted">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className={section}>
          <div className="mx-auto max-w-3xl">
            <h2 className={heading}>{page.moreTitle}</h2>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {others.map((item) => (
                <li key={item.slug}>
                  <a href={`/${item.slug}/`} className="block h-full rounded-2xl border border-line bg-foam px-4 py-3 hover:border-ink/40">
                    {item.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={`${section} bg-sand/70 text-center`}>
          <div className="mx-auto max-w-3xl">
            <h2 className={heading}>{page.closing.title}</h2>
            <p className="mt-4 text-muted">{page.closing.body}</p>
            <div className="mt-7">
              <BookButton page={page.slug} />
            </div>
          </div>
        </section>
      </main>
      <Footer base="/" page={page.slug} note="Photos on this page are illustrative." />
    </div>
  )
}
