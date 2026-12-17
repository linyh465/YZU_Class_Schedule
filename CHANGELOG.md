# Changelog

版本依「主版號.次版號.修訂號」編排；同一天的多次發布以次版號區分。

## 1.9.6 — 2026-12-17 — Announcement crawler understands grade-split opening times

### 使用者看得到的變化

- 管理員：選課公告爬蟲現在認得「首日僅開放大四、大五、延修生、研究所及研修生」「大三以下自 12/18 12:00 起」這類分年級開放的說明，待審核版本會拆成「第 N 階段優先選課開放」（高年級與研究生先開放）和「第 N 階段全校選課」（大三以下加入到階段結束）兩項，和程式內建的 115-2 資料同一種寫法。公告只寫「首日僅…」沒寫大三以下何時開始時，會推算為隔天同一時間，並在說明註明「依『首日』推算，請核對公告」。一樣要管理員核准才會生效。
- 管理員：目前學期（網站課程資料的學期）沒有核准的選課時程、也沒有程式內建的資料時，會通知管理員（同一學期每 3 天最多一次，核准後就停止），/admin「選課公告」也會顯示紅色提醒。
- 一般使用者與選課機器人的行為不變；核准含分年級的時程後，機器人沿用 1.9.1 的「等到自己年級開放」。

### What you'll notice

- Admins: the announcement crawler now recognizes grade-split openings such as "first day for seniors, graduate students… only; years 1–3 from 12/18 12:00". The pending version splits the phase into "Phase N priority opening" and "Phase N all-school selection", the same shape as the built-in 115-2 data. If the notice only says "first day only", years 1–3 are assumed to start the next day at the same time, and the note says to check the notice. Nothing takes effect until an admin approves it.
- Admins: when the current term has no approved schedule and no built-in data, you get a reminder (at most every 3 days per term, stopping once a version is approved), and /admin → Announcements shows a red banner.
- Nothing changes for students or the course bot; once a grade-split schedule is approved, the bot waits for its own grade as in 1.9.1.

### Details

- `extractRegistration` (`cloud/announceLogic.js`): for `selection-N` lines it reads the same line plus up to 3 following note lines (stopping at the next phase). Grade-split notes are `首日／第一天…僅／只／限`, or both senior (大四、大五、延修、研究所…) and years 1–3 (大三以下、大一至大三…) wording, or a later "大三以下 … 起" date. A split emits `selection-N-senior` (start only) and `selection-N`/`selection-N-all` (years 1–3 start → phase end). A phase line that names only one group before its dates (「第二階段（大四…）：」) maps to that event. Note lines used for a split are not reused for other events (e.g. 「同步確認選課清單」 no longer takes the confirmation date). Lines that merely mention 大一至大三 without a date and an opening word (e.g. credit rules) are ignored.
- `proposeRegistration` copies the extracted `audience` to new events, or to existing events whose text does not already mention a grade.
- `missingScheduleNotice` and `remindMissingSchedule` (`cloud/announceService.js`): checked at most hourly per instance in the announcement step of the scheduler tick; the last reminder is stored in `registrationTerms/{term}.missingRemindedAt`. The dashboard returns `missingSchedule`.
- `cloud/botLogic.js` and the bot's scheduling are unchanged.

## 1.9.5 — 2026-12-17 — Seat tracking stays signed in only when needed and reconnects on its own

### 使用者看得到的變化

- 餘額查詢的學校登入逾時時，會用選課助手儲存的帳密自動重新連線，追蹤繼續進行；例如設定每 60 分鐘查一次，中途被學校登出也不會停止追蹤。以前同一個登入 30 分鐘內只能自動重新連線一次，第二次逾時就會停止追蹤。
- 自動重新連線暫時失敗時（例如學校系統忙碌），追蹤清單會保留，系統會在 5、10、20、40、60 分鐘後自動重試，只通知你一次；連續失敗 6 次或帳號密碼錯誤才會暫停追蹤並請你手動連線。「我的 → 課程追蹤」會顯示「正在自動重新連線」。
- 沒有在追蹤任何課時，學校登入自然逾時不再發出「追蹤錯誤：學校登入已失效」的通知，只在追蹤歷史留一筆紀錄。
- 需要時才保持登入：只有正在追蹤課時，才每閒置 10 分鐘碰一次學校系統（原本 20 分鐘，追蹤時較不會被登出）。沒有追蹤課時不再保持登入，也不連學校，讓登入自然逾時；有儲存帳密的人之後要查時會自動登入，看起來仍是「已連線」。以前只要 24 小時內開過網站就會一直保持登入。
- 手動按「查詢最新人數」時，如果登入剛好逾時，會先自動重新連線再查。

### What you'll notice

- When your school sign-in for seat lookup times out, the site signs in again with the account saved in the registration assistant and tracking keeps going, even with a 60-minute interval. Before, it could reconnect only once per 30 minutes, so a second timeout stopped tracking.
- If reconnecting fails for a while (for example, the school system is busy), your tracked courses are kept and the site retries after 5, 10, 20, 40 and 60 minutes, telling you once. It pauses tracking and asks you to connect only after 6 failures in a row or a wrong password. Me → Course tracking shows "Reconnecting".
- With no courses tracked, a normal school timeout no longer sends a "Tracking error: school sign-in expired" alert; it only adds a line to the tracking history.
- Keep-alive runs only when something needs it: while you track courses it touches the school system after 10 idle minutes (was 20). With nothing tracked it stops and lets the sign-in lapse without contacting the school; with a saved account the site signs in again the next time it needs to. Before, any visit in the last 24 hours kept the session alive.
- "Refresh seats" reconnects first if your sign-in has just timed out.

