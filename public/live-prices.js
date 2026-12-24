// The prices in the page are the build-time values. Replace them with the live ones, and keep them if the request fails.
fetch('/api/pricing?country=Thailand', { headers: { Accept: 'application/json' } })
  .then(function (response) { return response.ok ? response.json() : Promise.reject(new Error('pricing')) })
  .then(function (pricing) {
    var symbol = pricing.currency === 'THB' ? '\u0e3f' : pricing.currency + ' '
    var money = function (amount) { return symbol + amount.toLocaleString('en-US') }
    pricing.tiers.forEach(function (tier) {
      // Drone is not on sale yet.
      if (tier.id === 'drone' || !(tier.firstHourPrice > 0) || !(tier.extraHourPrice > 0)) return
      var item = document.querySelector('#prices li[data-service="' + tier.id + '"]')
      if (item) {
        item.replaceChildren()
        var name = document.createElement('strong')
        name.textContent = tier.name
        item.append(name, ' \u2014 from ' + money(tier.firstHourPrice) + ' first hour, +' + money(tier.extraHourPrice) + ' per extra hour')
      }
      document.querySelectorAll('[data-total="' + tier.id + '"]').forEach(function (cell) {
        cell.textContent = money(tier.firstHourPrice + tier.extraHourPrice * (Number(cell.getAttribute('data-hours')) - 1))
      })
    })
  })
  .catch(function () {})
