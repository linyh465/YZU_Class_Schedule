#!/usr/bin/env bash
set -euo pipefail

project="${1:?usage: bash cloud/deploy.sh PROJECT_ID}"
region='asia-east1'
repo='yzu-class'
web='yzu-catalog'
crawler='yzu-catalog-refresh'
syllabi='yzu-syllabus-refresh'
schedule='yzu-catalog-weekly'
bucket="${project}-yzu-catalog"
image="${region}-docker.pkg.dev/${project}/${repo}/catalog:$(date -u +%Y%m%d-%H%M%S)"
year="${YZU_YEAR:-115}"
semester="${YZU_SEMESTER:-2}"
deploy_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$deploy_root"

[[ "$project" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]]
[[ "$year" =~ ^[0-9]{3}$ && "$semester" =~ ^[1-3]$ ]]
gcp() { gcloud --project="$project" --quiet "$@"; }
identity() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$project"; }
ensure_account() {
  if ! gcp iam service-accounts describe "$(identity "$1")" >/dev/null 2>&1; then
    gcp iam service-accounts create "$1" --display-name="$2"
  fi
}

gcp services enable run.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com firestore.googleapis.com firebase.googleapis.com firebasehosting.googleapis.com \
  identitytoolkit.googleapis.com storage.googleapis.com

if ! gcp artifacts repositories describe "$repo" --location="$region" >/dev/null 2>&1; then
  gcp artifacts repositories create "$repo" --repository-format=docker --location="$region"
fi
if ! gcp storage buckets describe "gs://$bucket" >/dev/null 2>&1; then
  gcp storage buckets create "gs://$bucket" --location="$region" --uniform-bucket-level-access --public-access-prevention
fi

ensure_account yzu-catalog-read 'YZU course catalog reader'
ensure_account yzu-catalog-write 'YZU weekly official course crawler'
ensure_account yzu-catalog-timer 'YZU Cloud Scheduler job invoker'
gcp storage buckets add-iam-policy-binding "gs://$bucket" --member="serviceAccount:$(identity yzu-catalog-read)" --role=roles/storage.objectViewer >/dev/null
gcp storage buckets add-iam-policy-binding "gs://$bucket" --member="serviceAccount:$(identity yzu-catalog-write)" --role=roles/storage.objectUser >/dev/null

if [[ "${YZU_BUILD_LOCALLY:-0}" == 1 ]]; then
  gcp auth configure-docker "${region}-docker.pkg.dev"
  docker build --pull --tag "$image" .
  docker push "$image"
else
  gcp services enable cloudbuild.googleapis.com
  gcp builds submit --region="$region" --tag="$image" .
fi
gcp run deploy "$web" --region="$region" --image="$image" --service-account="$(identity yzu-catalog-read)" \
  --set-env-vars="CATALOG_BUCKET=$bucket" --memory=512Mi --concurrency=8 --max-instances=3 --min-instances=0 \
  --timeout=30s --no-invoker-iam-check
gcp run jobs deploy "$crawler" --region="$region" --image="$image" --service-account="$(identity yzu-catalog-write)" \
  --set-env-vars="CATALOG_BUCKET=$bucket,YZU_YEAR=$year,YZU_SEMESTER=$semester" \
  --command=node --args=cloud/refreshCatalog.js --tasks=1 --parallelism=1 --max-retries=0 --memory=512Mi --task-timeout=75m
gcp run jobs add-iam-policy-binding "$crawler" --region="$region" \
  --member="serviceAccount:$(identity yzu-catalog-timer)" --role=roles/run.invoker >/dev/null
# 課綱重抓：同一個映像檔，重抓所有課程的課綱（含指定用書、教師聯絡方式與 Office hour），約 1,600 個請求、45 分鐘。
gcp run jobs deploy "$syllabi" --region="$region" --image="$image" --service-account="$(identity yzu-catalog-write)" \
  --set-env-vars="CATALOG_BUCKET=$bucket,YZU_YEAR=$year,YZU_SEMESTER=$semester,SYLLABUS_MAX_REFRESH=${SYLLABUS_MAX_REFRESH:-3000}" \
  --command=node --args=cloud/refreshCatalog.js,--syllabi --tasks=1 --parallelism=1 --max-retries=0 --memory=1Gi --task-timeout=120m
# 排程改由 yzu-seats 依 /admin「資料排程」的設定觸發（選課期間／非選課期間的間隔、暫停、立即抓取）。
seats_run="$(identity yzu-seats-run)"
if gcp iam service-accounts describe "$seats_run" >/dev/null 2>&1; then
  for job in "$crawler" "$syllabi"; do
    for role in roles/run.invoker roles/run.viewer; do
      gcp run jobs add-iam-policy-binding "$job" --region="$region" --member="serviceAccount:${seats_run}" --role="$role" >/dev/null
    done
  done
fi

job_uri="https://run.googleapis.com/v2/projects/$project/locations/$region/jobs/$crawler:run"
scheduler_options=(--location="$region" --schedule='30 3 * * 1' --time-zone='Asia/Taipei'
  --uri="$job_uri" --http-method=POST --message-body='{}'
  --oauth-service-account-email="$(identity yzu-catalog-timer)" --oauth-token-scope='https://www.googleapis.com/auth/cloud-platform')

if gcp scheduler jobs describe "$schedule" --location="$region" >/dev/null 2>&1; then
  gcp scheduler jobs update http "$schedule" "${scheduler_options[@]}" --update-headers='Content-Type=application/json'
else
  gcp scheduler jobs create http "$schedule" "${scheduler_options[@]}" --headers='Content-Type=application/json'
fi
# 每週的固定排程保留為備援但預設暫停（避免與 /admin 的排程同時抓取）；要改回固定每週一次：
#   gcloud scheduler jobs resume yzu-catalog-weekly --location=asia-east1
if [[ "${KEEP_WEEKLY_SCHEDULE:-0}" != 1 ]]; then
  gcp scheduler jobs pause "$schedule" --location="$region" >/dev/null 2>&1 || true
fi

printf '\nRun first refresh and inspect its logs:\n'
printf 'gcloud --project=%s run jobs execute %s --region=%s --wait\n' "$project" "$crawler" "$region"
