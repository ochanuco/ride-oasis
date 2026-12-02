const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const {
  buildBqSelectSql,
  buildSupplyPointsQuery,
  createSchemaSql,
  createUpsertStatement,
  MAX_LIMIT,
  normalizePointRow,
  parseBBox,
  parseExportArgs,
  parseNonNegativeInt,
  parseServerArgs,
  parseSupplyPointFilters,
  toFeatureCollection,
  validateProjectId,
  ValidationError
} = require('../lib/map_data');

test('Map Data: export 用CLI引数を正常に解釈できる', () => {
  const args = parseExportArgs([
    'node',
    'scripts/export_map_db.js',
    '--project',
    'rideoasis-dev',
    '--output',
    '.local/map.db'
  ]);

  assert.equal(args.project, 'rideoasis-dev');
  assert.equal(args.output, '.local/map.db');
});

test('Map Data: export 用CLIで --project が欠落している場合は例外を投げる', () => {
  assert.throws(() => parseExportArgs(['node', 'x']), /--project is required/);
});

test('Map Data: server 用CLI引数を正常に解釈できる', () => {
  const args = parseServerArgs(['node', 'scripts/map_dev_server.js', '--db', '.local/map.db', '--port', '9090']);
  assert.equal(args.db, '.local/map.db');
  assert.equal(args.port, 9090);
});

test('Map Data: bbox を正常に解釈できる', () => {
  assert.deepEqual(parseBBox('139.0,35.0,140.0,36.0'), {
    minLng: 139.0,
    minLat: 35.0,
    maxLng: 140.0,
    maxLat: 36.0
  });
});

test('Map Data: 不正な bbox は例外を投げる', () => {
  assert.throws(() => parseBBox('139,35,140'), /bbox must be/);
});

test('Map Data: supply point filters を既定値付きで解釈できる', () => {
  const params = new URLSearchParams('bbox=139,35,140,36&chains=lawson,familymart');
  const filters = parseSupplyPointFilters(params);
  assert.equal(filters.chains.length, 2);
  assert.equal(filters.limit, 5000);
  assert.equal(filters.offset, 0);
});

test('Map Data: chains はハイフン入りの chain ID を受け付ける', () => {
  const filters = parseSupplyPointFilters(new URLSearchParams('chains=seven-eleven,michi-no-eki,lawson'));
  assert.deepEqual(filters.chains, ['seven-eleven', 'michi-no-eki', 'lawson']);
});

test('Map Data: chains の不正な値は例外を投げる', () => {
  for (const bad of ['7eleven;drop', 'Seven-Eleven', '-lawson', 'lawson-', 'daily_yamazaki', 'a--b']) {
    assert.throws(() => parseSupplyPointFilters(new URLSearchParams(`chains=${bad}`)), ValidationError, bad);
  }
});

test('Map Data: min_point_level は受け取っても絞り込みに使わない', () => {
  const filters = parseSupplyPointFilters(new URLSearchParams('min_point_level=3'));
  assert.equal(Object.prototype.hasOwnProperty.call(filters, 'minPointLevel'), false);
});

test('Map Data: chains が空文字なら明示的な0件指定として扱う', () => {
  const filters = parseSupplyPointFilters(new URLSearchParams('chains='));
  assert.deepEqual(filters.chains, []);
  const { sql } = buildSupplyPointsQuery({
    bbox: null,
    chains: filters.chains,
    limit: 100,
    offset: 0
  });
  assert.match(sql, /0 = 1/);
});

test('Map Data: limit の上限を超えると例外を投げる', () => {
  assert.throws(
    () => parseSupplyPointFilters(new URLSearchParams(`limit=${MAX_LIMIT + 1}`)),
    /limit must be <=/
  );
});

test('Map Data: offset は非負整数のみ許可する', () => {
  assert.equal(parseNonNegativeInt('0', 'offset', 99), 0);
  assert.throws(() => parseNonNegativeInt('-1', 'offset', 0), /non-negative/);
});

test('Map Data: BigQuery SELECT SQL に null 除外が含まれる', () => {
  const sql = buildBqSelectSql('rideoasis-dev', 'rideoasis_mart', 'rideoasis_supply_points');
  assert.match(sql, /WHERE lat IS NOT NULL AND lng IS NOT NULL/);
  assert.match(sql, /FROM `rideoasis-dev\.rideoasis_mart\.rideoasis_supply_points`/);
});

test('Map Data: 不正な project id は例外を投げる', () => {
  assert.throws(() => validateProjectId('bad.project'), ValidationError);
});

test('Map Data: export 用 bq query は 100 件上限を外す', () => {
  const { DEFAULT_BQ_TIMEOUT_MS, buildBqArgs } = require('../scripts/export_map_db');
  const args = buildBqArgs({
    project: 'rideoasis-dev',
    dataset: 'rideoasis_mart',
    table: 'rideoasis_supply_points',
    location: null
  });
  assert.ok(args.includes('--max_rows=1000000000'));
  assert.equal(DEFAULT_BQ_TIMEOUT_MS, 10 * 60 * 1000);
});

