// Every landing page image, with where it came from. To replace one, put the new webp (1200×800) in
// public/images/landing/ and change its entry here. The photos are illustrative: they are not our
// photographers' work, and none is presented as a picture of a particular place.
// Pexels licence: https://www.pexels.com/license/

export const landingImages = {
  beachSunrise: {
    file: 'beach-sunrise.webp',
    alt: 'A palm tree leaning over a sandy beach as the sun sits low above the sea',
    source: 'https://www.pexels.com/photo/coconut-tree-on-beach-during-sunset-9920479/',
  },
  family: {
    file: 'family.webp',
    alt: 'A photographer taking a picture of a family of four on a sunny coastal path',
    source: 'Cropped from public/images/hero-family-1800.webp, already in this repository; original source not recorded',
  },
  coupleSunset: {
    file: 'couple-sunset.webp',
    alt: 'Silhouette of a couple holding hands at the water’s edge under an orange sky',
    source: 'https://www.pexels.com/photo/romantic-couple-walking-on-beach-at-sunset-37804737/',
  },
  palmBeach: {
    file: 'palm-beach.webp',
    alt: 'Tall coconut palms and thatched shades under a blue sky',
    source: 'https://www.pexels.com/photo/tropical-beach-paradise-with-palm-trees-31562300/',
  },
  palmShore: {
    file: 'palm-shore.webp',
    alt: 'A grove of coconut palms with a turquoise sea behind it',
    source: 'https://www.pexels.com/photo/tropical-beach-with-palm-trees-and-blue-sky-30441778/',
  },
} as const

export const LANDING_IMAGE_SIZE = { width: 1200, height: 800 } as const

export type LandingImageId = keyof typeof landingImages

export const landingImagePath = (id: LandingImageId) => `/images/landing/${landingImages[id].file}`
