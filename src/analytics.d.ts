/** Set by public/analytics.js, which is only on a page when VITE_GA_ID was set at build time. */
interface Window {
  tripframeTrack?: (name: 'click_book' | 'photographer_signup', params?: { page_name: string }) => void
}
