// The English customer landing pages. Each page has its own wording: do not copy paragraphs between them.
// Prices are never typed into the text; the page fills them from src/lib/pricing.ts and /api/pricing.
import { photoAnswer, photoQuestion } from '../content/delivery.ts'
import type { LandingImageId } from './images.ts'

export type LandingSection = {
  title: string
  paragraphs: string[]
  items?: { title: string; body: string }[]
}

export type LandingPageContent = {
  slug: string
  /** Short name, used in links and the breadcrumb. */
  name: string
  title: string
  description: string
  h1: string
  eyebrow: string
  image: LandingImageId
  intro: string[]
  sections: LandingSection[]
  booking: { title: string; steps: { title: string; body: string }[]; after: string }
  prices: { title: string; intro: string; after: string; examples?: boolean }
  faqs: { question: string; answer: string }[]
  moreTitle: string
  closing: { title: string; body: string }
}

export const MAIN_LANDING_SLUG = 'koh-samui-photographer'

export const landingPages: LandingPageContent[] = [
  {
    slug: MAIN_LANDING_SLUG,
    name: 'Koh Samui photographer',
    title: 'Koh Samui Photographer — Book Online | Tripframe',
    description: 'Book a Koh Samui photographer online, for now or up to 7 days ahead. Phone or camera sessions by the hour. Your card is charged only when they arrive.',
    h1: 'A Koh Samui photographer, booked online.',
    eyebrow: 'Koh Samui, Thailand',
    image: 'beachSunrise',
    intro: [
      'You came to Samui for the beaches, the palm trees and the slow evenings, and most of your pictures will still be taken at arm’s length. Tripframe sends a local photographer to the place you choose, so that everyone in your group gets to be in the photo.',
      'You do not need to search social media or wait for quotes. Pick a service, the number of hours and a meeting point, and we offer your booking to approved photographers on the island.',
    ],
    sections: [
      {
        title: 'What you can book',
        paragraphs: [
          'There are two kinds of session today. Choose by how you want to use the pictures, and by your budget.',
        ],
        items: [
          { title: 'Phone photography', body: 'Shot on a phone, not on a camera. A good fit for social posts, quick holiday memories and a relaxed walk.' },
          { title: 'Camera photography', body: 'Shot on a camera. A good fit for portraits you may want to print or frame, and for occasions that matter to you.' },
          { title: 'Drone photography', body: 'Coming soon. It cannot be booked yet.' },
        ],
      },
      {
        title: 'Where on the island',
        paragraphs: [
          'You set the meeting point: the beach by your hotel, your villa, a street in Bophut or a viewpoint you found on a drive. Chaweng and Lamai on the east side face the sunrise. Lipa Noi and Taling Ngam on the west side face the sunset. Temples such as Wat Plai Laem are photogenic too, as long as shoulders and knees are covered.',
          'Think about when as well as where. The first hour after sunrise and the last hour before sunset give soft, warm light. Around midday the sun is high and strong, so look for shade under palms or choose an indoor spot.',
        ],
      },
      {
        title: 'Before your session',
        paragraphs: [
          'Write anything useful in the booking notes, for example who is coming, what you are celebrating, or the pictures you have in mind. Bring water and sunscreen, and charge your own phone so your photographer can reach you. If it looks like rain, remember that tropical showers are often short, and a covered meeting point helps.',
        ],
      },
    ],
    booking: {
      title: 'How booking works',
      steps: [
        { title: 'Send your request', body: 'Ask for a photographer now, or pick a start time from 4 hours to 7 days ahead. Your card is held for the price; it is not charged yet.' },
        { title: 'We look for a photographer', body: 'We offer the job to approved photographers. When one accepts, you see their first name, photo and rating.' },
        { title: 'Meet and share your PIN', body: 'When your photographer arrives, give them your 4-digit PIN. Only then is your card charged.' },
      ],
      after: 'If no photographer is found, you are not charged.',
    },
    prices: {
      title: 'Prices',
      intro: 'Every session has a first-hour price and a lower price for each extra hour, in Thai baht.',
      after: 'Our service fee is included. You see the total before you approve the payment.',
    },
    faqs: [
      { question: 'Can I book a photographer for today?', answer: 'Yes. Choose “now” and we offer your request to photographers straight away. We cannot promise that someone is free, and if nobody accepts you are not charged.' },
      { question: 'How far ahead can I book?', answer: 'Any start time from 4 hours to 7 days from now. If your holiday is further off, come back in the week of your session.' },
      { question: 'Can I choose a particular photographer?', answer: 'Not by name. Your booking is offered to approved photographers, and you see who accepted before you meet.' },
      { question: 'Can I cancel?', answer: 'Cancelling is free until a photographer is assigned. After that, a scheduled booking is still free to cancel until 24 hours before it starts, and a “now” booking for 5 minutes. Later, a fee equal to the first-hour price applies.' },
      { question: 'Do you also cover Koh Phangan and Koh Tao?', answer: 'Yes, you can request a session on either island as well as on Koh Samui.' },
      { question: photoQuestion, answer: photoAnswer },
    ],
    moreTitle: 'Plan your photos',
    closing: { title: 'Ready when you are', body: 'Choose a time and a meeting point, and leave the selfie stick in the room.' },
  },
  {
    slug: 'koh-samui-family-photographer',
    name: 'Family photographer',
    title: 'Koh Samui Family Photographer — Holiday Sessions | Tripframe',
    description: 'A Koh Samui family photographer for your holiday: parents, children and grandparents in one picture. Phone or camera sessions, booked online by the hour.',
    h1: 'Koh Samui family photographer.',
    eyebrow: 'Family holidays',
    image: 'family',
    intro: [
      'In most family holiday albums, one parent is missing from nearly every frame, because that parent is holding the phone. A family session puts all of you in the picture: building sandcastles, walking to dinner, or squeezed together on a swing.',
      'Grandparents, cousins and babies are welcome. Tell us in the booking notes how many of you there are and how old the children are, so your photographer knows what to expect.',
    ],
    sections: [
      {
        title: 'Planning around children',
        paragraphs: [
          'Children give you their best mood when they are rested, fed and not too hot. In Samui’s climate that usually means early morning or late afternoon. A one-hour session is plenty for many young families; add an hour if you want a change of clothes or a second spot.',
        ],
        items: [
          { title: 'Keep it close', body: 'Meet at your hotel beach or villa, so there is no taxi ride before the smiles.' },
          { title: 'Bring a distraction', body: 'A bucket, a ball or a favourite snack gives shy children something to do besides looking at the lens.' },
          { title: 'Dress for comfort', body: 'Light colours that go together look calm on a beach. Pack dry clothes if anyone is likely to end up in the sea.' },
        ],
      },
      {
        title: 'Places that suit families',
        paragraphs: [
          'Chaweng and Lamai have long stretches of sand with morning light, and cafés nearby for afterwards. Lipa Noi on the west coast is popular for calm, shallow water and sunset colour, though the depth changes with the tide, so keep an eye on little ones. Fisherman’s Village in Bophut works well for a stroll with old shophouses as a backdrop.',
          'If you would like temple pictures, the Big Buddha and Wat Plai Laem are close to each other in the north-east. Cover shoulders and knees, and expect hot stone underfoot where shoes come off.',
        ],
      },
      {
        title: 'Phone or camera?',
        paragraphs: [
          'A phone session is shot on a phone, and suits pictures that will live in the family chat. If you are hoping to print a large photo for the wall or give framed copies to grandparents, book a camera session. Drone photos of the whole beach are coming soon, but are not on sale yet.',
        ],
      },
    ],
    booking: {
      title: 'Booking a family session',
      steps: [
        { title: 'Pick a calm time', body: 'Book from 4 hours up to 7 days ahead and choose a slot that avoids nap time. You can also ask for someone now.' },
        { title: 'Approve the hold', body: 'The price is held on your card while we find a photographer. Nothing is taken at this point.' },
        { title: 'Hand over the PIN', body: 'Your photographer arrives, you give them your 4-digit PIN, and the payment is made then.' },
      ],
      after: 'No photographer found means no charge to your family.',
    },
    prices: {
      title: 'What a family session costs',
      intro: 'The price is for the session, shown per hour below, not per person.',
      after: 'Payment is in Thai baht and includes our service fee.',
    },
    faqs: [
      { question: 'Is there an extra charge for children?', answer: 'No. You pay for the service and the hours you book.' },
      { question: 'What if a child has a meltdown?', answer: 'It happens. Take a break, have a drink in the shade and carry on. The session still ends at the booked time, so booking a second hour gives you more room.' },
      { question: 'Can we meet at our resort?', answer: 'You can give your resort as the meeting point. Check first that the resort allows a visiting photographer on its grounds or private beach.' },
      { question: 'What if it rains?', answer: 'Samui showers often pass quickly, so a sheltered meeting point helps. If you want to cancel a scheduled session, it is free until 24 hours before the start.' },
      { question: 'What if we are late?', answer: 'Aim to be there on time. The session ends at the booked time, and after 15 minutes of waiting without your PIN the booking can be closed as a no-show, with a fee equal to the first-hour price.' },
      { question: photoQuestion, answer: photoAnswer },
    ],
    moreTitle: 'More for your family trip',
    closing: { title: 'Get everyone in one photo', body: 'Choose a time your children will enjoy, and let someone else hold the phone or camera.' },
  },
  {
    slug: 'koh-samui-couple-photoshoot',
    name: 'Couple and honeymoon photoshoot',
    title: 'Koh Samui Couple & Honeymoon Photoshoot | Tripframe',
    description: 'Plan a Koh Samui couple photoshoot for a honeymoon, anniversary or proposal. Choose a beach and time, and book a local photographer online.',
    h1: 'Koh Samui couple and honeymoon photoshoot.',
    eyebrow: 'For two',
    image: 'coupleSunset',
    intro: [
      'A honeymoon goes by quickly, and the only photos of you together are often the ones a waiter took. An hour with a photographer gives you both something better: walking, laughing and looking at each other instead of at a screen.',
      'This works just as well for an anniversary, an engagement, a babymoon or no occasion at all. If you are planning a proposal, say so in the booking notes and describe where you will be standing and what the signal is.',
    ],
    sections: [
      {
        title: 'Sunrise or sunset',
        paragraphs: [
          'For sunrise, go east. Chaweng and Lamai look out over the Gulf in the direction the sun comes up, and the sand is quieter early in the day. Silver Beach, also called Crystal Bay, is a small cove between them with rounded boulders and clear water.',
          'For sunset, go west. Taling Ngam and Lipa Noi are quieter than the main beach towns, with palm silhouettes and wide skies. Start about an hour before the sun goes down so you are not racing the light.',
        ],
      },
      {
        title: 'Feeling awkward is normal',
        paragraphs: [
          'Few people know what to do with their hands. Give yourselves something simple: walk along the water, share a coconut, whisper something silly. Unposed moments tend to look the most like you.',
        ],
        items: [
          { title: 'Outfits', body: 'Choose clothes that move in a breeze and do not fight with each other. Bare feet are fine on the sand.' },
          { title: 'Privacy', body: 'Popular beaches have other people on them. Pick an early hour or a smaller cove if you would like more space.' },
          { title: 'Keepsakes', body: 'Camera sessions suit a framed print at home. Phone sessions are shot on a phone and suit sharing while you are still away.' },
        ],
      },
      {
        title: 'Views from above',
        paragraphs: [
          'An aerial shot of the two of you on the sand is not available yet. Drone sessions are coming soon; for now you can book phone or camera photography.',
        ],
      },
    ],
    booking: {
      title: 'How to arrange it',
      steps: [
        { title: 'Choose your moment', body: 'Request a start from 4 hours to 7 days in advance, which suits sunrise and sunset plans. “Now” is there for spontaneous evenings.' },
        { title: 'Wait for a yes', body: 'Your card is held, not charged. We ask approved photographers, and show you who accepts.' },
        { title: 'Start with the PIN', body: 'On arrival, share your 4-digit PIN with your photographer. That is the moment you pay.' },
      ],
      after: 'And if we cannot find anyone, the hold is released and you pay nothing.',
    },
    prices: {
      title: 'Couple photoshoot prices',
      intro: 'One price covers both of you. Add hours if you would like two locations or two outfits.',
      after: 'Prices are in baht, service fee included.',
    },
    faqs: [
      { question: 'Can you help us keep a proposal secret?', answer: 'Put the plan in the booking notes. Booking messages go to the contact details you give, so use your own number and email, and keep your phone to yourself.' },
      { question: 'Can we do the shoot at two places?', answer: 'Yes, if they are close and you book enough hours. Travel between them uses session time.' },
      { question: 'Should we book a sunrise the night before?', answer: 'Earlier is better. A start must be at least 4 hours away when you book, and photographers need to see the request.' },
      { question: 'Who will photograph us?', answer: 'An approved photographer who accepts your booking. You see their first name, photo and rating once that happens.' },
      { question: 'What happens if our photographer does not show up?', answer: 'You are not charged. We try to find another, and if we cannot, the booking ends and the hold is released.' },
      { question: photoQuestion, answer: photoAnswer },
    ],
    moreTitle: 'Keep planning',
    closing: { title: 'An hour for the two of you', body: 'Pick a beach and a time of day, then put your own phones away.' },
  },
  {
    slug: 'koh-samui-photoshoot-price',
    name: 'Photoshoot prices',
    title: 'Koh Samui Photoshoot Price — Per Hour | Tripframe',
    description: 'What a photoshoot costs in Koh Samui: hourly prices for phone and camera sessions, example totals, when you pay and what cancelling costs.',
    h1: 'Koh Samui photoshoot price.',
    eyebrow: 'Clear hourly prices',
    image: 'palmBeach',
    intro: [
      'Asking around for a photoshoot can mean waiting for messages just to learn the price. Ours is listed here: one rate for the first hour and a lower one for every hour after it.',
      'The figures on this page are the same ones the booking uses. They depend on two things only: the kind of photography and the number of hours.',
    ],
    sections: [
      {
        title: 'Which service costs what, and why',
        paragraphs: [
          'Phone photography is the lower-priced option. As the name says, the pictures are shot on a phone. It is a sensible choice for social media, a casual stroll or a first try.',
          'Camera photography costs more and is shot on a camera. Consider it for honeymoons, family portraits and anything you expect to print. A drone tier is coming soon and cannot be ordered today, so we do not list it.',
        ],
      },
      {
        title: 'How many hours do you need?',
        paragraphs: [
          'A booking runs from 1 to 8 hours. These are rough guides, not rules.',
        ],
        items: [
          { title: 'One hour', body: 'One beach or one street, one outfit. Enough for a couple or a small family.' },
          { title: 'Two hours', body: 'Two nearby places, or a slower pace with children and breaks.' },
          { title: 'Three or more', body: 'A celebration, a day out, or a route with several stops. Travel between stops counts as session time.' },
        ],
      },
      {
        title: 'Costs to keep in mind',
        paragraphs: [
          'The session price does not include your own transport, meals or any entrance or parking charge at places you visit. If a resort, restaurant or venue asks for permission or a fee to take photos on its property, arrange that before the day.',
        ],
      },
    ],
    booking: {
      title: 'When you pay',
      steps: [
        { title: 'At booking: a hold', body: 'You approve the total and it is reserved on your card. This covers requests for now and for times 4 hours to 7 days ahead.' },
        { title: 'While we search: nothing', body: 'Approved photographers are offered your session. No money moves during this step.' },
        { title: 'At arrival: the charge', body: 'Your photographer arrives and you read them your 4-digit PIN. The held amount is then charged.' },
      ],
      after: 'When nobody is found for your booking, the price is never charged.',
    },
    prices: {
      title: 'Price list',
      intro: 'All amounts are in Thai baht and already include our service fee.',
      after: 'Your bank may convert baht into your home currency and add its own fee.',
      examples: true,
    },
    faqs: [
      { question: 'Is the price per person?', answer: 'No, it is per session. The hours and the service set the total.' },
      { question: 'Is there a deposit?', answer: 'There is no separate deposit. The full amount is held, then charged when your photographer arrives and receives the PIN.' },
      { question: 'What does cancelling cost?', answer: 'Nothing before a photographer is assigned, or until 24 hours before a scheduled start. For “now” bookings you have 5 minutes after assignment. After those points the fee is the first-hour price of your service.' },
      { question: 'What if I do not turn up?', answer: 'After your photographer has waited 15 minutes without receiving your PIN, the booking can be closed and the first-hour price charged. The rest of the hold is released.' },
      { question: 'Why does my bank show a pending payment?', answer: 'That is the hold. If the booking ends without a charge it is released, though your bank may take a few days to clear it.' },
      { question: photoQuestion, answer: photoAnswer },
    ],
    moreTitle: 'Decide what to shoot',
    closing: { title: 'See your total', body: 'Choose the service and hours; the full price appears before you approve anything.' },
  },
  {
    slug: 'koh-samui-photo-spots',
    name: 'Best photo spots',
    title: 'Best Photo Spots in Koh Samui — Where and When | Tripframe',
    description: 'The best photo spots in Koh Samui: sunrise beaches, granite rocks, Fisherman’s Village, temples and west-coast sunsets, with tips on when to go.',
    h1: 'Best photo spots in Koh Samui.',
    eyebrow: 'A short island guide',
    image: 'palmShore',
    intro: [
      'Samui is small enough to see two very different backdrops in one day, if you time it with the sun. Here are the places we would start with, grouped from morning to evening.',
    ],
    sections: [
      {
        title: 'Sunrise on the east coast',
        paragraphs: [],
        items: [
          { title: 'Chaweng Beach', body: 'The island’s best-known sweep of pale sand. It gets busy later, so arrive early for an open horizon and empty shoreline.' },
          { title: 'Lamai Beach', body: 'A long bay south of Chaweng, with palms leaning over the sand and boulders towards the southern end.' },
        ],
      },
      {
        title: 'Rocks and coves',
        paragraphs: [],
        items: [
          { title: 'Hin Ta Hin Yai', body: 'The “Grandfather and Grandmother” granite rocks at the south end of Lamai, famous for their suggestive shapes. Waves and textured stone make strong pictures; watch your step when the surface is wet.' },
          { title: 'Silver Beach (Crystal Bay)', body: 'A compact cove between Chaweng and Lamai, framed by smooth boulders, with clear water on calm days.' },
        ],
      },
      {
        title: 'Streets and temples in the north',
        paragraphs: [
          'Temples are places of worship. Cover shoulders and knees, take shoes off where asked, speak quietly and do not climb on statues or pose with your back turned in a disrespectful way.',
        ],
        items: [
          { title: 'Fisherman’s Village, Bophut', body: 'Wooden shophouses, painted shutters and a beach behind them. The Friday walking street is lively and crowded; other days are easier for photos.' },
          { title: 'Big Buddha', body: 'The golden seated Buddha on the north-east coast, reached by a flight of stairs lined with naga serpents.' },
          { title: 'Wat Plai Laem', body: 'A short hop from the Big Buddha: colourful pavilions and a many-armed Guanyin statue beside the water.' },
        ],
      },
      {
        title: 'Sunset on the west coast',
        paragraphs: [],
        items: [
          { title: 'Lipa Noi', body: 'Gentle, shallow water and soft sand. Good for reflections and for children who want to paddle.' },
          { title: 'Taling Ngam', body: 'A quiet shore with leaning palms and views across to small islands as the sky turns orange.' },
        ],
      },
      {
        title: 'Light and weather',
        paragraphs: [
          'Morning and late afternoon light is flattering, while the noon sun leaves hard shadows. Check the tide, which changes how much sand you have, and the forecast during the rainier months towards the end of the year.',
          'Getting around takes longer than the map suggests, especially near Chaweng at busy times. Keep a session to one area, and leave the opposite coast for another day.',
        ],
      },
    ],
    booking: {
      title: 'Bring a photographer to your spot',
      steps: [
        { title: 'Name the place', body: 'Enter the spot as your meeting point, with a landmark. Start times run from 4 hours to 7 days ahead, or you can ask for now.' },
        { title: 'Reserve without paying', body: 'Your card is held while we offer the session to approved photographers.' },
        { title: 'Meet on location', body: 'Give your photographer the 4-digit PIN when they get there, and your card is charged.' },
      ],
      after: 'If we find no photographer for your spot and time, there is no charge.',
    },
    prices: {
      title: 'Session prices',
      intro: 'The price does not change with the spot you pick on the island.',
      after: 'Phone sessions are shot on a phone; camera sessions on a camera. Drone photography is coming soon.',
    },
    faqs: [
      { question: 'Which spot is best for sunrise?', answer: 'Chaweng or Lamai. Both face east.' },
      { question: 'Which spot is best for sunset?', answer: 'Lipa Noi or Taling Ngam, on the west coast.' },
      { question: 'Can I take photos at the temples?', answer: 'Visitors commonly photograph the grounds. Follow posted signs, dress modestly and ask before photographing monks or worshippers.' },
      { question: 'Can we visit two spots in one session?', answer: 'Yes, when they are close, such as the Big Buddha and Wat Plai Laem, or Hin Ta Hin Yai and Lamai Beach. Allow extra time for the drive.' },
      { question: photoQuestion, answer: photoAnswer },
    ],
    moreTitle: 'Planning a session',
    closing: { title: 'Found your spot?', body: 'Add it as the meeting point and choose the hour with the light you want.' },
  },
]
