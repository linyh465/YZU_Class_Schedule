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

export const TICKS_PER_HOUR = 12; // Cloud Scheduler 每 5 分鐘一次

const perHour = (intervalMin) => 60 / Math.max(5, Number(intervalMin) || 5);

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

/**
 * 降載方案（尚未套用，等管理員核准）。每項說明對搶課的影響；有追蹤或機器人目標的系所一律維持 5 分鐘。
 * factor：對該部分請求量的倍率（估算用）。
 */
export const SCHOOL_PROPOSALS = [
  {
    id: 'tiered-sync',
    title: '分層同步：熱門系所 5 分鐘、其餘 15 分鐘',
    detail: '有人追蹤或機器人目標的系所維持每 5 分鐘；其他系所改成每 15 分鐘輪一次（看板上的人數最多舊 15 分鐘）。',
    impact: '無。你追蹤與機器人要加選的系所頻率不變。',
    applies: 'sync', factor: 0.4,
  },
  {
    id: 'off-period',
    title: '非選課期間降頻',
    detail: '依「選課時程」判斷：不在任何選課階段時，全校同步改成每 60 分鐘、機器人自動暫停（設定保留，下一階段開始自動恢復）。',
    impact: '無。選課系統關閉時機器人本來就加選不到。',
    applies: 'sync+bots', factor: 0.3,
  },
  {
    id: 'night',
    title: '夜間 01:00–07:00 只同步熱門系所',
    detail: '深夜幾乎沒有人退選，非熱門系所暫停；熱門系所與機器人照常。',
    impact: '無。',
    applies: 'sync', factor: 0.75,
  },
  {
    id: 'keepalive-active-only',
    title: '只替有在追蹤的人保持學校登入',
    detail: '沒有追蹤任何課、且 24 小時沒開網站的登入不再保持，讓它自然逾時（需要時再登入一次）。',
    impact: '無。機器人用選課系統，不用這組登入。',
    applies: 'keepAlive', factor: 0.4,
  },
  {
    id: 'bot-jitter',
    title: '機器人加入隨機間隔與錯峰',
    detail: '每輪在預定時間 ±40 秒內隨機開始，多個機器人錯開，不會同一秒湧入；同一組課加選成功後立即停止該組。',
    impact: '平均間隔不變，只是分散時間點。',
    applies: 'bots', factor: 1,
  },
  {
    id: 'board-diff',
    title: '人數沒變就不寫看板',
    detail: '全校同步只把「人數有變的課」寫回 Firestore，減少寫入與前端下載量（降 GCP 成本，不影響學校）。',
    impact: '無。',
    applies: 'gcp', factor: 1,
  },
];

/** 套用勾選的方案後的估算（不改設定，只算數字）。 */
export function applyProposals(load, chosen) {
  const set = new Set(chosen);
  const factor = (key) => SCHOOL_PROPOSALS
    .filter((proposal) => set.has(proposal.id) && proposal.applies.split('+').includes(key))
    .reduce((product, proposal) => product * proposal.factor, 1);
  const parts = load.parts.map((part) => ({ ...part, perHour: Math.round(part.perHour * factor(part.key)) }));
  const portalfun = parts.filter((part) => part.system === 'portalfun').reduce((sum, part) => sum + part.perHour, 0);
  const isdna1 = parts.filter((part) => part.system === 'isdna1').reduce((sum, part) => sum + part.perHour, 0);
  return { portalfun, isdna1, total: portalfun + isdna1, parts };
}

/**
 * GCP 每月用量粗估（Cloud Run、Firestore、Scheduler）。
 * input: { ticksPerHour, tickSeconds, firestoreReadsPerTick, firestoreWritesPerTick, users }
 */
export function estimateGcp(input) {
  const ticks = (input.ticksPerHour ?? TICKS_PER_HOUR) * 24 * 30;
  const cpuSeconds = ticks * Math.max(1, Number(input.tickSeconds) || 20);
  const reads = ticks * (Number(input.firestoreReadsPerTick) || 60) + (Number(input.users) || 0) * 30 * 40;
  const writes = ticks * (Number(input.firestoreWritesPerTick) || 30) + (Number(input.users) || 0) * 30 * 10;
  return {
    ticks,
    cpuSeconds,
    reads,
    writes,
    // 免費額度：Cloud Run 每月 180,000 vCPU 秒；Firestore 每天 50,000 讀、20,000 寫；Scheduler 3 個工作。
    cpuFreeShare: cpuSeconds / 180_000,
    readsFreeShare: reads / (50_000 * 30),
    writesFreeShare: writes / (20_000 * 30),
  };
}
