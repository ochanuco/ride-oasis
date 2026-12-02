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
  // Lawson と 7-Eleven は店名の末尾に「店」がなく、Google の店名（「ローソン 枚方南船橋二丁目店」）と
  // 合わずに近くの別の店も候補に出るので、「店」も足す。
  const BRANDS = {
    'seven-eleven': { query: 'セブンイレブン', match: /セブン/, storeSuffix: true },
    lawson: { query: 'ローソン', match: /ローソン/, storeSuffix: true },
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
    let name = String(props.name || '').trim();
    if (name && brand && brand.storeSuffix && !name.endsWith('店')) name += '店';
    const parts = [];
    if (brand && !brand.match.test(name)) parts.push(brand.query);
    if (name) parts.push(name);
    if (props.address) {
      parts.push(String(props.address).trim());
    } else if (Array.isArray(lonLat) && lonLat.length === 2) {
      parts.push(`${lonLat[1]},${lonLat[0]}`);
    }
    // 取得元の住所は全角の数字とハイフンが混ざるので、半角にそろえる
    const query = parts.join(' ').normalize('NFKC');
    const params = new URLSearchParams({ api: '1', query });
    return `https://www.google.com/maps/search/?${params.toString()}`;
  }

  return { googleMapsUrl };
});
