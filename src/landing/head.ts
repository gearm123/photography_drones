import { SITE_NAME, SITE_ORIGIN } from '../seo/site.ts'
import { LANDING_IMAGE_SIZE, landingImagePath, landingImages } from './images.ts'
import { MAIN_LANDING_SLUG, type LandingPageContent } from './pages.ts'

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

function structuredData(page: LandingPageContent, url: string) {
  const organizationId = `${SITE_ORIGIN}/#organization`
  const crumbs = [
    { name: SITE_NAME, item: `${SITE_ORIGIN}/` },
    ...(page.slug === MAIN_LANDING_SLUG ? [] : [{ name: 'Koh Samui photographer', item: `${SITE_ORIGIN}/${MAIN_LANDING_SLUG}/` }]),
    { name: page.name, item: url },
  ]
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Service',
        '@id': `${url}#service`,
        name: page.name === 'Best photo spots' ? 'Photography sessions in Koh Samui' : page.h1.replace(/\.$/, ''),
        serviceType: 'Travel photography',
        description: page.description,
        url,
        areaServed: { '@type': 'City', name: 'Koh Samui', addressCountry: 'TH' },
        provider: { '@type': 'Organization', '@id': organizationId, name: SITE_NAME, url: `${SITE_ORIGIN}/` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: page.faqs.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: { '@type': 'Answer', text: item.answer },
        })),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: crumbs.map((crumb, index) => ({ '@type': 'ListItem', position: index + 1, ...crumb })),
      },
    ],
  }
}

export function landingHead(page: LandingPageContent): string {
  const url = `${SITE_ORIGIN}/${page.slug}/`
  const image = `${SITE_ORIGIN}${landingImagePath(page.image)}`
  const title = escape(page.title)
  const description = escape(page.description)
  const json = JSON.stringify(structuredData(page, url)).replace(/</g, '\\u003c')

  return `    <title>${title}</title>
    <meta name="description" content="${description}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="${LANDING_IMAGE_SIZE.width}" />
    <meta property="og:image:height" content="${LANDING_IMAGE_SIZE.height}" />
    <meta property="og:image:alt" content="${escape(landingImages[page.image].alt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
    <script type="application/ld+json">${json}</script>`
}
