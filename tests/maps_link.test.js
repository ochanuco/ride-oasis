const test = require('node:test');
const assert = require('node:assert/strict');

const { googleMapsUrl } = require('../frontend/maps_link');

function queryOf(url) {
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://www.google.com/maps/search/');
  assert.equal(parsed.searchParams.get('api'), '1');
  return parsed.searchParams.get('query');
}

test('MapsLink: 支店名だけの店名にはチェーン名を足し、住所を続ける', () => {
  const url = googleMapsUrl({ chain: 'seven-eleven', name: '豊洲', address: '江東区豊洲４－６－１' }, [139.79, 35.65]);
  assert.equal(queryOf(url), 'セブンイレブン 豊洲店 江東区豊洲4-6-1');
});

test('MapsLink: Lawson は店名に「店」を足し、全角の数字を半角にする', () => {
  const url = googleMapsUrl({ chain: 'lawson', name: '枚方南船橋二丁目', address: '大阪府枚方市南船橋２-１２-２０' }, null);
  assert.equal(queryOf(url), 'ローソン 枚方南船橋二丁目店 大阪府枚方市南船橋2-12-20');
  const already = googleMapsUrl({ chain: 'lawson', name: '駅前店', address: null }, null);
  assert.equal(queryOf(already), 'ローソン 駅前店');
});

test('MapsLink: 店名にチェーン名が入っていれば足さない', () => {
  const url = googleMapsUrl({ chain: 'ministop', name: 'ミニストップ 上池袋店', address: '東京都豊島区' }, null);
  assert.equal(queryOf(url), 'ミニストップ 上池袋店 東京都豊島区');
  const daily = googleMapsUrl({ chain: 'daily-yamazaki', name: 'デイリ－ヤマザキ蕨北店', address: null }, [139.68, 35.83]);
  assert.equal(queryOf(daily), 'デイリ-ヤマザキ蕨北店 35.83,139.68');
});

test('MapsLink: 住所がなければ座標（緯度,経度）で引く', () => {
  const url = googleMapsUrl({ chain: 'michi-no-eki', name: '三笠', address: null }, [141.87, 43.24]);
  assert.equal(queryOf(url), '道の駅 三笠 43.24,141.87');
});

test('MapsLink: 知らないチェーンは店名と住所だけで引く', () => {
  const url = googleMapsUrl({ chain: 'unknown', name: 'X 店', address: '大阪府' }, null);
  assert.equal(queryOf(url), 'X 店 大阪府');
});