### Details

- The school's idle timeout is not published; it was assumed to be 30 minutes and keep-alive ran after 20 idle minutes. The ASP.NET default is 20 minutes, which matches sessions dying before keep-alive reached them. `SCHOOL_IDLE_TIMEOUT_MIN` is now 20 and `KEEPALIVE_AFTER_MIN` 10 (`cloud/seatLogic.js`), so a session is touched within 15 minutes even if one tick is missed.
- `storedRelogin` (`cloud/seatService.js`) replaces the fixed 30-minute cooldown with `seatWatches/{uid}.reconnect` (`reloginAllowed`, `recordRelogin`, `reloginBackoffMs`): at most one automatic sign-in per 5 minutes after a success, backoff 5/10/20/40/60 minutes after failures, stop after 6 failures or `portal/login-credentials`. A manual "Connect", a new sign-in or saving new credentials clears it; "Log out" sets `loggedOut` so the site never signs you back in on its own.
- `expireSession`: on a timeout with saved credentials it reconnects and the tick re-runs the same department query with the new session. If that fails, the session is removed but the watch list stays active with `reconnect.pending`; each tick retries due watches (up to 5 sign-ins per tick) before planning queries. Only the final give-up (or no saved credentials while tracking) sends "tracking paused".
- The admin's all-school seat sync also reconnects with saved credentials before alerting.
- `keepAlivePlan` (`cloud/seatLogic.js`) replaces the seat keep-alive's use of `shouldKeepAlive`: `keep` while courses are tracked (or for the admin without saved credentials, for the all-school sync); otherwise `skip` until 20 idle minutes, then `drop` (delete only the cookie in `seatSessions/{uid}`, `sessionValid` stays true) with saved credentials or `expire` without. `sessionFor` signs in on demand for tracking, "Refresh seats" and the all-school sync. Routine on-demand sign-ins are audited but no longer written to the tracking history.
- Course bot (isdna1) behavior is unchanged.

## 1.9.4 — 2026-12-17 — Fewer school sign-ins while waiting for your year to open

### 使用者看得到的變化

- 機器人在等你的年級開放時，打開選課助手不再自動同步選課清單，按「啟動」前也不再先同步 Portal 課表，「立即執行」會直接提示要等到幾點：這些動作在開放前一定會被學校拒絕，卻都會多登入一次。
- 管理頁的選課機器人卡片：等待開放時顯示「等待開放（時間）」，不再誤寫成「異常登入暫停中」；「下次約」改成暫停結束的時間。

### What you'll notice

- While the bot waits for your year to open, opening the assistant no longer syncs the course list, Start no longer syncs the Portal timetable first, and Run now just tells you when it will start. Before opening, the school rejects all of these anyway, and each one was an extra sign-in.
- On the admin page, a bot waiting for its opening shows "Waiting to open (time)" instead of "paused after an unusual sign-in", and "Next" shows when the pause ends.

### Details

- `waitingOpen` in `src/new001/Assistant.jsx` (`pauseReason === 'out-of-period'` and `pausedUntil` in the future). `AdminPolling.jsx` uses `pauseReason` when the backend sends it, otherwise treats a pause longer than 11 minutes as waiting (abnormal sign-in pauses are 10 minutes). The admin API now also returns `pauseReason` and a `nextAt` that respects `pausedUntil` (takes effect with the next backend deploy).

## 1.9.3 — 2026-12-17 — Re-check clashes in the drop list

### 使用者看得到的變化

- 選課助手的退選列多了「重新比對衝堂」：在退選列按過「移除」的課，之後就不會再自動出現；按這個按鈕會清掉這學期的移除紀錄，和要加選的課衝堂（或同課號不同班）的已選課程全部改回「連動」，只在要加選的課有名額時才退。
- 退選列會顯示衝堂是跟哪一份課表比對的（這學期的 Portal 課表或目前的工作表）。
- 用「選擇要退選的課 → 加入退選列」手動加入的課，如果和要加選的課衝堂，會直接設為連動，不再一律變成不等名額的單獨退選。

### What you'll notice

