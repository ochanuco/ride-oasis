# Cloudflare Workers デプロイ

`frontend/` の静的アセット + `/api/supply-points` API を 1 つの Cloudflare Worker (`worker.mjs`) でホストし、補給地点 DB は Cloudflare D1 に置く構成。

## 構成

| 役割 | サービス | バインディング |
|---|---|---|
| 静的アセット (HTML/CSS/JS) | Cloudflare Workers + Static Assets | `ASSETS` (`frontend/` ディレクトリ) |
| API: `/api/supply-points` | Worker (`worker.mjs`) | — |
| 補給地点テーブル（読むだけ） | Cloudflare D1 (`ride-oasis-supply-points`) | `DB` |

`lib/map_data.js` の SQL ビルダ / GeoJSON 整形ロジックはローカル Node 開発サーバ (`scripts/map_dev_server.js`) と Worker で共有。Worker 側で `:named` プレースホルダを D1 の positional `?` に変換するアダプタが入っている。

## D1 のスキーマとデータ

D1 のスキーマ（`workers/distributor/migrations`）と中身は、配布 Worker（`workers/distributor`）が持つ。配布 Worker は、Dataform が作った `supply_points_mart.supply_points` を毎時の cron で D1 に写す。この Worker は D1 を読むだけで、API は `status = 'open'` の店舗だけを返す。

## 通常のデプロイ

production へのデプロイは、main へのマージで、GitHub Actions の `deploy` workflow が本番に出す。承認が要るのは、前回の記録がない・ロールバック・手作業の要る変更（D1 migration など）を含むときだけで、Environment `production-approval` で止まる。何が出るかと承認の要否は、run の `plan` ジョブの Job Summary に出る。手動実行（入力 `ref` は main か main 上のコミット SHA）はロールバック用。`scripts/deploy.sh production`（`pnpm exec wrangler deploy`）が走る。D1 の migration は配布 Worker のデプロイで流れる。

カスタムドメインは `wrangler.toml` の `routes` か Cloudflare Dashboard 側で設定。

## Workers Builds (バージョンのアップロードと Preview)

Workers Builds は production への反映には使わない。設定値 (Cloudflare Dashboard):

- **Workers & Pages → ride-oasis → Settings → Builds**
- **Repository**: `ochanuco/ride-oasis`
- **Production branch**: `main`
- **Build command** (任意、テスト実行する場合): `pnpm install --frozen-lockfile && pnpm test`
- **Deploy command (production branch)**: `pnpm exec wrangler versions upload`
- **Deploy command (non-production branches)**: `pnpm exec wrangler versions upload`

どのブランチの push も `wrangler versions upload` でバージョンが追加されるだけで本番には影響せず、`https://<version-id>-ride-oasis.teacatus.workers.dev` のプレビュー URL が払い出される。本番への反映は `deploy` workflow か、Dashboard / `pnpm exec wrangler versions deploy` でのバージョン昇格で行う。

### 非本番ブランチで気をつけるポイント
- `wrangler versions upload` は Worker 本体のコード/asset のみ更新する。`wrangler.toml` の binding 構造変更 (D1 追加など) は `deploy` workflow 経由でしか反映されない。
- preview と本番は同じ D1 を読む。D1 の中身は配布 Worker が入れ替えるので、preview から見えるデータも本番と同じになる。
- `cf:preview` をローカルで叩く場合と Workers Builds で走らせる場合で Worker Version ID が異なる。Dashboard 側の自動付与の Version ID をブックマークするのが楽。
- ブランチを削除しても作成済みの Version は履歴に残る (CF 側で世代管理)。

### Workers Builds の権限
- Workers Builds は OAuth で GitHub に接続する。明示的なシークレット (CLOUDFLARE_API_TOKEN 等) は不要。
- D1 binding は Worker の binding として deploy 時に決まるため、Workers Builds 側では追加設定なしで wrangler.toml の D1 binding がそのまま効く。
- `nodejs_compat` flag も wrangler.toml に書いてあれば自動で適用される。

## ローカル開発

ローカルでは 2 系統が併存:

- **Node 直 (推奨)**: `pnpm run export:map-db --project ochanuco` で mart をローカル SQLite に書き出し、`pnpm run map:serve --db ./.local/rideoasis-map.db --port 8787` で読む。wrangler 不要、`lib/map_data.js` を共有しているので挙動は Worker と同等。
- **Wrangler dev**: `pnpm run cf:dev` — D1 のローカル sqlite (.wrangler/state/) を使ったプレビュー。スキーマは、リポジトリの直下で `workers/distributor/migrations/*.sql` を `pnpm exec wrangler d1 execute ride-oasis-supply-points --local --file=<sql>` で番号順に流して作る。

## 制限

- D1 free tier: 5M reads/day, 100k writes/day, 5GB storage (2026-04 時点)
- Worker の Static Assets: 20k ファイル / 25MB per file
- 公開 Nominatim (geo-search) は Worker を経由せずブラウザから直接叩いている (CORS 通る) ので Cloudflare の制限影響なし
