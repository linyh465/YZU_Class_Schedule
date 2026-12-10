#!/usr/bin/env bash
# 部署餘額查詢服務 yzu-seats 與每 5 分鐘的輪詢排程。可重複執行。
# 用法：bash cloud/deploy_seats.sh PROJECT_ID
# 網頁推播的 VAPID 金鑰第一次部署時自動產生並存進 Secret Manager，之後沿用。
# Telegram 通知（選用）：先自行建立 secret（token 不會留在 shell 歷史），再重新執行本腳本：
#   read -rs TOKEN && printf %s "$TOKEN" | gcloud secrets create telegram-bot-token --data-file=- ; unset TOKEN
#   openssl rand -hex 24 | tr -d '\n' | gcloud secrets create telegram-webhook-secret --data-file=-
#   bash cloud/deploy_seats.sh PROJECT_ID            （bot 名稱會自動向 Telegram 查詢）
# 管理員 Telegram chat ID 請在 /admin 頁面設定；TELEGRAM_ADMIN_CHAT_ID 只在頁面未設定時使用。
# Email 通知（選用，寄件人 yzu_class@piyou.me）：把 SMTP 連線網址存成 secret 後重新執行本腳本：
#   read -rs SMTP && printf %s "$SMTP" | gcloud secrets create smtp-url --data-file=- ; unset SMTP
#   （格式 smtps://帳號:密碼@smtp.example.com:465；寄件人可用 MAIL_FROM 環境變數覆寫）
#
# 資安設定（S1–S5）：
#   SUPER_ADMIN_EMAIL   最高管理員 email（只放在伺服器環境變數；第一次部署必填，之後沿用服務上的設定）。
#                       管理員身分另以 custom claim 判斷：node scripts/set_admin_claim.js --project PROJECT_ID EMAIL
#   ROTATE_SEAT_KEY=1   產生新的資料金鑰（以 Cloud KMS 包起來）並設為目前的金鑰；部署後到 /admin「帳密保存」按「重新加密」。
#   APPCHECK_MODE       off／monitor（只記錄）／enforce（拒絕沒有 App Check 的請求）。
#                       沒指定時沿用服務上的值；第一次部署（或舊服務沒有設定）預設 monitor。
#                       先以 VITE_APPCHECK_SITE_KEY 建置網站、確認紀錄中幾乎沒有缺 token 的請求，再改成 enforce。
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
  secretmanager.googleapis.com firestore.googleapis.com artifactregistry.googleapis.com \
  calendar-json.googleapis.com cloudkms.googleapis.com

# 讀目前服務上的環境變數（沒有服務或沒有這個變數時回傳空字串）。
# gcloud 的 --format 投影取不到 env 清單裡的單一值（舊寫法一直回傳空字串），改讀 JSON 再用 node 取出。
service_env() {
  gcp run services describe "$service" --region="$region" --format=json 2>/dev/null \
    | NAME="$1" node -e 'let s="";process.stdin.on("data",(d)=>{s+=d;}).on("end",()=>{try{const env=JSON.parse(s).spec.template.spec.containers[0].env||[];process.stdout.write(String((env.find((e)=>e.name===process.env.NAME)||{}).value||""));}catch{}});' \
    || true
}

# S5：最高管理員 email（伺服器端寄通知、比對機器人擁有者用）。沒指定時沿用目前服務上的值。
admin_email="${SUPER_ADMIN_EMAIL:-}"
if [[ -z "$admin_email" ]]; then
  admin_email="$(service_env SUPER_ADMIN_EMAIL)"
fi
admin_email="$(printf %s "$admin_email" | tr '[:upper:]' '[:lower:]')"
if ! [[ "$admin_email" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]]; then
  printf 'Set SUPER_ADMIN_EMAIL=... for the first deployment.\n' >&2
  exit 1
fi
# S3：沒指定時沿用目前服務上的值；第一次（或舊服務沒有這個變數）用 monitor（1.9.0：只記錄、不擋）。
appcheck_mode="${APPCHECK_MODE:-}"
if [[ -z "$appcheck_mode" ]]; then
  appcheck_mode="$(service_env APPCHECK_MODE)"
  appcheck_mode="${appcheck_mode:-monitor}"
fi
[[ "$appcheck_mode" =~ ^(off|monitor|enforce)$ ]]

# 系統紀錄 seatAudit 永久保存（R16）：關閉舊版設定的 14 天 TTL（未設定過時忽略錯誤）。
gcp firestore fields ttls update expireAt --collection-group=seatAudit --disable-ttl --async >/dev/null 2>&1 || true
# 短網址（R12）7 天後由 Firestore TTL 自動刪除。
gcp firestore fields ttls update expireAt --collection-group=shortLinks --enable-ttl --async >/dev/null 2>&1 || true
# 站內通知（inbox/{uid}/items）120 天後由 Firestore TTL 自動刪除。
gcp firestore fields ttls update expireAt --collection-group=items --enable-ttl --async >/dev/null 2>&1 || true
# 1.9.0 前端錯誤（clientErrors）30 天後由 Firestore TTL 自動刪除。
gcp firestore fields ttls update expireAt --collection-group=clientErrors --enable-ttl --async >/dev/null 2>&1 || true

