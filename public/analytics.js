// Google Analytics with Consent Mode. The build adds this to public pages only, and only when VITE_GA_ID is set.
// The only event parameter is page_name, a fixed landing page name, so no name, phone, email or token can go with it.
(function () {
  var script = document.currentScript
  var id = script && script.getAttribute('data-ga')
  if (!id || /^\/(admin|pay|payout-details)(\/|$)/.test(location.pathname)) return

  var key = 'tripframe-analytics-consent'
  var copy = {
    en: ['We use Google Analytics cookies to improve this site, only if you accept.', 'Accept', 'Decline', 'Privacy policy'],
    he: ['אנחנו משתמשים בעוגיות של Google Analytics לשיפור האתר, רק אם תאשרו.', 'אישור', 'דחייה', 'מדיניות פרטיות'],
    fr: ['Nous utilisons les cookies Google Analytics pour améliorer ce site, seulement si vous acceptez.', 'Accepter', 'Refuser', 'Confidentialité'],
    ru: ['Мы используем cookie Google Analytics, чтобы улучшать сайт, только с вашего согласия.', 'Принять', 'Отклонить', 'Конфиденциальность'],
    th: ['เราใช้คุกกี้ Google Analytics เพื่อปรับปรุงเว็บไซต์ เฉพาะเมื่อคุณยอมรับ', 'ยอมรับ', 'ปฏิเสธ', 'ความเป็นส่วนตัว'],
  }

  window.dataLayer = window.dataLayer || []
  function gtag() { window.dataLayer.push(arguments) }
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' })

  var choice = null
  try { choice = localStorage.getItem(key) } catch {}
  if (choice === 'granted') gtag('consent', 'update', { analytics_storage: 'granted' })

  // Only the ad tags stay in the address that is reported; anything else in a query string could be personal.
  function clean(address) {
    try {
      var url = new URL(address)
      var keep = new URLSearchParams()
      url.searchParams.forEach(function (value, name) {
        if (/^(utm_[a-z]+|gclid|gbraid|wbraid)$/.test(name)) keep.append(name, value)
      })
      var query = keep.toString()
      return url.origin + url.pathname + (query ? '?' + query : '')
    } catch {
      return ''
    }
  }

  gtag('js', new Date())
  gtag('config', id, { page_location: clean(location.href), page_referrer: clean(document.referrer) })
  var tag = document.createElement('script')
  tag.async = true
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id)
  document.head.appendChild(tag)

  window.tripframeTrack = function (name, params) { gtag('event', name, params) }
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[data-book]')
    if (!link) return
    var page = link.getAttribute('data-book')
    window.tripframeTrack('click_book', page ? { page_name: page } : undefined)
  }, true)

  if (choice) return
  var lang = document.documentElement.lang
  var text = copy[lang] || copy.en
  var banner = document.createElement('div')
  banner.setAttribute('role', 'region')
  banner.setAttribute('aria-label', text[3])
  banner.dir = lang === 'he' ? 'rtl' : 'ltr'
  // /line keeps its main button fixed at the bottom, so the banner goes on top there.
  var edge = script.getAttribute('data-banner') === 'top' ? 'top' : 'bottom'
  banner.style.cssText = 'position:fixed;z-index:1000;' + edge + ':12px;left:12px;max-width:26rem;margin-right:12px;box-sizing:border-box;padding:14px 16px;border:1px solid #ddd4c6;border-radius:1.2rem;background:#fffcf8;color:#1a1814;box-shadow:0 18px 40px -20px rgba(26,24,20,.5);font:400 14px/1.5 Outfit,"Segoe UI",sans-serif;text-align:start'

  var message = document.createElement('p')
  message.style.margin = '0 0 10px'
  message.textContent = text[0] + ' '
  var link = document.createElement('a')
  link.href = '/privacy/'
  link.textContent = text[3]
  link.style.color = '#14564f'
  message.appendChild(link)
  banner.appendChild(message)

  ;[['granted', text[1], 'background:#1a1814;color:#fffcf8'], ['denied', text[2], 'background:transparent;color:#1a1814']].forEach(function (option) {
    var button = document.createElement('button')
    button.type = 'button'
    button.textContent = option[1]
    button.style.cssText = 'min-height:40px;margin-inline-end:8px;padding:0 18px;border:1px solid #1a1814;border-radius:999px;font:inherit;font-weight:500;cursor:pointer;' + option[2]
    button.addEventListener('click', function () {
      try { localStorage.setItem(key, option[0]) } catch {}
      gtag('consent', 'update', { analytics_storage: option[0] })
      banner.remove()
    })
    banner.appendChild(button)
  })
  document.body.appendChild(banner)
})()