- The drop list has "Re-check clashes": courses you removed from it never came back automatically; the button forgets those removals for this term and links every enrolled course that clashes with (or is another section of) a course you want, so it is dropped only when that course has a seat.
- The drop list shows which timetable clashes are checked against (this term's Portal timetable or the current worksheet).
- A course you add to the drop list by hand is linked when it clashes with a course you want, instead of always becoming an unlinked drop that does not wait for a seat.

### Details

- `redetectDrops` and `manualDrop` in `src/new001/assistant.js`; the dismissed list (`yzu_new001_bot_drop_dismissed_v1`, per term, this device) is cleared by the button.

## 1.9.2 — 2026-12-17 — Reorder bot groups

### 使用者看得到的變化

- 選課助手的加選清單可以整組上移、下移：機器人依組的順序嘗試，把最想要的課放在第 1 組，開放瞬間就會先加選它。

### What you'll notice

- In the registration assistant you can now move a whole group up or down. The bot tries groups in order, so put the course you want most in group 1 and it is tried first when registration opens.

### Details

- `moveGroup` (`src/new001/assistant.js`) rebuilds the rows in the new group order (order inside a group unchanged); `autoGroups` orders groups by the position of their first course, so the new order survives saving. Saving the bot settings already clears `resumeGroupId`, so the next round starts from group 1.

## 1.9.1 — 2026-12-17 — Registration bot waits for your year's opening, pick courses from a worksheet

### 使用者看得到的變化

- 選課機器人遇到「你的年級還沒開放」（例如第二階段大四、研究生 12/17 先開放，大三以下 12/18 12:00 才開放）時，不再每一輪都登入，而是等到你的年級開放的那一刻（12:00 整）自動開始加選；選課助手會顯示要等到幾點。
- 選課助手的「從工作表挑選」：先列出目前工作表的課讓你一門一門勾選（已選上的課預設不勾），不再一次把整張工作表的課都加進來。

### What you'll notice

- When registration has not opened for your year yet (for example, phase 2 opens to seniors and graduate students on 12/17 and to years 1–3 at noon on 12/18), the registration bot no longer signs in every round; it waits and starts adding the moment your year opens. The assistant shows when it will start.
- "Pick from worksheet" in the registration assistant lists the courses on the current worksheet so you can tick the ones you want (enrolled courses start unticked), instead of adding the whole worksheet at once.

### Details

- `laterOpeningInWindow` (`cloud/botLogic.js`): on `bot/out-of-period` inside an open window, the bot sets `pausedUntil` to the next start of the same phase (`selection-2-all` 2026-12-18 12:00) with `pauseReason: 'out-of-period'`; without a later start it retries at the usual interval as before. `bot/out-of-period` and `bot/closed` now reset `captchaFails` (the captcha was read correctly), so occasional captcha misses over a day of waiting can no longer add up to the 3-strike auto-pause.
- `isOpeningMoment`: during the first 3 minutes after any `selection-*` start, a scheduler call that finds the previous tick still running (`locked`) or not due (`idle`) still runs due bots (`runOpeningBots`, bots only, same emergency-stop, site-flag and purge checks). Each bot keeps its own lock, so nothing runs twice. Before, the bot could start 1–4 minutes late.
- The status API returns `pauseReason` (`abnormal` for the existing 10-minute pause after an "abnormal sign-in"; old data without the field is treated as `abnormal`).
- `sheetPickList` (`src/new001/assistant.js`) and the picker in `Assistant.jsx` replace 「勾選目前工作表的課」.
- Smoke test (`.github/workflows/smoke.yml`): GitHub-hosted runners get HTTP 403 from Cloudflare Bot Fight Mode on `yzu-class.piyou.me` (every run since 12/11 failed this way), so the scheduled run now tests the Firebase Hosting origin `https://inventory-app-486605.web.app` (same site and Cloud Run services, without Cloudflare). `workflow_dispatch` takes an optional `url`; the workflow also runs on PRs that change the smoke test. Deploy scripts still test the custom domain from your own computer.

## 1.9.0 — 2026-12-10 — Auto-schedule, custom events, drop preview, error monitoring

### 使用者看得到的變化

- 自動排課（工具 → 排課 → 自動排課）：選想修的課，每門課可以換成同課號的其他班，也可以鎖定某一班。依偏好（避開早八、少到校、少空堂、中午留空、避開晚上、哪幾天不排課）找出不衝堂的方案並排名，滿意的方案存成新工作表。只在你的裝置上計算。
- 自訂行程（工具 → 排課 → 自訂行程）：把打工、社團等固定行程加到課表上，這個學期每張工作表都看得到；找課的「只要不衝堂」「空堂找課」和加選時也會一起檢查衝堂。不會出現在匯出、分享或行事曆裡。
- 選課助手的退選列多了「預演」：啟動或立即執行前，先列出這一輪會退哪些、加哪些，以及各自的條件（有名額才換課、額滿就等待），確認後才真的執行。
- 用舊版書籤匯入 Portal 課表時，會提醒你刪掉舊書籤再重新加入（書籤不會跟著網站更新）。
- 更新後第一次打開會顯示「本版新功能」，之後可以在工具 → 本版新功能再看。

### What you'll notice

- Auto-schedule (Tools → Planning → Auto-schedule): pick the courses you want, let each switch to another section or lock one, and get conflict-free plans ranked by your preferences (no 8 am, fewer days, fewer gaps, free lunch, no evenings, days off). Save the plan you like as a new worksheet. Everything runs on your device.
- Custom events (Tools → Planning → Custom events): add work, clubs and other regular commitments to the timetable of every worksheet this semester; "No conflicts", "Fits my free time" and adding courses check them too. They are not exported, shared or added to calendars.
- The registration assistant's drop list has a Preview: before starting or running now, it lists what the next round would drop and add and under which conditions, and runs only after you confirm.
- Importing the Portal timetable with an old bookmark now reminds you to delete it and add it again (bookmarks do not update with the site).
- After an update, "What's new" opens once; you can reopen it from Tools → What's new.

### Details

- Custom events (#22): stored per semester in the workspace (`workspaces[term].events`: up to 20, name 30 characters, note 60, slots 101–613), synced with the rest of the schedule and kept in JSON backups. `updateWorkspace` keeps the events when an update does not mention them, so sheet-only updates (including the classic UI) never drop them. On the timetable they are dashed blocks; only the clashing segments are hatched. Exports, share links, ICS and Google Calendar still contain courses only, and export conflict hatching ignores events.
- Auto-schedule (#16–18, #28, `src/new001/planner.js`): groups by course code, by default only sections of the same department, optional lock per course; hard constraints are custom events and days off; backtracking with the fewest-options group first, branch-and-bound on the monotone part of the penalty, at most 200,000 nodes, top 5 plans by courses placed then penalty (8 am days, evening periods, days on campus, gaps, lunch). Courses that cannot fit are listed per plan.
- Drop preview: `previewRound` in `src/new001/assistant.js` follows the server rules (`cloud/botPortal.js selectCourses`): unlinked drops first; linked drops only when the seat board shows a free seat from the last 30 minutes, otherwise wait; already-enrolled groups are done. It replaces the old confirm box for unlinked drops; 「立即執行」 also previews when the drop list is not empty.
- Bookmarklet version: the bookmarklet sends `bv` (`BOOKMARKLET_VERSION = 4` in `shared/portalSchedule.js`); a missing or older `bv` shows the reminder, and 我的 → Portal 課表 shows whether this device last used the latest bookmark.
- What's new: `scripts/whatsNew.js` reads the 「使用者看得到的變化」 / "What you'll notice" sections of this file at build time (`VITE_WHATS_NEW`, latest 5 versions). First-time visitors are not shown it.
- Front-end error monitoring (#94): uncaught errors, unhandled rejections and errors caught by dialog error boundaries are sent to `POST /api/seats/client-error` (production cloud build only, at most 5 per page, same error once). URLs keep only origin and path (no query or `#portal=`/share data), emails, 7+ digit numbers and 32+ character tokens are masked, in the browser and again on the server (`shared/clientErrors.js`). The server caps 300 reports per hour per instance, writes each error at most once a minute and 100 distinct errors per hour to `clientErrors/{fingerprint}` (30-day TTL), and logs them for Cloud Error Reporting (service `yzu-web`). /admin 系統運行 lists the latest 50. No sign-in or App Check is required for this route.
- App Check (S3) monitor mode: `cloud/deploy_seats.sh` now keeps the service's current `APPCHECK_MODE` and defaults to `monitor` (was `off`). `scripts/setup_appcheck.mjs` creates the reCAPTCHA Enterprise site key, registers it with Firebase App Check and writes `.env.production.local`, so the next site build sends App Check tokens. Firestore enforcement and `enforce` mode stay off.
- Smoke test: `scripts/smoke.mjs` checks the home page, security headers, `version.json` (optionally the release), the catalog and the seat service, then with Playwright searches a course, checks the time-filter dialog is on top (F1) and opens Auto-schedule, failing on page errors. `deploy_web.ps1`/`deploy_web.sh` run it after deploying (`-SkipSmoke` / `SKIP_SMOKE=1` to skip); `.github/workflows/smoke.yml` runs it daily and on demand.
- `cloud/deploy_seats.sh` enables the Firestore TTL for `clientErrors`.

## 1.8.3 — 2026-12-10 — Portal bookmarklet works from any Portal page

- Bookmarklet: on any Portal (portalx) page without a timetable frame (for example the home page) it now opens the timetable the same way the Portal menu does (logs the 「課表」 click, S5, then opens the single sign-on page `IFrameSub.aspx`, which lands on portalfun's `My_Schedule_XP.aspx`); click the bookmark again there. Before, it showed 「找不到課表」 or opened an unrelated frame. Already-open timetable or grades frames are still opened directly, and on the Portal sign-in page it asks you to sign in first.
- Deploy script: `cloud/deploy_seats.sh` could not read the existing `SUPER_ADMIN_EMAIL` back from the Cloud Run service (the gcloud `--format` projection always returned an empty string), so every redeploy stopped unless the value was passed in again. It now reads the service JSON and extracts the value with node.
- Checked on a real account (2026-12-10): signing in only to 全校課程查詢 (portalfun cosSelect) does not open the timetable page (it redirects to the sign-in page), so the timetable still needs the Portal sign-in, which uses reCAPTCHA. The server keeps importing only the current term from the registration system; past terms come from the bookmarklet.

## 1.8.2 — 2026-12-10 — Readable dropdowns in night mode

- Fix: in the night theme, plain dropdowns (e.g. 「顯示範圍」 under 工具 → 資料狀態 → 最近一次比對, 「方案 A／B」 in 比較排課方案) showed a white box with light text, so the choice was unreadable. The page now tells the browser which theme is active (`color-scheme`), and dropdowns and their option lists use the dark surface colours at night. The day theme is unchanged.

## 1.8.1 — 2026-12-10 — Course bot drop list (one drop, one add)

- Course bot: new 「退選列」 (drop list), separate from the add list but linked to it. Enrolled courses that clash with a course you want, or are another section of it, are added automatically and linked to the course they block. Unlinked or manually added courses are dropped before each round of adds (the assistant asks for confirmation before starting).
- One drop, one add: for each course in priority order the bot drops only the courses blocking it, adds it right away, then moves on. It never drops everything first. A linked drop happens only when the course to add has a free seat on the seat board (data from the last 30 minutes); otherwise the course shows 「等待名額」 and nothing is dropped. If the add fails, every course dropped for it is added back; if that also fails, the bot stops and notifies you.
- Pressing 「啟動」 first syncs the Portal timetable from the registration system's course list, then checks clashes again. Newly found clashes go into the drop list and the bot waits for you to press 「啟動」 again.
- The old per-course 「換班：先退選」 selector and the separate 「立即退選」 panel are folded into the drop list (each row has 「退選」 to drop now). Saved bots that still use `dropKey` keep working and show the swap as a linked drop.
- Includes the security fixes S1–S8 from `claude/security-hardening` (PR 16: credential consent, admin-approved deletion, write quotas, App Check, token revocation, KMS-protected keys). They were already running in production as 1.8.0 from that branch; this release merges them into `main` so the next deploy keeps them.
- Server: `PUT /api/seats/bot/config` accepts `drops: [{ key, deptNo, name, forKeys, auto }]` (max 12, keys validated, links must point at courses in the add list, a course cannot be both added and dropped); status returns `drops` and `dropStatus`.

## 1.7.1 — 2026-12-01 — Admin sign-in fix, export pill alignment, version display

- Fix: every API request from the super admin returned 401 (「seats/unauthenticated」) after 1.7.0, so the registration assistant and /admin stopped working. The token revocation check added in 1.7.0 calls the Firebase Auth API, which the `yzu-seats-run` service account has no permission for; the check was removed (no extra IAM granted) and a test guards against re-adding it.
- Export: the text inside round tags (course type, 課綱, 續上頁) is now centred on every device. Before each export a sample tag is captured and its offset measured from the pixels, then the tag text is shifted by that amount (html2canvas draws text 1–2 px low, varying by device and font).
- Course bot: switching to another section of the same group in the official system marks the old section 「已退選」, and the Portal worksheet uses the bot's history so a drop is still applied when an automatic re-add fails.
- Announcements: list sources re-check stored detail pages every 24 hours (new links first, same request cap), so a correction at the same URL creates a pending version.
- The site shows its version (e.g. v1.7.1): under 「元智大學」 in the sidebar, at the bottom of 「我的」, in 工具 → 資料狀態 (with the build and commit) and in the /admin footer; `version.json` gains a `release` field.

## 1.7.0 — 2026-11-30 — Export pagination, bot enrollment sync, announcement crawler, security hardening

- Export (BUG-001): timetable row heights are computed per period from what each block needs, so course names and teachers wrap in full instead of being cut; export type is larger (course name 15→17 px, teacher 12→13.5 px), captures are always 2× and wait for web fonts. The on-screen week grid grows the periods that need it (up to 120 px).
- Export (BUG-002): the course-type pill on the course list page has a fixed height and line height, so html2canvas no longer draws its text low.
- Export (BUG-003): the course list and syllabus pages are measured block by block and packed into pages (`exportPaginate.packBlocks`) instead of slicing one tall image every A4 height; cards, text lines and table rows are never split, tables repeat their header with 「續上頁」, and every page shows 「第 n／N 頁」. A block taller than a page gets its own page and is scaled into A4 rather than cut.
- Export: the detailed PDF's 「課程進度」 heading showed 「產生中 undefined/undefined」 (an i18n key was overridden by a function); a test now checks that keys keep the same type across dictionary layers. Exports no longer stall in a background tab.
- Course bot (BUG-004): a course selected by the bot and later dropped in the official system stayed 「已選上」 forever and 「立即執行」 refused with 「所有組都已完成」. Each round now reads the official course list first; dropped courses are marked 「已退選」 (history kept), wait for 「重新排程」 (or are retried automatically with the new 「被退選時自動重新加選」 option), and courses added outside the bot are recognised without sending another add. New `POST /api/seats/bot/sync | reschedule | cancel`; the assistant shows actual enrollment, schedule state, next run, attempts, last result and history, and syncs on open. Read failures show 「無法確認」 and never count as a drop. Saving, rescheduling and cancelling share the bot lock with a running round.
- Admin 選課公告 (FEATURE-001): announcement sources, a scheduled crawler with backoff and logs, change detection with snapshots, structured extraction into pending versions, diff/edit/approve/reject, and rollback; published versions (`registrationPublished/{term}`) override the built-in registration data on the site and in Cloud Run. The crawler only fetches `https://*.yzu.edu.tw` with SSRF protection.
- Security: bot cooldowns are re-checked inside the lock, the crawler also rejects 6to4/Teredo/100::/64/192.88.99.0/24, all responses send `nosniff` and HSTS `includeSubDomains`, CSP `frame-src` is limited to this project, and super-admin requests check token revocation.

## 1.6.1 — 2026-11-24 — Full syllabus refresh with contacts, office hours and textbooks

- Syllabus job now re-fetches every course's syllabus (about 1,600 requests, 45 minutes, 1.5 s apart) instead of only those without weekly content, since syllabi, grading, textbooks and office hours can change. Failed fetches keep the previous data. Job timeout 120 minutes, 1 GiB.
- New parser (`scripts/syllabusParser.js`): per-instructor office, phone, email and office hours (`#Office_hour`), objectives / prerequisites / outline / teaching approach / handout in Chinese and English (`#Table1`, 800 characters each), and assigned textbooks with library links (`#Table8`, library domain only). The course list also records each teacher's profile link (`teacher_links`, yzu.edu.tw only).
- Course dialog: 「課綱摘要」 section, loaded only when opened, with contacts and office hours, teacher profile links, textbooks, objectives, outline and grading. The detailed PDF shows office hours, textbooks and objectives. Past grade distributions are not on the public syllabus page, so they are not available.
- Course bot: the first failure after saving or starting, and every failure on 「立即執行」, now sends a notification (an identical failure from hours earlier used to suppress it).
- Portal sync watermark is kept per account, and successive section swaps are applied in order.

## 1.6.0 — 2026-11-24 — Registration assistant, in-site notifications, catalog schedule, star-map manual

- Export: image and PDF export failed with a ReferenceError (`PAGE_WIDTH` was not imported after the page components were split out). Both work again, including timetables with conflicts (the toast now says the export continues and conflicts are hatched).
- Rooms: the course dialog lists every session's room (「地點」), timetable blocks show the room before the teacher (one-period blocks show the room too, conflict blocks show it after 「衝堂」), and courses already in a worksheet pick up the latest rooms from the catalog instead of the 「地點未定」 saved when they were added.
- Registration assistant (工具 → 選課助手) replaces 「學校登入（餘額）」 and 「選課機器人」: one place for school credentials, tabs shown by permission (school account / auto-enroll / seat tracking), hidden when the user has neither permission. With saved credentials, seat checks connect without a captcha (`POST /api/seats/login/stored`) and expired sessions reconnect automatically (at most every 30 minutes). Auto-enroll groups courses by time conflicts and sections of the same course (pick one, in priority order) instead of manual groups 1–10; server limits raised to 20 groups, 8 per group, 30 courses.
- Successful adds, section switches and drops update the Portal worksheet directly (no extra request to the school); synced on load, when the assistant opens and when a 「選課成功」 notification arrives.
- In-site notifications (`inbox/{uid}/items`, 120-day TTL): every personal notification goes to the bell — read, mark all read, delete (moves to 我的 → 通知記錄, restore or delete permanently). Browser push can be turned on per device by any signed-in user. Email is a new permission (`email`, off by default). Telegram is no longer used for users and removed from the user interface (the admin alert channel stays).
- Admin 資料排程: course list / registration messages every 2–24 h during registration and 1–30 days otherwise, syllabus refresh (re-fetches syllabi without weekly content, up to 500 per run) every 1–30 days, pause all, forced mode with an end time or no end, run now, and the published data and last Cloud Run execution. The seat service triggers two Cloud Run jobs (`yzu-catalog-refresh`, new `yzu-syllabus-refresh`); the weekly Cloud Scheduler job is paused.
- Usage stats redesigned (grouped tiles, 7-day activity and seat-count coverage).
- User manual as an Obsidian-style star map (72 linked notes, search, list view), in the admin console first; the admin chooses whether and which notes users see (`siteConfig/manual`, 工具 → 使用說明書).
- nodemailer 7 → 10 (high-severity advisories); `npm audit` reports 0 vulnerabilities.

## 1.5.0 — 2026-11-24 — Portal bookmarklet on portalfun, bot department lists, 1-minute intervals

- Portal timetable: the timetable lives in a cross-origin portalfun frame (`My_Schedule_XP.aspx`). The bookmarklet no longer grabs the page's layout table on portalx; it opens the frame's page (click again there) and reads each course link's `y/s/id/c` parameters, so terms and sections are exact. It reads every semester in the drop-down (one request per extra semester, 300 ms apart). Verified on a real account: 115-2 (10 courses) and 115-1 (11 courses).
- Portal worksheet can no longer be renamed, deleted or cleared (clear shows 「Portal 課表無法清空」); share-link "overwrite" keeps it; bulk imports skip it.
- Phone: semester picker above the worksheet title and in Search.
- Announcements closed with × go into a bell next to the avatar, where they can be read again or put back on top.
- Seat-query school login: the verification code is filled in automatically from the captcha cookie (manual entry remains as a fallback).
- Course bot: the course-list request now behaves like the browser (opens SelCurr.aspx after login, sends the Referer, follows redirects after POST, verifies the selected department, falls back to "department first, then year"), tries the same department's other divisions (e.g. 甲組 → 乙組) when a section isn't listed, and failure messages include the school's response. New "檢查課程" (read-only check, once a minute), messages shown under each course, "勾選目前工作表的課", remove buttons, unsaved-changes notice; "立即執行" saves first.
- Course bot drop and section switch: the registration system's drop button (`TmpDelCos('DelCos,…')` in 選課清單) sends `CurrMainTrans.aspx?mSelType=DelCos&mUrl=…` — observed on a real account while dropping EEA232 A and adding EEA232 B on 2026-11-24. New "立即退選" (confirmed in the dialog, verified by re-reading the course list) and per-course "換班：先退選" (drops the old section only after the new one is found; adds the old one back if the add fails; stops the bot and alerts if that also fails).
- Course bot results are now decided by re-reading 選課清單 after every add (and before each round), not by the message wording: the real success message is 「完成加選！」 (was reported as a failure), and 「此課程本學期已選過」 means another section of the same course is enrolled (was reported as success). Section switches no longer try to "restore" after a successful add. 檢查課程 reports courses already enrolled and warns when another section blocks the add.
- Minimum interval 1 minute for the course bot, seat watches (admin per-user minimum) and popular-department sync (admin, 1–5 minutes). Cloud Scheduler now fires every minute, but a run only proceeds when someone uses an interval under 5 minutes or 4.5 minutes have passed; otherwise it reads one document and exits (no school requests). Defaults are unchanged.

## 1.4.0 — 2026-11-24 — Course bot and Portal fixes, comments, system operations

- Course bot: the registration system's captcha arrives as a PNG followed by the page's HTML; the decoder now cuts the image at its end marker (every login, login test and course-list read failed before with "unrecognised content at end of stream"). The course-list form now sends every hidden field and the selected value of every drop-down, like yzuCourseBot; a wrong department only skips that course. Failures with a new message are reported by Telegram/email; "立即執行" with no courses explains why; courses can be added by code in the bot dialog.
- Portal timetable: the bookmarklet works on the Portal timetable page itself (`portalx…/IFrameRight.aspx`) and same-origin frames, and fetches every semester in the page's semester drop-down. Cells such as `EEA224(3)` (credits, not section) are matched by weekday and period to the right section. Courses offered to several years no longer look ambiguous. The course-list endpoint returns a readable error instead of HTTP 500.
- Telegram notice for school sign-in success/failure and for the bot login test.
- Desktop profile menu: jelly pop-up that never exceeds the window, sign-out pinned at the bottom.
- Course ratings: written comments (300 characters) and up to three custom tags; anonymous display; the admin can remove comments.
- Approved load reductions S1 (popular departments every 5 minutes, others at least 15), S2 (60 minutes outside registration windows), S4 (keep school sign-ins only for people watching courses or active in 24 hours), S5 (1–5 s spacing between bots) and S6 (skip board writes when seats are unchanged). Each tick now records real metrics (`seatMetrics/ticks`, `seatMetrics/daily`); the admin tab 壓力報告 became 系統運行 with live and 30-day data.
- R39–R50: removed 30 unused strings, export page components split out of the capture code, `--line2` renamed `--line-soft`, Firebase/React vendor chunks (no chunk over 500 KB), README admin section, version-numbered changelog, robots.txt and link previews, Firestore rules tests for the new collections. Not done: R42 (split seatService.js) and R46 (retire /classic) — see the report.

## 1.3.0 — 2026-11-23 — Features F10–F20 and eight more languages

- Ten interface languages (F19): 中文, English, 日本語, Tiếng Việt, हिन्दी, ไทย, Deutsch, Français, Filipino, Bahasa Indonesia. The eight new ones translate the main interface (about 120 strings each); anything not yet translated, and course content, appears in English. Language picker is now a drop-down.
- Timetable colours per category (F10), also used in exported images and PDFs.
- Add to Google Calendar (F11): weekly events in the primary calendar via the `calendar.events` scope, re-export replaces earlier events. `cloud/deploy_seats.sh` enables the Calendar API; the scope must also be added to the OAuth consent screen.
- Course ratings (F13): 1–5 stars plus up to three fixed tags, one per person per course (`courseRatings/{course}/votes/{uid}`), no written comments.
- Feedback (F15): signed-in users send problems or ideas (`feedback`), new 回饋 tab in /admin with status and reply-by-email.
- Keyboard shortcuts (F16): / search, N new worksheet, I import, E image, P PDF, S share, ? help.
- Public anonymous usage statistics (F20, `GET /api/seats/public-stats`, cached 10 minutes).
- Already in the previous release: building map links (F12), "fits my free time" search (F14), story-size image export (F17), semester review (F18).

## 1.2.3 — 2026-11-23 — Portal timetable, approved fixes R1–R38 and features F1–F9

- **Portal timetable (F1)**: pinned, read-only first worksheet in every semester, hideable under 我的 → Portal 課表. Two sources: (A) the registration system's course list (`CosTable.aspx`) read with the course-bot credentials (`POST /api/seats/bot/schedule`, once automatically per device, then on demand); (B) a bookmarklet the user clicks on the Portal timetable page (current term) or grades-history page (past terms) — data comes back in `#portal=`, is matched on the device and saved only after a preview.
- Course bot: per-bot lock (R2), pauses after 3 consecutive captcha failures (R1), verifies each enrolment in the course list (R22), runs only inside registration windows and signs in one round before a window opens (F2, `windowOnly`), "登入測試".
- Server: purge pages through everything (R3), admin overview pages through watches (R4), relogin reminder after an emergency stop ends (R7), single-run tick lock (R8; still one instance because school-login captcha state is in memory), page titles on unexpected portal pages (R21), deadline reminders 24 h and 1 h before course list confirmation (F3, new `deadline` notify kind), enrolment history per department (`seatHistory`, F8).
- Audit log is kept permanently (R16): TTL disabled by `cloud/deploy_seats.sh`, paging (`before=`), search (R31) and CSV download in /admin.
- Admin alert policy (R17): always / paused / quiet hours with chosen levels, for admin Telegram and admin bot/sync emails (`seatConfig/main.alertPolicy`).
- Scheduled announcements (F9, up to 10, start/end) with safe links only to yzu.edu.tw and this site (R6); grants table view (R32) and batch apply (R33); admin polling every 60 s (R34).
- Import: reads only the PDF tail (R5), previews before saving (R25), 10-second undo after replace (R11), replace keeps the Portal timetable. Export: page-by-page PDF (R9), optional English file names (R10), QR code on the code-list page (R30), dark-print hint (R36), story-size image. Short links valid 7 days (`shortLinks`, R12). ICS starts at the first day of classes and skips listed holidays (R26).
- Search: cross-grade courses match any of their years (R13), faster "no clash" filter (R14), filters remembered (R28), "my year" chip (R29), favorites (F6), "fits my free time". Course detail: other sections (F4), enrolment history and full-time estimate (F8), building map links, loading skeleton (R37).
- Credit planner (F5), free time with a friend (F7), semester review. Worksheets can be reordered by dragging (R23), max 30 per semester (R24). Clearer error messages by HTTP status (R15). `/data/**` revalidates on every load (R19). New-version banner (R20). Error boundary around every dialog (R38). Clash blocks were already hatched (R27).
- R18 (custom claims instead of rules reads) was not done: it needs a Cloud Function to keep claims in sync and saves little at current traffic.

## 1.2.2 — 2026-11-23 — Admin console, site announcements and import options

- Image, simple PDF and detailed PDF exports all download the file directly (no more system share sheet on phones); the tool is renamed 「匯出PDF」.
- 「匯入課表」 now asks for the file type (PDF exported here, or a JSON backup) and whether to add the worksheets as new ones (default; existing worksheets are kept) or replace all worksheets of the semester. The paste-based "Import from Portal" tool was removed.
- 找課 has a year (年級) filter.
- The course bot is a single entry under 我的; saving the bot credentials can also keep an encrypted copy on the device (replaces the separate "bot credentials (this device)" item). Added 「登入測試」: signs in to the registration system only, enrols in nothing.
- Admin console tabs: 總覽 (users, service status, school requests per hour, success rates, errors), 公告與維護 (site announcement, maintenance page, site-wide feature switches, emergency stop), 權限設定, 輪詢狀態, 系統紀錄 and 壓力報告 (school and GCP load estimates with load-reduction proposals awaiting approval).
- New `siteConfig/public` Firestore document (public read, super-admin write). The seat service honours the course bot and seat watch switches, and `seatControl/config.emergency` stops every contact with the school systems until resumed.

## 1.2.1 — 2026-11-23 — New UI on the main URL, email alerts, course tracking and A4 export

- The main URL now serves the new UI by default (`DEPLOY_MAIN_UI=classic` switches back); the classic UI stays at /classic and /new001 redirects (301) to /.
- Email alerts from yzu_class@piyou.me via SMTP (`smtp-url` secret, see `cloud/deploy_seats.sh`): seat available, tracking error, school sign-in success/failure, course bot enrolled/failed, and campus-wide sync OK (at most every 6 hours)/failed. 我的 → 通知設定 lets each user turn them on or off and send a test email; kinds the user has no permission for are hidden and never sent.
- 我的 → 課程追蹤: currently watched courses (latest seats, last check and alert), tracking history (start/stop, alerts, errors, school sign-ins; kept in `seatWatches/{uid}.history`, newest 60) and tracking settings (window, shortest interval, limit, channels).
- The course bot can now be granted to any account from the admin permission page (`courseBot` in grants); bot alerts go to the owner's Telegram and email. The watch limit can be set up to 20 courses.
- Image and PDF export are A4 portrait and full bleed, in light or dark. PDF offers 建議 (timetable + course list and plain code list) or 詳細 (plus each course syllabus), following the classic export.
- The desktop tool menu now has "Share worksheet with others" and "Import from Portal" (paste or open a saved Portal timetable/course list page; matched on the device only).
- 資料更新 opens a detailed update log: data generation and fetch times, statistics, and every added, changed and removed course with before/after values.
- Updated the privacy highlights (cloud data encrypted on Google Cloud servers; removed the "admin-only bot" wording).

## 1.2.0 — 2026-11-23 — Admin polling console and audit log

- The admin page now has three tabs: 權限設定, 輪詢狀態 and 系統紀錄.
- 輪詢狀態 shows the last scheduler run, the campus-wide enrollment sync, the course bot and every user's seat watches (courses, interval, last and next check, last seats). Each poller can be paused or resumed, given a new interval (5–60 minutes), or given an end time that can be extended by 1 hour, 1 day or 7 days, set, or cleared.
- 系統紀錄 lists every school sign-in, query and bot run against the course query system (portalfun) and the registration system (isdna1), plus admin changes. Entries keep no passwords, cookies or schedules and expire after 14 days via a Firestore TTL policy (set by `cloud/deploy_seats.sh`).

## 1.1.3 — 2026-11-23 — Course bot (admin only) and campus-wide enrollment sync

- Added an admin-only course bot to the yzu-seats service: the registration-system credentials are encrypted with the server key (AES-256-GCM), the captcha is read by a pure-JavaScript port of the yzuCourseBot CNN (`cloud/captchaOcr.js`, verified against onnxruntime), and course groups ("one of these") are attempted at most every 5 minutes, with Telegram alerts on success, bad credentials or an "abnormal login" pause.
- Each 5-minute tick now also rotates through every department with the admin's school sign-in and writes enrollment counts for all courses to the shared seat board (about 20 departments per tick, a full sweep in about 15 minutes); watched and bot-target departments go first.
- Any department, and so any course, is synced at most once a minute across scheduled sync, watches and manual refresh; within that minute the board's numbers are reused.
- Added the course bot dialog to /new001 for the admin, and updated the privacy highlights accordingly.

## 1.1.2 — 2026-11-23 — /new001 sharing, time filter and admin restyle

- Fixed the welcome-page privacy list wrapping one character per line.
- /new001 and /admin now remember the signed-in device (IndexedDB persistence) until the user signs out; the classic UI keeps tab-only sessions.
- Merged the worksheet rename, duplicate and delete buttons into one "⋯" menu beside the title, and added "Share with others": send a worksheet to a Google account email (the recipient accepts it from a banner) or share a single-sheet link and QR code. New `sheetInvites` Firestore rules and emulator tests.
- Replaced the phone tab bar with a floating, frosted-glass pill whose highlight slides with a jelly bounce.
- Fixed phone image and PDF export: the timetable is now rendered off-screen at desktop width for capture instead of relying on the visible week grid; phones use the system share sheet when available.
- Search matches every space-separated keyword against course names, codes (with or without the class letter), teachers and departments; added a time-slot filter dialog (101–613, whole days or periods, "entirely inside" or "any overlap") and renamed the conflict toggle to 「只要不衝堂」.
- Restyled the admin console in the /new001 ink-and-gold design and added an admin-only "course bot" feature that cannot be granted to other accounts.

## 1.1.1 — 2026-11-04 — 115-2 catalog and registration information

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
