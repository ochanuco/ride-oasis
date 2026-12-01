#!/usr/bin/env bash
# 使い方: scripts/deploy-worker.sh <collector|distributor> production
# CLOUDFLARE_API_TOKEN と Worker の secret は呼び出し側（deploy workflow の op run）が環境変数で渡す。
# secret は毎回すべて反映する。argv に載せないよう --secrets-file で渡す。
set -euo pipefail

worker="${1:-}"
if [ "${2:-}" != "production" ]; then
  echo "usage: scripts/deploy-worker.sh <collector|distributor> production" >&2
  exit 2
fi

# env.ts と wrangler.jsonc の secrets コメントに合わせる
secrets=(
  GCP_SERVICE_ACCOUNT_KEY
  GATUS_URL
  GATUS_TOKEN
  CF_ACCESS_CLIENT_ID
  CF_ACCESS_CLIENT_SECRET
)

case "$worker" in
  collector) env_file=collector.env.op ;;
  distributor) env_file=distributor.env.op ;;
  *)
    echo "usage: scripts/deploy-worker.sh <collector|distributor> production" >&2
    exit 2
    ;;
esac

missing=()
for name in CLOUDFLARE_API_TOKEN "${secrets[@]}"; do
  if [ -z "${!name:-}" ]; then
    missing+=("$name")
  fi
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "error: 未設定: ${missing[*]}（.github/deploy/$env_file の参照先を確かめる）" >&2
  exit 1
fi

cd "$(dirname "$0")/../workers/$worker"

secrets_dir=$(mktemp -d)
trap 'rm -rf "$secrets_dir"' EXIT
secrets_file="$secrets_dir/secrets.json"
(umask 077 && : > "$secrets_file")
# 鍵の JSON は改行を含むので、dotenv ではなく JSON で渡す
jq -n '$ENV | with_entries(select(.key | IN($ARGS.positional[])))' --args "${secrets[@]}" > "$secrets_file"

if [ "$worker" = "distributor" ]; then
  # 適用済みの migration は飛ばされるので、毎回流して構わない
  pnpm exec wrangler d1 migrations apply ride-oasis-supply-points --remote
fi
pnpm exec wrangler deploy --secrets-file "$secrets_file"