ensure_account yzu-seats-run 'YZU seat query service'
ensure_account yzu-seats-timer 'YZU seat query scheduler'
gcp projects add-iam-policy-binding "$project" --member="serviceAccount:$(identity yzu-seats-run)" \
  --role=roles/datastore.user --condition=None >/dev/null
# S4：敏感操作要檢查登入是否已被撤銷／帳號停用（只讀取使用者狀態，不能修改）。
gcp projects add-iam-policy-binding "$project" --member="serviceAccount:$(identity yzu-seats-run)" \
  --role=roles/firebaseauth.viewer --condition=None >/dev/null

# S1：資料金鑰以 Cloud KMS 包起來（信封加密）。明文金鑰只經過管線送進 KMS，不寫入檔案或 shell 變數。
keyring='yzu-seats'
kms_key='seat-dek-wrap'
kms_name="projects/${project}/locations/${region}/keyRings/${keyring}/cryptoKeys/${kms_key}"
gcp kms keyrings describe "$keyring" --location="$region" >/dev/null 2>&1 \
  || gcp kms keyrings create "$keyring" --location="$region"
gcp kms keys describe "$kms_key" --keyring="$keyring" --location="$region" >/dev/null 2>&1 \
  || gcp kms keys create "$kms_key" --keyring="$keyring" --location="$region" --purpose=encryption \
       --rotation-period=90d --next-rotation-time="$(date -u -d '+90 days' +%Y-%m-%dT%H:%M:%SZ)"
gcp kms keys add-iam-policy-binding "$kms_key" --keyring="$keyring" --location="$region" \
  --member="serviceAccount:$(identity yzu-seats-run)" --role=roles/cloudkms.cryptoKeyDecrypter >/dev/null
wrap_new_key() {
  openssl rand 32 | gcp kms encrypt --key="$kms_key" --keyring="$keyring" --location="$region" \
    --plaintext-file=- --ciphertext-file=- | base64 | tr -d '\n'
}
if ! gcp secrets describe seat-wrapped-keys >/dev/null 2>&1; then
  printf '{"current":"k1","keys":{"k1":"%s"}}' "$(wrap_new_key)" \
    | gcp secrets create seat-wrapped-keys --replication-policy=automatic --data-file=-
elif [[ "${ROTATE_SEAT_KEY:-}" == '1' ]]; then
  wrapped="$(wrap_new_key)"
  gcp secrets versions access latest --secret=seat-wrapped-keys \
    | WRAPPED="$wrapped" node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const n=Math.max(0,...Object.keys(j.keys).map(k=>+k.slice(1)))+1;j.keys["k"+n]=process.env.WRAPPED;j.current="k"+n;process.stdout.write(JSON.stringify(j))})' \
    | gcp secrets versions add seat-wrapped-keys --data-file=-
  unset wrapped
  printf 'New data key added; after deploying, open /admin and press re-encrypt.\n'
fi

# 加密學校 cookie 的金鑰：只建立一次，之後沿用。
if ! has_secret seat-cookie-key; then
  openssl rand -base64 32 | tr -d '\n' | gcp secrets create seat-cookie-key --replication-policy=automatic --data-file=-
fi
# 網頁推播的 VAPID 金鑰：只建立一次。私鑰直接送進 Secret Manager，不顯示也不寫入檔案。
if ! has_secret webpush-vapid-private; then
  vapid="$(npx --yes web-push@4.0.0 generate-vapid-keys --json)"
  printf %s "$vapid" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).publicKey))' \
    | gcp secrets create webpush-vapid-public --replication-policy=automatic --data-file=-
  printf %s "$vapid" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).privateKey))' \
    | gcp secrets create webpush-vapid-private --replication-policy=automatic --data-file=-
  unset vapid
fi
secrets="SEAT_COOKIE_KEY=seat-cookie-key:latest,SEAT_WRAPPED_KEYS=seat-wrapped-keys:latest,VAPID_PUBLIC_KEY=webpush-vapid-public:latest,VAPID_PRIVATE_KEY=webpush-vapid-private:latest"
for pair in TELEGRAM_BOT_TOKEN=telegram-bot-token TELEGRAM_WEBHOOK_SECRET=telegram-webhook-secret SMTP_URL=smtp-url; do
  name="${pair#*=}"
  if has_secret "$name"; then secrets+=",${pair%%=*}=${name}:latest"; fi
