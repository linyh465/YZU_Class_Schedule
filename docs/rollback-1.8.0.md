# 元智排課 1.8.0 回復指南

部署前已核對正式網域、Firebase Hosting 的 live channel 與 Cloud Run 流量。1.7.1 的 Git 標籤為 `v1.7.1`，commit 為 `f9977f459ad2ab012f737bd9d97f05a18435cb47`。本次變更不需要 Firestore 資料遷移。

## 回復後端

在有此專案權限的終端機執行下列指令，將流量切回部署前承載 100% 流量的 revision。

```sh
gcloud run services update-traffic yzu-seats --region=asia-east1 --project=inventory-app-486605 --to-revisions=yzu-seats-00044-p59=100
```

若 revision 已清理，使用同一個服務配置和舊映像重新發布。部署前記錄的映像為 `asia-east1-docker.pkg.dev/inventory-app-486605/yzu-class/seats@sha256:3f3c7b84f4fea9035e2737cffbe5aa6f660abbdaae888341b2c4fd33db0d3abc`。

## 回復網站

在 Firebase Hosting 發布記錄選擇版本 `6151197253a37843` 並回復。開啟正式站的 `/version.json`，確認 release 是 `1.7.1`，commit 是 `f9977f459ad2`。如 Hosting 已清理舊版本，從 Git 標籤重建。在獨立工作目錄執行專案現有的建置腳本，以正式 Web App 的公開 SDK 設定和正式網域建置，再單獨部署 Hosting。

```sh
git worktree add --detach ../yzu-v171 v1.7.1
cd ../yzu-v171
npm ci
node scripts/buildCloud.js /path/to/sdk.json yzu-class.piyou.me
firebase deploy --only hosting --project inventory-app-486605
```

回復只會調整服務版本。已經寫入個人日曆的活動會保留。日後部署新版時，若流量已固定在舊 revision，需明確將流量切到驗證過的新版 revision。
