# Changelog

## 2026-11-23 — New UI on the main URL, email alerts, course tracking and A4 export

- The main URL now serves the new UI by default (`DEPLOY_MAIN_UI=classic` switches back); the classic UI stays at /classic and /new001 redirects (301) to /.
- Email alerts from yzu_class@piyou.me via SMTP (`smtp-url` secret, see `cloud/deploy_seats.sh`): seat available, tracking error, school sign-in success/failure, course bot enrolled/failed, and campus-wide sync OK (at most every 6 hours)/failed. 我的 → 通知設定 lets each user turn them on or off and send a test email; kinds the user has no permission for are hidden and never sent.
- 我的 → 課程追蹤: currently watched courses (latest seats, last check and alert), tracking history (start/stop, alerts, errors, school sign-ins; kept in `seatWatches/{uid}.history`, newest 60) and tracking settings (window, shortest interval, limit, channels).
- The course bot can now be granted to any account from the admin permission page (`courseBot` in grants); bot alerts go to the owner's Telegram and email. The watch limit can be set up to 20 courses.
- Image and PDF export are A4 portrait and full bleed, in light or dark. PDF offers 建議 (timetable + course list and plain code list) or 詳細 (plus each course syllabus), following the classic export.
- The desktop tool menu now has "Share worksheet with others" and "Import from Portal" (paste or open a saved Portal timetable/course list page; matched on the device only).
- 資料更新 opens a detailed update log: data generation and fetch times, statistics, and every added, changed and removed course with before/after values.
- Updated the privacy highlights (cloud data encrypted on Google Cloud servers; removed the "admin-only bot" wording).

## 2026-11-23 — Admin polling console and audit log

- The admin page now has three tabs: 權限設定, 輪詢狀態 and 系統紀錄.
- 輪詢狀態 shows the last scheduler run, the campus-wide enrollment sync, the course bot and every user's seat watches (courses, interval, last and next check, last seats). Each poller can be paused or resumed, given a new interval (5–60 minutes), or given an end time that can be extended by 1 hour, 1 day or 7 days, set, or cleared.
- 系統紀錄 lists every school sign-in, query and bot run against the course query system (portalfun) and the registration system (isdna1), plus admin changes. Entries keep no passwords, cookies or schedules and expire after 14 days via a Firestore TTL policy (set by `cloud/deploy_seats.sh`).

## 2026-11-23 — Course bot (admin only) and campus-wide enrollment sync

- Added an admin-only course bot to the yzu-seats service: the registration-system credentials are encrypted with the server key (AES-256-GCM), the captcha is read by a pure-JavaScript port of the yzuCourseBot CNN (`cloud/captchaOcr.js`, verified against onnxruntime), and course groups ("one of these") are attempted at most every 5 minutes, with Telegram alerts on success, bad credentials or an "abnormal login" pause.
- Each 5-minute tick now also rotates through every department with the admin's school sign-in and writes enrollment counts for all courses to the shared seat board (about 20 departments per tick, a full sweep in about 15 minutes); watched and bot-target departments go first.
- Any department, and so any course, is synced at most once a minute across scheduled sync, watches and manual refresh; within that minute the board's numbers are reused.
- Added the course bot dialog to /new001 for the admin, and updated the privacy highlights accordingly.

## 2026-11-23 — /new001 sharing, time filter and admin restyle

- Fixed the welcome-page privacy list wrapping one character per line.
- /new001 and /admin now remember the signed-in device (IndexedDB persistence) until the user signs out; the classic UI keeps tab-only sessions.
- Merged the worksheet rename, duplicate and delete buttons into one "⋯" menu beside the title, and added "Share with others": send a worksheet to a Google account email (the recipient accepts it from a banner) or share a single-sheet link and QR code. New `sheetInvites` Firestore rules and emulator tests.
- Replaced the phone tab bar with a floating, frosted-glass pill whose highlight slides with a jelly bounce.
- Fixed phone image and PDF export: the timetable is now rendered off-screen at desktop width for capture instead of relying on the visible week grid; phones use the system share sheet when available.
- Search matches every space-separated keyword against course names, codes (with or without the class letter), teachers and departments; added a time-slot filter dialog (101–613, whole days or periods, "entirely inside" or "any overlap") and renamed the conflict toggle to 「只要不衝堂」.
- Restyled the admin console in the /new001 ink-and-gold design and added an admin-only "course bot" feature that cannot be granted to other accounts.

## 2026-11-04 — 115-2 catalog and registration information

- Added the official 115-2 course catalog and same-term syllabi; made 115-2 the default while preserving historical workspaces and 115-1 legacy migration.
- Added semester-specific registration dates, priority eligibility, lottery instructions, and rule summaries with official sources.
- Enabled the official crawler to bootstrap a newly released term and reuse its syllabus downloads for credit and syllabus extraction.
- Exposed missing official weekly syllabus content in the data status view and detailed export.

## 1.1.0 — 2026-08-30

- Added separate, locally persisted workspaces for 114-1, 114-2, and 115-1; existing schedules migrate only to 115-1.
- Added the 114-1 (1,533 courses) and 114-2 (1,540 courses) course catalogs with independent metadata.
- Added an in-app term selector and protected QR, JSON, and PDF imports from crossing semester boundaries.
- Made PNG, PDF, ICS, and rendered export labels use the active academic term.
- Updated the PWA to cache every supported course catalog for offline term switching.

## 1.0.0 — 2026-08-30

- Added versioned JSON backups with legacy import support and structural validation.
- Added course metadata and change-report files, plus a data status and change centre in the app.
- Added semester-aware, retrying course and syllabus crawlers with data-safety thresholds.
- Deferred the large syllabus dataset until a detailed PDF export is requested.
- Added an installable offline-capable PWA service worker.
- Added Node-based data and backup tests; deployment now runs lint, tests, then build.
