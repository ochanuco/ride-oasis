#!/usr/bin/env bash
# 使い方: scripts/run-manual.sh <collect-plan|collect-close|distribute>
# cron を待たずに、scheduled ハンドラを手で 1 回起動する（失敗した回の流し直しなど）。
# 1Password と Cloudflare にログイン済みであること（op signin / wrangler login）。
# 本番の KV / D1 / Queue に remote binding で接続するので、実行は本番データに作用する。
set -euo pipefail

usage() {
  echo "usage: scripts/run-manual.sh <collect-plan|collect-close|distribute>" >&2
  exit 2
}

case "${1:-}" in
  collect-plan) worker=collector; env_file=collector.env.op; cron="0 16 * * TUE" ;;
  collect-close) worker=collector; env_file=collector.env.op; cron="0 * * * *" ;;
  distribute) worker=distributor; env_file=distributor.env.op; cron="0 * * * *" ;;
  *) usage ;;
esac

root="$(cd "$(dirname "$0")/.." && pwd)"
for cmd in op curl jq python3; do
  command -v "$cmd" >/dev/null || { echo "error: $cmd が見つからない" >&2; exit 1; }
done
# デスクトップアプリ連携では、認証の済んでいない op whoami が失敗するので、認証を求めるコマンドで確かめる
if ! op vault list >/dev/null 2>&1; then
  echo "error: 1Password を使えない（デスクトップアプリの承認か op signin）" >&2
  exit 1
fi

worker_dir="$root/workers/$worker"
dev_vars="$worker_dir/.dev.vars"
log="$(mktemp)"
wrangler_pid=""

cleanup() {
  if [ -n "$wrangler_pid" ] && kill -0 "$wrangler_pid" 2>/dev/null; then
    kill "$wrangler_pid" 2>/dev/null || true
    wait "$wrangler_pid" 2>/dev/null || true
  fi
  rm -f "$dev_vars" "$dev_vars.bak" "$log"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ -e "$dev_vars" ]; then
  echo "error: $dev_vars が既にある。手元の設定なら退避してから実行する" >&2
  trap - EXIT
  rm -f "$log"
  exit 1
fi

# CLOUDFLARE_API_TOKEN は remote binding の認証に使うので wrangler のプロセスへ環境変数で渡し、
# worker の secret は .dev.vars に書く。値は dotenv の単一引用符（展開なし）で書く。
# 鍵の JSON は改行を含むので、1 行に詰めてから書く。
umask 077
# shellcheck disable=SC2016  # jq の $ENV はシェルで展開しない
op run --no-masking --env-file="$root/.github/deploy/$env_file" -- \
  jq -rn '$ENV | to_entries[]
    | select(.key | IN("CLOUDFLARE_API_TOKEN","GCP_SERVICE_ACCOUNT_KEY","GATUS_URL","GATUS_TOKEN","CF_ACCESS_CLIENT_ID","CF_ACCESS_CLIENT_SECRET"))
    | (if .key == "GCP_SERVICE_ACCOUNT_KEY" then (.value | fromjson | tojson) else .value end) as $v
    | ([39] | implode) as $q
    | if ($v | contains($q)) then error("\(.key) に単一引用符が含まれる") else "\(.key)=\($q)\($v)\($q)" end' \
  > "$dev_vars" || { echo "error: secret を解決できなかった（.github/deploy/$env_file の参照先を確かめる）" >&2; exit 1; }
chmod 600 "$dev_vars"
cf_token="$(sed -n "s/^CLOUDFLARE_API_TOKEN='\(.*\)'\$/\1/p" "$dev_vars")"
if [ -z "$cf_token" ]; then
  echo "error: CLOUDFLARE_API_TOKEN を解決できなかった" >&2
  exit 1
fi
sed -i.bak "/^CLOUDFLARE_API_TOKEN=/d" "$dev_vars" && rm -f "$dev_vars.bak"

port="$(python3 - <<'PY'
import socket
s = socket.socket()
s.bind(("127.0.0.1", 0))
print(s.getsockname()[1])
PY
)"

echo "wrangler dev を起動する（${worker}、port ${port}、remote binding）"
(cd "$worker_dir" && CLOUDFLARE_API_TOKEN="$cf_token" ./node_modules/.bin/wrangler dev \
  --test-scheduled --port "$port" --ip 127.0.0.1) >"$log" 2>&1 &
wrangler_pid=$!
unset cf_token

ready=""
for _ in $(seq 1 90); do
  if ! kill -0 "$wrangler_pid" 2>/dev/null; then
    echo "error: wrangler dev が終了した。ログ:" >&2
    tail -n 30 "$log" >&2
    exit 1
  fi
  if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
    ready=1
    break
  fi
  sleep 1
done
if [ -z "$ready" ]; then
  echo "error: 90 秒待っても wrangler dev が応答しない。ログ:" >&2
  tail -n 30 "$log" >&2
  exit 1
fi

echo "scheduled を起動する（cron: ${cron}）"
encoded="$(jq -rn --arg c "$cron" '$c | @uri')"
status=0
body="$(curl -sS --max-time 900 -w '\n%{http_code}' \
  "http://127.0.0.1:$port/cdn-cgi/local/scheduled?cron=$encoded&format=json")" || status=$?
if [ "$status" -ne 0 ]; then
  echo "error: scheduled の呼び出しに失敗した（curl exit ${status}）。wrangler のログ:" >&2
  tail -n 30 "$log" >&2
  exit 1
fi
http_code="${body##*$'\n'}"
body="${body%$'\n'*}"
printf '%s\n' "$body" | jq . 2>/dev/null || printf '%s\n' "$body"
if [ "$http_code" != "200" ]; then
  echo "error: HTTP ${http_code}。wrangler のログ:" >&2
  tail -n 30 "$log" >&2
  exit 1
fi
