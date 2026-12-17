// test/visual/botHarness.jsx
// 選課機器人畫面的模擬測試（只在 vite dev 使用）：攔截 fetch('/api/seats/...')，用記憶體裡的狀態回應。
// 情境：EEA232 A 曾經選上、之後在學校系統退選；按「同步實際選課狀態」後顯示已退選，按「重新排程」恢復排程。
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/new001/new001.css';
import AssistantDialog from '../../src/new001/Assistant.jsx';
import { I18nProvider } from '../../src/new001/i18n.js';
import { ToastHost } from '../../src/new001/ui.jsx';
import { reconcileEnrollment, rescheduleGroup, scheduleState } from '../../cloud/botLogic.js';

const now = () => new Date().toISOString();
const groups = [
  { id: 'g1', courses: [{ key: 'EEA232_A', deptNo: '311', name: '電子電路實驗（二）' }] },
  { id: 'g2', courses: [{ key: 'CS354_A', deptNo: '304', name: '電腦與網路安全概論' }, { key: 'CS354_B', deptNo: '304', name: '電腦與網路安全概論' }] },
];
const server = {
  enrolled: new Set(['CS354_A']), // 學校系統目前的課程清單（EEA232 A 已被退選）
  bot: {
    credentialsSet: true, accountHint: 's11***', active: false, stopReason: 'completed', term: '115-2', intervalMin: 5, groups,
    doneGroups: ['g1', 'g2'], heldGroups: [], windowOnly: true, rearmOnDrop: false,
    status: {
      EEA232_A: { state: 'selected', message: '完成加選！（已在選課清單中確認）', at: '2026-11-20T04:01:00Z', attempts: 2 },
      CS354_A: { state: 'selected', message: '完成加選！', at: '2026-11-20T04:02:00Z', attempts: 1 },
    },
    history: [{ at: '2026-11-20T04:01:00Z', key: 'EEA232_A', event: 'selected' }, { at: '2026-11-20T04:02:00Z', key: 'CS354_A', event: 'selected' }],
    log: [{ at: '2026-11-20T04:02:00Z', text: '所有組都已完成，機器人停止。' }],
    lastRunAt: '2026-11-20T04:02:00Z', enrollment: null, lastSyncAt: null,
    window: { state: 'closed', start: '2027-02-18T04:00:00Z', end: '2027-03-02T04:00:00Z' }, captchaFails: 0, check: null,
  },
  failNextSync: false,
};
// ?case=waiting：1.9.1 較晚開放的年級（等到 12/18 12:00），工作表上有課可以挑選。
const waiting = new URLSearchParams(window.location.search).get('case') === 'waiting';
if (waiting) {
  Object.assign(server.bot, {
    active: true, stopReason: null, doneGroups: [], status: {}, pausedUntil: '2026-12-18T04:00:00Z', pauseReason: 'out-of-period',
    window: { state: 'open', start: '2026-12-17T04:00:00Z', end: '2026-12-23T04:00:00Z' },
    log: [{ at: '2026-12-17T11:00:00Z', text: '不在此階段的選課時程內。你的年級較晚開放，機器人會在 12/18 12:00 整自動開始加選，在那之前不再登入。' }],
  });
}
const view = () => ({ ...server.bot, scheduleState: scheduleState(server.bot), nextRunAt: server.bot.active ? server.bot.window.start : null });
window.__botServer = server;

const realFetch = window.fetch.bind(window);
window.fetch = async (url, init = {}) => {
  const path = String(url);
  if (!path.startsWith('/api/seats/')) return realFetch(url, init);
  const body = init.body ? JSON.parse(init.body) : {};
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/api/seats/bot' && init.method === 'GET') return json(view());
  if (path === '/api/seats/bot/sync') {
    if (server.failNextSync) {
      server.failNextSync = false;
      server.bot.enrollment = { ...(server.bot.enrollment || {}), lastError: { at: now(), code: 'bot/closed', message: '選課系統目前沒有開放。' } };
      return json({ error: 'bot/closed', message: '選課系統目前沒有開放。' }, 409);
    }
    const applied = reconcileEnrollment(server.bot, server.enrolled, new Date());
    Object.assign(server.bot, { status: applied.status, doneGroups: applied.doneGroups, heldGroups: applied.heldGroups, history: applied.history, lastSyncAt: now(), enrollment: { at: now(), ok: true, keys: applied.enrolledTargets, lastError: null } });
    return json({ ...view(), sync: { changes: applied.changes.length } });
  }
  if (path === '/api/seats/bot/reschedule') {
    const next = rescheduleGroup(server.bot, body.groupId, new Date());
    Object.assign(server.bot, next, server.bot.stopReason === 'completed' ? { active: true, stopReason: null } : {});
    return json(view());
  }
  if (path === '/api/seats/bot/cancel') {
    Object.assign(server.bot, { active: false, stopReason: 'cancelled', groups: [], doneGroups: [], heldGroups: [], status: {} });
    return json(view());
  }
  return json({ error: 'seats/not-found' }, 404);
};

const catalog = [
  { cos_id: 'EEA232', cos_class: 'A', cos_cname: '電子電路實驗（二）', dept_no: '311', times: [] },
  { cos_id: 'CS354', cos_class: 'A', cos_cname: '電腦與網路安全概論', dept_no: '304', times: [] },
  { cos_id: 'CS354', cos_class: 'B', cos_cname: '電腦與網路安全概論', dept_no: '304', times: [] },
  { cos_id: 'CS205', cos_class: 'A', cos_cname: '資料結構', dept_no: '304', times: waiting ? [{ schd_time: '203' }] : [] },
  // waiting：通識和資料結構同一個時段（星期二 3–4 節），用來測退選列的衝堂連動。
  { cos_id: 'GE101', cos_class: 'C', cos_cname: '通識：音樂欣賞', dept_no: '901', times: waiting ? [{ schd_time: '203' }, { schd_time: '204' }] : [] },
];
// waiting：目前工作表是規劃中的課；Portal 課表（已選上）只有 GE101 C。
const planned = waiting ? catalog.slice(3).concat(catalog[0]) : [];
const ws = {
  term: { academicYear: '115', semester: '2' },
  courses: planned, sheets: waiting ? [{ id: 'portal', source: 'portal', courses: [catalog[4]] }] : [], catalog: { courses: catalog },
  catalogByKey: new Map(catalog.map((course) => [`${course.cos_id}_${course.cos_class}`, course])),
  applyPortalChanges: () => 0, loadTermCatalog: async () => catalog,
};
const user = { uid: 'harness', email: 'harness@example.com', getIdToken: async () => 'token' };

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <div className="n1" data-theme="day" style={{ minHeight: '100vh' }}>
      <ToastHost>
        <AssistantDialog user={user} ws={ws} seats={null} canSeat={false} canBot onClose={() => {}} />
      </ToastHost>
    </div>
  </I18nProvider>,
);