done
for name in seat-cookie-key seat-wrapped-keys webpush-vapid-public webpush-vapid-private telegram-bot-token telegram-webhook-secret smtp-url; do
  if has_secret "$name"; then
    gcp secrets add-iam-policy-binding "$name" --member="serviceAccount:$(identity yzu-seats-run)" \
      --role=roles/secretmanager.secretAccessor >/dev/null
  fi
done

gcp builds submit --region="$region" --tag="$image" .

# bot 名稱（產生 t.me 連結用）：沒指定時向 Telegram 查詢。
bot_username="${TELEGRAM_BOT_USERNAME:-}"
if [[ -z "$bot_username" ]] && has_secret telegram-bot-token; then
  token="$(gcp secrets versions access latest --secret=telegram-bot-token)"
  bot_username="$(curl -sS --max-time 15 "https://api.telegram.org/bot${token}/getMe" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).result?.username||""))}catch{}})' || true)"
  unset token
fi
[[ -z "$bot_username" || "$bot_username" =~ ^[A-Za-z0-9_]{5,32}$ ]]
admin_chat="${TELEGRAM_ADMIN_CHAT_ID:-}"
[[ -z "$admin_chat" || "$admin_chat" =~ ^-?[1-9][0-9]{0,19}$ ]]
env_vars="SEAT_SESSION_PURGE_AT=${purge_at},SEAT_TICK_INVOKER=$(identity yzu-seats-timer),TELEGRAM_BOT_USERNAME=${bot_username},TELEGRAM_ADMIN_CHAT_ID=${admin_chat}"
env_vars+=",SUPER_ADMIN_EMAIL=${admin_email},SEAT_KMS_KEY=${kms_name},APPCHECK_MODE=${appcheck_mode}"
# 第一次部署時還不知道網址；部署後再以實際網址設定 SEAT_TICK_AUDIENCE。
gcp run deploy "$service" --region="$region" --image="$image" --service-account="$(identity yzu-seats-run)" \
  --command=node --args=cloud/seatService.js \
  --set-env-vars="$env_vars" --set-secrets="$secrets" \
  --cpu=1 --memory=512Mi --concurrency=20 --min-instances=0 --max-instances=1 --timeout=120s \
  --no-invoker-iam-check
url="$(gcp run services describe "$service" --region="$region" --format='value(status.url)')"
# 課程資料排程（/admin「資料排程」）：yzu-seats 依管理員的設定觸發兩個抓取工作，需要它們的 invoker 與 viewer 權限。
for job in yzu-catalog-refresh yzu-syllabus-refresh; do
  if gcp run jobs describe "$job" --region="$region" >/dev/null 2>&1; then
    for role in roles/run.invoker roles/run.viewer; do
      gcp run jobs add-iam-policy-binding "$job" --region="$region" --member="serviceAccount:$(identity yzu-seats-run)" --role="$role" >/dev/null
    done
  else
    printf 'Cloud Run job %s not found; run cloud/deploy.sh first so the admin catalog schedule can trigger it.
' "$job"
  fi
done
gcp run services update "$service" --region="$region" --update-env-vars="SEAT_TICK_AUDIENCE=${url}" >/dev/null

# 每分鐘觸發；沒有人設 5 分鐘以下的間隔時，每分鐘的排程只讀一次控制文件就結束（完整的一輪仍是每 5 分鐘）。
scheduler_options=(--location="$region" --schedule='* * * * *' --time-zone='Asia/Taipei'
  --uri="${url}/api/seats/tick" --http-method=POST --message-body='{}'
  --oidc-service-account-email="$(identity yzu-seats-timer)" --oidc-token-audience="$url"
  --attempt-deadline=110s --max-retry-attempts=0)
if gcp scheduler jobs describe "$schedule" --location="$region" >/dev/null 2>&1; then
  gcp scheduler jobs update http "$schedule" "${scheduler_options[@]}" --update-headers='Content-Type=application/json'
else
  gcp scheduler jobs create http "$schedule" "${scheduler_options[@]}" --headers='Content-Type=application/json'
fi

# Telegram webhook 直接指向 Cloud Run 網址（以 secret token 驗證），不經過網站網域前面的 Cloudflare 安全驗證與 Bot Fight Mode。
if has_secret telegram-bot-token && has_secret telegram-webhook-secret; then
  token="$(gcp secrets versions access latest --secret=telegram-bot-token)"
  hook_secret="$(gcp secrets versions access latest --secret=telegram-webhook-secret)"
  curl -sS --max-time 15 "https://api.telegram.org/bot${token}/setWebhook" \
    --data-urlencode "url=${url}/api/seats/telegram/webhook" \
    --data-urlencode "secret_token=${hook_secret}" --data-urlencode 'allowed_updates=["message"]' >/dev/null
  unset token hook_secret
  printf 'Telegram webhook set.\n'
fi
printf '\nyzu-seats deployed at %s\n' "$url"
