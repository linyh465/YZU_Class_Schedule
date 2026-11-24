// shared/loadEstimate.js
// 估算本站對學校系統（portalfun 查詢系統、isdna1 選課系統）與 GCP 的負擔，並比較降載方案。
// 純計算，供 /admin「壓力報告」使用；數字是依程式行為推算的上限，不是學校端實測。

/** 每個動作大約送出的請求數（依 cloud/seatPortal.js、cloud/botPortal.js 的流程）。 */
export const REQUESTS = {
  deptQuery: 3, // 讀查詢頁 → 切換系所 → 送出「全部年級」
  keepAlive: 1, // 讀一次查詢頁
  botLogin: 4, // 登入頁、驗證碼、送出、確認（辨識失敗重試另計）
  botCourse: 2, // 系所課程頁、按下加選
};

export const TICKS_PER_HOUR = 12; // 完整排程平常每 5 分鐘一次（排程每分鐘觸發，但沒有快速需求時只讀一次控制文件就結束）

const perHour = (intervalMin) => 60 / Math.max(1, Number(intervalMin) || 5);

/**
 * 依目前設定估算每小時的請求數。
 * input: { totalDepts, priorityDepts, syncIntervalMin, syncPerTick, syncPaused, watchExtraDepts, sessions, bots: [{ intervalMin, courses, loginEveryRun }] }
 * 回傳 { portalfun, isdna1, total, parts: [{ key, label, perHour }] }。
 */
export function estimateSchoolLoad(input) {
  const totalDepts = Math.max(0, Number(input.totalDepts) || 0);
  const syncPerTick = Math.max(0, Number(input.syncPerTick ?? 20));
  // 全校同步：每輪最多 syncPerTick 個「超過一分鐘沒同步」的系所；系所少時一輪就全部掃完。
  const syncRuns = input.syncPaused ? 0 : perHour(input.syncIntervalMin);
  const deptsPerRun = Math.min(totalDepts || syncPerTick, syncPerTick);
  const sync = syncRuns * deptsPerRun * REQUESTS.deptQuery;
  // 使用者追蹤：同步沒涵蓋到、且一分鐘內沒查過的系所才另外查。
  const watch = Math.max(0, Number(input.watchExtraDepts) || 0) * TICKS_PER_HOUR * REQUESTS.deptQuery;
  // 保持登入：閒置 20 分鐘的登入每 20 分鐘讀一次頁面。
  const keepAlive = Math.max(0, Number(input.sessions) || 0) * 3 * REQUESTS.keepAlive;
  const bots = (input.bots || []).reduce((sum, bot) => {
    const runs = perHour(bot.intervalMin);
    const login = (bot.loginEveryRun ? 1 : 0.25) * REQUESTS.botLogin; // 沿用 cookie 時約四輪重新登入一次
    return sum + runs * (login + Math.max(0, Number(bot.courses) || 0) * REQUESTS.botCourse);
  }, 0);
  const parts = [
    { key: 'sync', label: '全校人數同步', system: 'portalfun', perHour: Math.round(sync) },
    { key: 'watch', label: '使用者追蹤（額外查詢）', system: 'portalfun', perHour: Math.round(watch) },
    { key: 'keepAlive', label: '保持學校登入', system: 'portalfun', perHour: Math.round(keepAlive) },
    { key: 'bots', label: '選課機器人', system: 'isdna1', perHour: Math.round(bots) },
  ];
  const portalfun = parts.filter((part) => part.system === 'portalfun').reduce((sum, part) => sum + part.perHour, 0);
  const isdna1 = parts.filter((part) => part.system === 'isdna1').reduce((sum, part) => sum + part.perHour, 0);
  return { portalfun, isdna1, total: portalfun + isdna1, parts };
}
