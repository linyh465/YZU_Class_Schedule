#!/usr/bin/env bash
# 部署餘額查詢服務 yzu-seats 與每 5 分鐘的輪詢排程。可重複執行。
# 用法：bash cloud/deploy_seats.sh PROJECT_ID
# Telegram 通知（選用）：先自行建立 secret，再重新執行本腳本：
#   printf %s "<BotFather 給的 token>" | gcloud secrets create telegram-bot-token --data-file=-
#   openssl rand -hex 24 | tr -d '\n' | gcloud secrets create telegram-webhook-secret --data-file=-
#   TELEGRAM_BOT_USERNAME=你的bot名稱 bash cloud/deploy_seats.sh PROJECT_ID
set -euo pipefail

project="${1:?usage: bash cloud/deploy_seats.sh PROJECT_ID}"
region='asia-east1'
repo='yzu-class'
service='yzu-seats'
schedule='yzu-seats-tick'
purge_at="${SEAT_SESSION_PURGE_AT:-2027-03-02T12:00:00+08:00}"
image="${region}-docker.pkg.dev/${project}/${repo}/seats:$(date -u +%Y%m%d-%H%M%S)"
deploy_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$deploy_root"

[[ "$project" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]]
gcp() { gcloud --project="$project" --quiet "$@"; }
identity() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$project"; }
ensure_account() {
  if ! gcp iam service-accounts describe "$(identity "$1")" >/dev/null 2>&1; then
    gcp iam service-accounts create "$1" --display-name="$2"
  fi
}
has_secret() { gcp secrets describe "$1" >/dev/null 2>&1; }

gcp services enable run.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com \
  secretmanager.googleapis.com firestore.googleapis.com artifactregistry.googleapis.com

# 系統紀錄 seatAudit 14 天後由 Firestore TTL 自動刪除（已設定過時忽略錯誤）。
gcp firestore fields ttls update expireAt --collection-group=seatAudit --enable-ttl --async >/dev/null 2>&1 || true

ensure_account yzu-seats-run 'YZU seat query service'
ensure_account yzu-seats-timer 'YZU seat query scheduler'
gcp projects add-iam-policy-binding "$project" --member="serviceAccount:$(identity yzu-seats-run)" \
  --role=roles/datastore.user --condition=None >/dev/null

# 加密學校 cookie 的金鑰：只建立一次，之後沿用。
if ! has_secret seat-cookie-key; then
  openssl rand -base64 32 | tr -d '\n' | gcp secrets create seat-cookie-key --replication-policy=automatic --data-file=-
fi
secrets="SEAT_COOKIE_KEY=seat-cookie-key:latest"
for pair in TELEGRAM_BOT_TOKEN=telegram-bot-token TELEGRAM_WEBHOOK_SECRET=telegram-webhook-secret; do
  name="${pair#*=}"
  if has_secret "$name"; then secrets+=",${pair%%=*}=${name}:latest"; fi
done
for name in seat-cookie-key telegram-bot-token telegram-webhook-secret; do
  if has_secret "$name"; then
    gcp secrets add-iam-policy-binding "$name" --member="serviceAccount:$(identity yzu-seats-run)" \
      --role=roles/secretmanager.secretAccessor >/dev/null
  fi
done

gcp builds submit --region="$region" --tag="$image" .

env_vars="SEAT_SESSION_PURGE_AT=${purge_at},SEAT_TICK_INVOKER=$(identity yzu-seats-timer),TELEGRAM_BOT_USERNAME=${TELEGRAM_BOT_USERNAME:-}"
# 第一次部署時還不知道網址；部署後再以實際網址設定 SEAT_TICK_AUDIENCE。
gcp run deploy "$service" --region="$region" --image="$image" --service-account="$(identity yzu-seats-run)" \
  --command=node --args=cloud/seatService.js \
  --set-env-vars="$env_vars" --set-secrets="$secrets" \
  --cpu=1 --memory=512Mi --concurrency=20 --min-instances=0 --max-instances=1 --timeout=120s \
  --no-invoker-iam-check
url="$(gcp run services describe "$service" --region="$region" --format='value(status.url)')"
gcp run services update "$service" --region="$region" --update-env-vars="SEAT_TICK_AUDIENCE=${url}" >/dev/null

scheduler_options=(--location="$region" --schedule='*/5 * * * *' --time-zone='Asia/Taipei'
  --uri="${url}/api/seats/tick" --http-method=POST --message-body='{}'
  --oidc-service-account-email="$(identity yzu-seats-timer)" --oidc-token-audience="$url"
  --attempt-deadline=110s --max-retry-attempts=0)
if gcp scheduler jobs describe "$schedule" --location="$region" >/dev/null 2>&1; then
  gcp scheduler jobs update http "$schedule" "${scheduler_options[@]}" --update-headers='Content-Type=application/json'
else
  gcp scheduler jobs create http "$schedule" "${scheduler_options[@]}" --headers='Content-Type=application/json'
fi

if has_secret telegram-bot-token && has_secret telegram-webhook-secret; then
  token="$(gcp secrets versions access latest --secret=telegram-bot-token)"
  hook_secret="$(gcp secrets versions access latest --secret=telegram-webhook-secret)"
  curl -sS --max-time 15 "https://api.telegram.org/bot${token}/setWebhook" \
    --data-urlencode "url=https://yzu-class.piyou.me/api/seats/telegram/webhook" \
    --data-urlencode "secret_token=${hook_secret}" --data-urlencode 'allowed_updates=["message"]' >/dev/null
  unset token hook_secret
  printf 'Telegram webhook set.\n'
fi
printf '\nyzu-seats deployed at %s\n' "$url"