test('Map Data: null 座標の行は normalize 時に除外される', () => {
  assert.equal(normalizePointRow({ supply_point_id: 'x', chain: 'lawson', store_id: '1', lat: null, lng: 139 }), null);
});

test('Map Data: SQLite upsert で同一 supply_point_id を更新できる', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(createSchemaSql());
  const statement = createUpsertStatement(database);

  statement.run(
    normalizePointRow({
      supply_point_id: 'lawson:1',
      chain: 'lawson',
      store_id: '1',
      name: '旧店舗',
      lat: 35.0,
      lng: 139.0,
      address: '東京都',
      detail_url: 'https://example.com/old',
      status: 'open'
    })
  );
  statement.run(
    normalizePointRow({
      supply_point_id: 'lawson:1',
      chain: 'lawson',
      store_id: '1',
      name: '新店舗',
      lat: 35.1,
      lng: 139.1,
      address: '東京都千代田区',
      detail_url: 'https://example.com/new',
      status: 'closed'
    })
  );

  const row = database.prepare('SELECT name, lat, lng, detail_url, status FROM supply_points WHERE supply_point_id = ?').get('lawson:1');
  assert.equal(row.name, '新店舗');
  assert.equal(row.lat, 35.1);
  assert.equal(row.lng, 139.1);
  assert.equal(row.detail_url, 'https://example.com/new');
  assert.equal(row.status, 'closed');
  database.close();
});

test('Map Data: API query が bbox と chain を反映し、営業中の店舗だけに絞る', () => {
  const { sql, params } = buildSupplyPointsQuery({
    bbox: { minLng: 139, minLat: 35, maxLng: 140, maxLat: 36 },
    chains: ['lawson', 'familymart'],
    limit: 123,
    offset: 456
  });

  assert.match(sql, /lng BETWEEN :minLng AND :maxLng/);
  assert.match(sql, /chain IN \(:chain0, :chain1\)/);
  assert.match(sql, /status = 'open'/);
  assert.equal(sql.includes('geocode_point_level'), false);
  assert.equal(params.limit, 123);
  assert.equal(params.offset, 456);
  assert.equal(params.chain0, 'lawson');
});

test('Map Data: GeoJSON FeatureCollection を生成できる', () => {
  const collection = toFeatureCollection([
    {
      supply_point_id: 'familymart:1',
      chain: 'familymart',
      store_id: '1',
      name: 'FM',
      lat: 35.1,
      lng: 139.2,
      address: '東京都',
      detail_url: null,
      status: 'open'
    }
  ]);

  assert.equal(collection.type, 'FeatureCollection');
  assert.equal(collection.features[0].geometry.type, 'Point');
  assert.deepEqual(collection.features[0].geometry.coordinates, [139.2, 35.1]);
});

test('Map Data: frontend 未使用の列は properties から落とす (payload 軽量化)', () => {
  const collection = toFeatureCollection([
    {
      supply_point_id: 'lawson:1',
      chain: 'lawson',
      store_id: '1',
      name: 'L',
      lat: 35.0,
      lng: 139.0,
      address: '東京都',
      detail_url: 'https://example.com',
      status: 'open'
    }
  ]);
  const props = collection.features[0].properties;
  // 使われる列のみ残る
  assert.equal(props.supply_point_id, 'lawson:1');
  assert.equal(props.chain, 'lawson');
  assert.equal(props.name, 'L');
  assert.equal(props.address, '東京都');
  // 落とされる列
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'detail_url'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'store_id'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'status'), false);
});

test('Map Data: SELECT に不要列が含まれない', () => {
  const { sql } = buildSupplyPointsQuery({
    bbox: { minLng: 139, minLat: 35, maxLng: 140, maxLat: 36 },
    chains: null,
    limit: 100,
    offset: 0
  });
  // 落とした列が SELECT に出ない
  assert.equal(/SELECT[^F]*detail_url/.test(sql), false);
  assert.equal(/SELECT[^F]*store_id/.test(sql), false);
});

test('Map Data: ORDER BY は単一 PRIMARY KEY のみ (LIMIT/OFFSET ページング安定)', () => {
  const { sql } = buildSupplyPointsQuery({
    bbox: { minLng: 139, minLat: 35, maxLng: 140, maxLat: 36 },
    chains: null,
    limit: 100,
    offset: 0
  });
  // 単一キー (supply_point_id) のみで LIMIT に直結。複合キー混入を禁止
  assert.match(sql, /ORDER BY\s+supply_point_id\s+LIMIT/);
  assert.equal(/ORDER BY\s+supply_point_id\s*,/.test(sql), false);
  assert.equal(/ORDER BY\s+chain/.test(sql), false);
});
