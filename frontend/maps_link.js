(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }
  root.MapsLink = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 取得元の店名はチェーンによって支店名だけ（7-Eleven の「豊洲」など）なので、
  // 検索語にチェーン名を足す。店名に既に入っているときは足さない。
  const BRANDS = {
    'seven-eleven': { query: 'セブンイレブン', match: /セブン/ },
    lawson: { query: 'ローソン', match: /ローソン/ },
    familymart: { query: 'ファミリーマート', match: /ファミリーマート|ファミマ/ },
    'daily-yamazaki': { query: 'デイリーヤマザキ', match: /ヤマザキ/ },
    ministop: { query: 'ミニストップ', match: /ミニストップ/ },
    sukiya: { query: 'すき家', match: /すき家/ },
    nakau: { query: 'なか卯', match: /なか卯/ },
    'michi-no-eki': { query: '道の駅', match: /道の駅/ }
  };

  /**
   * Builds a Google Maps search URL for a supply point. The query is the brand,
   * the store name and the address so that Maps resolves to the business listing
   * (where a closure is shown), falling back to the coordinates without an address.
   */
  function googleMapsUrl(props, lonLat) {
    const brand = BRANDS[props.chain];
    const name = String(props.name || '').trim();
    const parts = [];
    if (brand && !brand.match.test(name)) parts.push(brand.query);
    if (name) parts.push(name);
    if (props.address) {
      parts.push(String(props.address).trim());
    } else if (Array.isArray(lonLat) && lonLat.length === 2) {
      parts.push(`${lonLat[1]},${lonLat[0]}`);
    }
    const params = new URLSearchParams({ api: '1', query: parts.join(' ') });
    return `https://www.google.com/maps/search/?${params.toString()}`;
  }

  return { googleMapsUrl };
});
