// shared/siteConfig.js
// 全站設定（Firestore siteConfig/public）：公告、維護模式與功能開關。
// 前端（首頁、管理員頁）與 Cloud Run 共用同一份整理規則；純邏輯，不碰網路。

export const SITE_CONFIG_PATH = ['siteConfig', 'public'];
export const ANNOUNCEMENT_LEVELS = ['info', 'warn'];
export const MAX_ANNOUNCEMENT = 500;
export const MAX_MAINTENANCE_MESSAGE = 300;

/** 可由管理員全站關閉的功能。預設全部開啟；關閉時首頁隱藏入口，伺服器也停止對應的排程。 */
export const SITE_FLAGS = [
  { key: 'seatWatch', label: '餘額追蹤與學校登入', note: '關閉後首頁隱藏「課程追蹤」「學校登入」，排程不再查詢任何人的追蹤。' },
  { key: 'courseBot', label: '選課機器人', note: '關閉後首頁隱藏選課機器人，排程不再執行任何人的機器人。' },
  { key: 'shareInvite', label: '分享工作表給他人', note: '關閉後隱藏「分享給指定的人」，連結與 QR Code 仍可用。' },
  { key: 'export', label: '圖片與 PDF 匯出', note: '關閉後隱藏「存成圖片」「匯出PDF」（例如匯出功能出錯時暫時關閉）。' },
  { key: 'notify', label: 'Email／推播通知設定', note: '關閉後隱藏「通知設定」入口；已設定的通知仍照常寄送。' },
];

export const MAX_ANNOUNCEMENTS = 10;

export const DEFAULT_SITE_CONFIG = Object.freeze({
  announcements: [],
  maintenance: { enabled: false, message: '', until: null },
  flags: Object.fromEntries(SITE_FLAGS.map(({ key }) => [key, true])),
});

const toMs = (value) => {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value) || 0;
  return Number(value) || 0;
};

const clip = (value, max) => String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);

function normalizeAnnouncement(item, index) {
  const source = item && typeof item === 'object' ? item : {};
  return {
    id: /^[A-Za-z0-9_-]{1,40}$/.test(String(source.id || '')) ? String(source.id) : `a${index + 1}`,
    active: source.active === true,
    level: ANNOUNCEMENT_LEVELS.includes(source.level) ? source.level : 'info',
    text: clip(source.text, MAX_ANNOUNCEMENT),
    start: toMs(source.start) || null,
    end: toMs(source.end ?? source.until) || null,
  };
}

/** 把 Firestore 文件整理成完整的設定（缺的欄位用預設值；不合法的值忽略）。舊版單一公告 announcement 會轉成清單。 */
export function normalizeSiteConfig(data) {
  const maintenance = data?.maintenance || {};
  const flags = data?.flags || {};
  const list = Array.isArray(data?.announcements) ? data.announcements
    : data?.announcement?.text ? [{ ...data.announcement, id: 'legacy' }] : [];
  return {
    announcements: list.slice(0, MAX_ANNOUNCEMENTS).map(normalizeAnnouncement),
    maintenance: {
      enabled: maintenance.enabled === true,
      message: clip(maintenance.message, MAX_MAINTENANCE_MESSAGE),
      until: toMs(maintenance.until) || null,
    },
    flags: Object.fromEntries(SITE_FLAGS.map(({ key }) => [key, flags[key] !== false])),
  };
}

/** 單則公告現在是否顯示：開啟、有內容、在排定的開始與結束時間之間（F9）。 */
export function isAnnouncementLive(item, now = Date.now()) {
  return Boolean(item?.active && item.text && (!item.start || item.start <= now) && (!item.end || item.end > now));
}

/** 目前要顯示的公告（重要的排前面）。 */
export function liveAnnouncements(config, now = Date.now()) {
  return (config?.announcements || []).filter((item) => isAnnouncementLive(item, now))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1));
}

/** 相容舊名稱：有任何公告正在顯示。 */
export function announcementVisible(config, now = Date.now()) {
  return liveAnnouncements(config, now).length > 0;
}

/** 維護模式是否生效：開啟且未過結束時間（結束時間到了自動恢復）。 */
export function maintenanceActive(config, now = Date.now()) {
  const m = config?.maintenance;
  return Boolean(m?.enabled && (!m.until || m.until > now));
}

/** 功能是否開放（未設定時視為開放）。 */
export function siteFlag(config, key) {
  return config?.flags?.[key] !== false;
}

/** 公告的識別碼：使用者關掉後同一則不再顯示；內容改了會重新出現。 */
export function announcementId(item) {
  const text = `${item?.id || ''}|${item?.level || ''}|${item?.text || ''}`;
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return `a${(hash >>> 0).toString(36)}`;
}

const LINK_HOSTS = /(^|\.)(yzu\.edu\.tw|piyou\.me)$/i;

/**
 * 公告文字裡的網址（R6）：只把本站與元智網域的 https 連結變成可點的連結，其餘保持純文字。
 * 回傳 [{ text }, { text, href }, ...]。
 */
export function linkifyAnnouncement(text) {
  const parts = [];
  let last = 0;
  for (const match of String(text || '').matchAll(/https:\/\/[^\s<>"'）)]+/g)) {
    let href = null;
    try { href = LINK_HOSTS.test(new URL(match[0]).hostname) ? match[0] : null; } catch { href = null; }
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push(href ? { text: match[0], href } : { text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < String(text || '').length) parts.push({ text: text.slice(last) });
  return parts;
}
