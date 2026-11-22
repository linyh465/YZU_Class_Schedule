#!/usr/bin/env bash
# 建置並部署網站（Firebase Hosting + Firestore rules）。在 Cloud Shell 的專案目錄執行。
# 用法：
#   bash scripts/deploy_web.sh                       首頁維持舊版，新版在 /new001
#   DEPLOY_MAIN_UI=new001 bash scripts/deploy_web.sh 首頁改用新版，舊版留在 /classic
set -euo pipefail
project="${PROJECT_ID:-inventory-app-486605}"
host="${SITE_HOST:-yzu-class.piyou.me}"
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
sdk="${SDK_CONFIG:-../sdk.json}"
if [[ ! -s "$sdk" ]]; then
  app_id="$(firebase apps:list WEB --project "$project" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s).result.find(x=>x.displayName==="yzu-class")||JSON.parse(s).result[0];process.stdout.write(a.appId)})')"
  firebase apps:sdkconfig WEB "$app_id" --project "$project" --json > "$sdk"
fi
rm -rf dist
DEPLOY_MAIN_UI="${DEPLOY_MAIN_UI:-classic}" node scripts/buildCloud.js "$sdk" "$host"
for file in dist/new.html dist/new/index.html; do
  [[ -f "$file" ]] && sed -i "s#https://linyh465.github.io/YZU_Class_Schedule/#https://${host}/#g" "$file"
done
firebase deploy --only firestore:rules,hosting --project "$project" --non-interactive
printf '\nDeployed. Main UI: %s\n' "${DEPLOY_MAIN_UI:-classic}"
