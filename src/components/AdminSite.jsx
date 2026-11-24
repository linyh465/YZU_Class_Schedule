// src/components/AdminSite.jsx
// 管理員頁的「總覽」「公告與維護」「壓力報告」三個分頁。
// 總覽與壓力報告讀 /api/seats/admin/*；公告、維護與功能開關寫 Firestore siteConfig/public（rules 限最高管理員）。
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertOctagon, BarChart3, Gauge, Megaphone, Power, RefreshCw, ToggleLeft, Users, Wrench } from 'lucide-react';
import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, updateDoc } from 'firebase/firestore';
import { seatApi } from '../new001/seats.js';
import { KIND_LABEL, formatTime } from './AdminPolling.jsx';
import { MAX_ANNOUNCEMENTS, SITE_FLAGS, isAnnouncementLive, liveAnnouncements, maintenanceActive, saveSiteConfig, useSiteConfig } from '../lib/siteConfig.js';
import { REQUESTS, estimateSchoolLoad } from '../../shared/loadEstimate.js';

const DAY = 86_400_000;
const toMs = (value) => {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  return new Date(value).getTime() || 0;
};
const pct = (value) => (value == null || !Number.isFinite(value) ? '—' : `${Math.round(value * 100)}%`);
const num = (value) => (value == null ? '—' : Number(value).toLocaleString('zh-TW'));

function toLocalInput(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (value) => (value ? new Date(value).getTime() || null : null);

function useAdminData(user) {
  const [overview, setOverview] = useState(null);
  const [audit, setAudit] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [o, a] = await Promise.all([
        seatApi(user, 'GET', 'admin/overview'),
        seatApi(user, 'GET', 'admin/audit?limit=300').catch(() => ({ entries: [] })),
      ]);
      setOverview(o);
      setAudit(a.entries || []);
      setError('');
    } catch (e) {
      setError(e.message || '讀取失敗。');
    } finally { setLoading(false); }
  }, [user]);
  useEffect(() => { reload(); }, [reload]);
  return { overview, setOverview, audit, error, loading, reload };
}

function StatTile({ value, label, tone = '' }) {
  return <div className={`admin-stat ${tone}`}><b>{value}</b><span>{label}</span></div>;
}

function Card({ icon: Icon, title, note, right = null, children, tone = '' }) {
  return (
    <section className={`admin-card ${tone}`}>
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Icon size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">{title}</div>
          {note && <div className="note">{note}</div>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** 一組水平長條（數值相對最大值）。 */
function Bars({ rows, unit = '' }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="admin-bars">
      {rows.map((row) => (
        <div key={row.label} className="admin-bar">
          <span className="admin-bar-label">{row.label}</span>
          <span className="admin-bar-track"><i className={row.tone || ''} style={{ width: `${(row.value / max) * 100}%` }} /></span>
          <span className="admin-bar-value">{num(row.value)}{unit}</span>
        </div>
      ))}
    </div>
  );
}

/** 估算一筆系統紀錄對學校送出的請求數。 */
function auditRequests(entry) {
  if (entry.kind === 'catalog-sync' || entry.kind === 'watch-query') return (entry.count || entry.depts?.length || 0) * REQUESTS.deptQuery;
  if (entry.kind === 'refresh') return (entry.count || entry.depts?.length || 1) * REQUESTS.deptQuery;
  if (entry.kind === 'bot-run') return (entry.count || 0) * REQUESTS.botLogin + (entry.courses?.length || 0) * REQUESTS.botCourse;
  if (entry.kind === 'bot-test') return REQUESTS.botLogin;
  if (entry.kind === 'portal-login') return 3;
  return 0;
}

// ---------------- 總覽 ----------------

export function OverviewPanel({ user, users, grants }) {
  const { overview, audit, error, loading, reload } = useAdminData(user);
  const now = Date.now();
  const people = useMemo(() => {
    const seen = users.map((item) => toMs(item.lastSeenAt));
    return {
      total: users.length,
      day: seen.filter((ms) => ms && now - ms < DAY).length,
      week: seen.filter((ms) => ms && now - ms < 7 * DAY).length,
      month: seen.filter((ms) => ms && now - ms < 30 * DAY).length,
    };
  }, [users, now]);
  const grantStats = useMemo(() => {
    const own = (grants || []).filter((grant) => grant.key !== '_all');
    return {
      custom: own.length,
      bot: own.filter((grant) => grant.courseBot === true).length,
      watch: own.filter((grant) => grant.seatWatch?.enabled).length,
      blocked: own.filter((grant) => grant.sync === false || grant.schedule === false).length,
    };
  }, [grants]);

  const last24 = useMemo(() => audit.filter((entry) => now - toMs(entry.at) < DAY), [audit, now]);
  const bySystem = useMemo(() => ['portalfun', 'isdna1', 'yzu'].map((system) => {
    const list = last24.filter((entry) => entry.system === system);
    const ok = list.filter((entry) => entry.ok !== false).length;
    return { system, total: list.length, ok, rate: list.length ? ok / list.length : null };
  }), [last24]);
  const hourly = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, i) => ({ hour: i, value: 0 }));
    for (const entry of last24) {
      const ago = Math.floor((now - toMs(entry.at)) / 3_600_000);
      if (ago >= 0 && ago < 24) buckets[23 - ago].value += auditRequests(entry);
    }
    return buckets;
  }, [last24, now]);
  const errors = useMemo(() => {
    const counts = new Map();
    for (const entry of last24.filter((item) => item.ok === false)) counts.set(entry.code || entry.kind, (counts.get(entry.code || entry.kind) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value, tone: 'bad' }));
  }, [last24]);
  const kinds = useMemo(() => {
    const counts = new Map();
    for (const entry of last24) counts.set(entry.kind, (counts.get(entry.kind) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label: KIND_LABEL[label] || label, value }));
  }, [last24]);
  const requests24 = hourly.reduce((sum, bucket) => sum + bucket.value, 0);
  const peak = Math.max(0, ...hourly.map((bucket) => bucket.value));
  const counts = overview?.counts || {};
  const systemLabel = { portalfun: '查詢系統', isdna1: '選課系統', yzu: '本站' };

  return (
    <>
      <div className="admin-toolbar">
        <span className="note" style={{ flex: 1 }}>資料來源：使用者名錄、權限、/api/seats/admin（系統紀錄永久保存，這裡統計最近 24 小時）。</span>
        <button type="button" className="btn" disabled={loading} onClick={reload}><RefreshCw size={14} />重新整理</button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {overview?.emergency?.stopped && <div className="banner" role="alert">緊急停止中（{formatTime(overview.emergency.at)}・{overview.emergency.by}）{overview.emergency.reason ? `：${overview.emergency.reason}` : ''}</div>}

      <Card icon={Users} title="使用者" note="依「最後開啟網站」時間統計（登入過的 Google 帳號）。">
        <div className="admin-stats">
          <StatTile value={num(people.total)} label="登入過" />
          <StatTile value={num(people.day)} label="24 小時內" />
          <StatTile value={num(people.week)} label="7 天內" />
          <StatTile value={num(people.month)} label="30 天內" />
          <StatTile value={num(grantStats.custom)} label="個別權限" />
          <StatTile value={num(grantStats.bot)} label="開放機器人" />
          <StatTile value={num(grantStats.blocked)} label="停用同步／課表" tone={grantStats.blocked ? 'warn' : ''} />
        </div>
      </Card>

      <Card icon={Activity} title="服務狀態" note={overview?.tick ? `最後一輪排程 ${formatTime(overview.tick.at)}，耗時 ${((overview.tick.durationMs || 0) / 1000).toFixed(1)} 秒` : '尚無排程紀錄'}>
        <div className="admin-stats">
          <StatTile value={num(counts.sessions)} label="保存的學校登入" />
          <StatTile value={num(counts.watchers)} label="追蹤中的使用者" />
          <StatTile value={num(counts.watchedCourses)} label="追蹤的課程" />
          <StatTile value={`${num(counts.activeBots)} / ${num(counts.totalBots)}`} label="執行中／全部機器人" />
          <StatTile value={overview ? `${overview.sync.syncedDepts}/${overview.sync.totalDepts}` : '—'} label="已同步系所" />
          <StatTile value={overview?.tick ? num(overview.tick.notified) : '—'} label="上一輪通知" />
        </div>
      </Card>

      <Card icon={BarChart3} title="對學校系統的請求（估算）" note={`最近 24 小時約 ${num(requests24)} 次，尖峰每小時 ${num(peak)} 次（依系統紀錄推算：每個系所查詢 ${REQUESTS.deptQuery} 次、每次機器人登入 ${REQUESTS.botLogin} 次）。`}>
        <div className="admin-spark" aria-label="每小時請求數">
          {hourly.map((bucket) => (
            <span key={bucket.hour} title={`${23 - bucket.hour} 小時前：${bucket.value} 次`} style={{ height: `${peak ? Math.max(2, (bucket.value / peak) * 100) : 2}%` }} />
          ))}
        </div>
        <div className="admin-spark-axis note"><span>24 小時前</span><span>現在</span></div>
        <div className="admin-stats">
          {bySystem.map((row) => (
            <StatTile key={row.system} value={pct(row.rate)} label={`${systemLabel[row.system]}成功率（${row.total} 筆）`} tone={row.rate != null && row.rate < 0.9 ? 'warn' : ''} />
          ))}
        </div>
      </Card>

      <div className="admin-grid2">
        <Card icon={Gauge} title="24 小時內的動作">
          {kinds.length ? <Bars rows={kinds} unit=" 筆" /> : <p className="note">沒有紀錄。</p>}
        </Card>
        <Card icon={AlertOctagon} title="最常見的錯誤">
          {errors.length ? <Bars rows={errors} unit=" 次" /> : <p className="note">24 小時內沒有錯誤。</p>}
        </Card>
      </div>
    </>
  );
}

// ---------------- 公告與維護 ----------------

export function SitePanel({ db, user }) {
  const { config, loaded } = useSiteConfig(db);
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState({ text: '', error: false });
  const [busy, setBusy] = useState(false);
  const { overview, setOverview, error, reload } = useAdminData(user);
  const [reason, setReason] = useState('');
  const [alsoMaintenance, setAlsoMaintenance] = useState(true);

  useEffect(() => { if (loaded && !form) setForm(structuredClone(config)); }, [loaded, config, form]);
  const dirty = form && JSON.stringify(form) !== JSON.stringify(config);
  const set = (path, value) => setForm((previous) => {
    const next = structuredClone(previous);
    let target = next;
    for (const key of path.slice(0, -1)) target = target[key];
    target[path.at(-1)] = value;
    return next;
  });

  const save = async (next = form, note = '已儲存，所有人的網頁會立即更新。') => {
    setBusy(true);
    setMessage({ text: '', error: false });
    try {
      await saveSiteConfig(db, next, user.email);
      setForm(structuredClone(next));
      setMessage({ text: note, error: false });
      return true;
    } catch (e) {
      setMessage({ text: e.message || '儲存失敗。', error: true });
      return false;
    } finally { setBusy(false); }
  };

  const emergency = async (stop) => {
    if (stop && !window.confirm('確定要緊急停止？所有對學校系統的連線（機器人、同步、追蹤、保持登入、使用者手動查詢）會立刻暫停。')) return;
    setBusy(true);
    try {
      setOverview(await seatApi(user, 'POST', 'admin/emergency', { stop, reason }));
      if (form) {
        const next = structuredClone(form);
        if (stop && alsoMaintenance) { next.maintenance.enabled = true; if (!next.maintenance.message) next.maintenance.message = reason || '系統緊急維護中，請稍後再回來。'; }
        if (!stop && config.maintenance.enabled) next.maintenance.enabled = false;
        if (JSON.stringify(next) !== JSON.stringify(config)) await save(next, stop ? '已緊急停止並開啟維護頁。' : '已恢復排程並關閉維護頁。');
      }
      setReason('');
    } catch (e) {
      setMessage({ text: e.message || '操作失敗。', error: true });
    } finally { setBusy(false); }
  };

  if (!form) return <p className="muted" role="status">讀取中…</p>;
  const stopped = Boolean(overview?.emergency?.stopped);
  return (
    <>
      <Card icon={Power} tone={stopped ? 'danger' : ''} title="緊急停止"
        note="一鍵暫停所有對學校系統的連線：選課機器人、全校同步、使用者追蹤、保持登入與手動查詢。課表、匯出等本站功能不受影響。"
        right={<span className={`poll-state ${stopped ? 'warn' : 'ok'}`}>{overview ? (stopped ? '已停止' : '運作中') : '—'}</span>}>
        {error && <div className="alert" role="alert">{error}</div>}
        {stopped && <p className="note warn" style={{ margin: 0 }}>停止於 {formatTime(overview.emergency.at)}・{overview.emergency.by}{overview.emergency.reason ? `：${overview.emergency.reason}` : ''}。期間學校登入可能逾時，恢復後使用者需重新登入。</p>}
        <div className="admin-row-actions">
          <input className="field" style={{ flex: '1 1 260px' }} maxLength={200} placeholder="原因（會寫進系統紀錄與 Telegram）" value={reason} onChange={(e) => setReason(e.target.value)} />
          {!stopped && (
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={alsoMaintenance} onChange={(e) => setAlsoMaintenance(e.target.checked)} /><span className="note">同時開啟維護頁</span></label>
          )}
          {stopped
            ? <button type="button" className="btn primary" disabled={busy} onClick={() => emergency(false)}>恢復運作</button>
            : <button type="button" className="btn danger" disabled={busy || !overview} onClick={() => emergency(true)}><Power size={14} />緊急停止</button>}
          <button type="button" className="btn ghost sm" onClick={reload}><RefreshCw size={13} /></button>
        </div>
      </Card>

      <Card icon={Megaphone} title="公告排程" note={`最多 ${MAX_ANNOUNCEMENTS} 則；每則可設開始與結束時間，時間到自動上下架。使用者可以關掉，內容改了會重新出現。`}
        right={<span className={`poll-state ${liveAnnouncements(form).length ? 'ok' : ''}`}>{liveAnnouncements(form).length ? `${liveAnnouncements(form).length} 則顯示中` : '未顯示'}</span>}>
        {form.announcements.map((item, index) => {
          const live = isAnnouncementLive(item);
          const state = !item.active ? '關閉' : live ? '顯示中' : item.start && item.start > Date.now() ? '排程中' : '已結束';
          return (
            <div key={item.id} className="announce-edit">
              <div className="admin-row-actions">
                <b className="mono">#{index + 1}</b>
                <span className={`poll-state ${live ? 'ok' : ''}`}>{state}</span>
                <div className="seg" role="group" aria-label="公告開關">
                  <button type="button" aria-pressed={item.active} onClick={() => set(['announcements', index, 'active'], true)}>開</button>
                  <button type="button" aria-pressed={!item.active} onClick={() => set(['announcements', index, 'active'], false)}>關</button>
                </div>
                <div className="seg" role="group" aria-label="公告樣式">
                  <button type="button" aria-pressed={item.level === 'info'} onClick={() => set(['announcements', index, 'level'], 'info')}>一般</button>
                  <button type="button" aria-pressed={item.level === 'warn'} onClick={() => set(['announcements', index, 'level'], 'warn')}>重要</button>
                </div>
                <span style={{ flex: 1 }} />
                <button type="button" className="btn ghost sm danger" onClick={() => setForm((previous) => ({ ...previous, announcements: previous.announcements.filter((_, i) => i !== index) }))}>刪除</button>
              </div>
              <div className="admin-row-actions">
                <label className="row" style={{ gap: 6 }}><span className="note">開始</span>
                  <input className="field" type="datetime-local" value={toLocalInput(item.start)} onChange={(e) => set(['announcements', index, 'start'], fromLocalInput(e.target.value))} />
                </label>
                <label className="row" style={{ gap: 6 }}><span className="note">結束</span>
                  <input className="field" type="datetime-local" value={toLocalInput(item.end)} onChange={(e) => set(['announcements', index, 'end'], fromLocalInput(e.target.value))} />
                </label>
              </div>
              <textarea className="field" rows={2} maxLength={500} placeholder="例如：第三階段選課 2/19 12:00 開始。https://www.yzu.edu.tw/ 的連結可以點。" value={item.text}
                onChange={(e) => set(['announcements', index, 'text'], e.target.value)} />
              <div className="note" style={{ textAlign: 'right' }}>{item.text.length}/500・只有 yzu.edu.tw 與本站的 https 連結會變成可點的連結</div>
            </div>
          );
        })}
        <button type="button" className="btn" disabled={form.announcements.length >= MAX_ANNOUNCEMENTS}
          onClick={() => setForm((previous) => ({ ...previous, announcements: [...previous.announcements, { id: `a${Date.now().toString(36)}`, active: true, level: 'info', text: '', start: null, end: null }] }))}>新增公告</button>
      </Card>

      <Card icon={Wrench} title="維護模式" note="開啟後一般使用者只看到維護頁（你仍可使用網站）；到了結束時間自動恢復。"
        right={<span className={`poll-state ${maintenanceActive(form) ? 'warn' : 'ok'}`}>{maintenanceActive(form) ? '維護中' : '正常'}</span>}>
        <div className="admin-row-actions">
          <div className="seg" role="group" aria-label="維護模式">
            <button type="button" aria-pressed={form.maintenance.enabled} onClick={() => set(['maintenance', 'enabled'], true)}>開</button>
            <button type="button" aria-pressed={!form.maintenance.enabled} onClick={() => set(['maintenance', 'enabled'], false)}>關</button>
          </div>
          <label className="row" style={{ gap: 6 }}><span className="note">預計恢復</span>
            <input className="field" type="datetime-local" value={toLocalInput(form.maintenance.until)} onChange={(e) => set(['maintenance', 'until'], fromLocalInput(e.target.value))} />
          </label>
        </div>
        <textarea className="field" rows={2} maxLength={300} placeholder="留空時顯示預設訊息" value={form.maintenance.message} onChange={(e) => set(['maintenance', 'message'], e.target.value)} />
      </Card>

      <Card icon={ToggleLeft} title="功能開關（全站）" note="關閉的功能所有人都看不到入口；餘額追蹤與機器人關閉時，伺服器排程也會停止對應的工作。個別帳號的權限在「權限設定」。">
        <div className="admin-features">
          {SITE_FLAGS.map(({ key, label, note }) => (
            <div key={key} className="admin-feature" title={note}>
              <span>{label}<small className="note" style={{ display: 'block', fontSize: 12 }}>{note}</small></span>
              <div className="seg" role="group" aria-label={label}>
                <button type="button" aria-pressed={form.flags[key]} onClick={() => set(['flags', key], true)}>開</button>
                <button type="button" aria-pressed={!form.flags[key]} onClick={() => set(['flags', key], false)}>關</button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="admin-row-actions admin-sticky">
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => save()}>儲存公告、維護與功能開關</button>
        <button type="button" className="btn" disabled={busy || !dirty} onClick={() => { setForm(structuredClone(config)); setMessage({ text: '', error: false }); }}>還原</button>
        {message.text && <span role={message.error ? 'alert' : 'status'} className={`note ${message.error ? 'warn' : ''}`}>{message.text}</span>}
      </div>
    </>
  );
}

// ---------------- 系統運行（原壓力報告；降載方案 S1、S2、S4、S5、S6 已套用） ----------------

const WINDOW_LABEL = { open: '選課開放中', soon: '即將開放', closed: '非選課期間', unknown: '沒有選課時程資料' };
const POLICIES = [
  ['S1', '分層同步', '有人追蹤或機器人目標的系所每 5 分鐘（可在「輪詢」調成 1–5 分鐘），其他依設定（至少 15 分鐘）'],
  ['S2', '非選課期間降頻', '不在任何選課時段時全校同步每 60 分鐘；機器人只在開放時段執行'],
  ['S4', '只替活躍的人保持登入', '沒追蹤課且 24 小時沒用網站的學校登入不再保持（管理員除外）'],
  ['S5', '機器人錯峰', '多個機器人之間隨機間隔 1–5 秒'],
  ['S6', '人數沒變不寫看板', '同一系所人數沒變、30 分鐘內寫過就略過寫入'],
];

/** 一排細長條（每輪一根），滑過顯示數值。 */
function Spark({ values, labels, unit = '', tone = '' }) {
  const max = Math.max(1, ...values);
  return (
    <div className={`admin-spark ${tone}`} aria-label={`最近 ${values.length} 輪`}>
      {values.map((value, index) => (
        <span key={index} title={`${labels[index]}：${num(value)}${unit}`} style={{ height: `${Math.max(2, (value / max) * 100)}%` }} />
      ))}
    </div>
  );
}

export function SystemPanel({ user, users }) {
  const { overview, error, loading, reload } = useAdminData(user);
  useEffect(() => {
    // 頁面開著時每 60 秒更新一次（與輪詢狀態相同）。
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  const ticks = useMemo(() => overview?.metrics?.ticks || [], [overview]);
  const daily = overview?.metrics?.daily || [];
  const nowMs = Date.now();
  const last24 = ticks.filter((tick) => nowMs - tick.t * 1000 < DAY);
  const lastHour = ticks.filter((tick) => nowMs - tick.t * 1000 < 3_600_000);
  const sum = (list, key) => list.reduce((total, tick) => total + (Number(tick[key]) || 0), 0);
  const avg = (list, key) => (list.length ? sum(list, key) / list.length : 0);
  const labels = last24.map((tick) => formatTime(new Date(tick.t * 1000).toISOString()));
  const monthDays = daily.filter((row) => row.day.slice(0, 7) === new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()).slice(0, 7));
  const cpuSeconds = monthDays.reduce((total, row) => total + (row.durationMs || 0), 0) / 1000;
  const load = overview?.load;
  const limitNow = overview && load ? estimateSchoolLoad({
    totalDepts: overview.sync.totalDepts || 60,
    syncIntervalMin: load.othersMin,
    syncPaused: overview.sync.paused || overview.emergency?.stopped,
    watchExtraDepts: overview.tick?.watchDepts || 0,
    sessions: overview.counts?.sessions || 0,
    bots: overview.bot?.active ? [{ intervalMin: overview.bot.intervalMin, courses: (overview.bot.groups || []).flatMap((group) => group.courses).length }] : [],
  }) : null;
  const busiest = useMemo(() => {
    const hours = Array.from({ length: 24 }, () => 0);
    for (const tick of ticks) hours[Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', hour12: false }).format(new Date(tick.t * 1000))) % 24] += tick.r;
    return hours;
  }, [ticks]);

  return (
    <>
      <div className="admin-toolbar">
        <span className="note" style={{ flex: 1 }}>每輪完整排程（平常每 5 分鐘；有人設 5 分鐘以下的間隔時每分鐘）都會記錄實際的同步、追蹤、保持登入與機器人次數；請求數依每個動作送出的請求估計。頁面開著時每分鐘更新。</span>
        <button type="button" className="btn" disabled={loading} onClick={reload}><RefreshCw size={14} />重新整理</button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {!overview ? <p className="muted" role="status">讀取中…</p> : (
        <>
          <Card icon={Gauge} title="目前的運行模式" note={load?.nextWindow ? `下一個選課時段：${formatTime(load.nextWindow.start)}${load.nextWindow.end ? ` – ${formatTime(load.nextWindow.end)}` : ''}` : '目前學期沒有選課時程資料'}
            right={<span className={`poll-state ${load?.window === 'open' ? 'ok' : ''}`}>{WINDOW_LABEL[load?.window] || '—'}</span>}>
            <div className="admin-stats">
              <StatTile value={`${load?.priorityMin ?? '—'} 分`} label="熱門系所同步間隔" />
              <StatTile value={`${load?.othersMin ?? '—'} 分`} label="其他系所同步間隔" />
              <StatTile value={overview.sync.paused ? '暫停' : '運作中'} label="全校同步" tone={overview.sync.paused ? 'warn' : 'ok'} />
              <StatTile value={overview.emergency?.stopped ? '已停止' : '正常'} label="緊急停止" tone={overview.emergency?.stopped ? 'warn' : 'ok'} />
            </div>
            <ul className="policy-list">
              {POLICIES.map(([id, title, note]) => <li key={id}><b className="mono">{id}</b><span><b>{title}</b><small>{note}</small></span><span className="poll-state ok">已套用</span></li>)}
            </ul>
          </Card>

          <Card icon={Activity} title="最近 24 小時（實際資料）" note={last24.length ? `共 ${last24.length} 輪排程；最後一輪 ${formatTime(new Date(last24.at(-1).t * 1000).toISOString())}` : '部署這一版之後才開始記錄；幾輪排程後就會有資料。'}>
            <div className="admin-stats">
              <StatTile value={num(sum(last24, 'r'))} label="對學校的請求（估計）" />
              <StatTile value={num(sum(lastHour, 'r'))} label="最近 1 小時請求" />
              <StatTile value={num(sum(last24, 'c'))} label="全校同步的系所次數" />
              <StatTile value={num(sum(last24, 'w'))} label="追蹤額外查詢" />
              <StatTile value={num(sum(last24, 'k'))} label="保持登入" />
              <StatTile value={num(sum(last24, 'b'))} label="機器人執行" />
              <StatTile value={num(sum(last24, 'n'))} label="有名額通知" />
              <StatTile value={`${(avg(last24, 'd') / 1000).toFixed(1)} 秒`} label="每輪平均耗時" tone={avg(last24, 'd') > 60_000 ? 'warn' : ''} />
            </div>
            {last24.length > 1 && (
              <>
                <div className="label">每輪請求數</div>
                <Spark values={last24.map((tick) => tick.r)} labels={labels} unit=" 次" />
                <div className="label">每輪耗時</div>
                <Spark values={last24.map((tick) => Math.round(tick.d / 100) / 10)} labels={labels} unit=" 秒" tone="ok" />
                <div className="admin-spark-axis note"><span>24 小時前</span><span>現在</span></div>
              </>
            )}
          </Card>

          <div className="admin-grid2">
            <Card icon={BarChart3} title="各時段的請求量（台北時間）" note="依最近 24 小時的排程累計">
              <Bars rows={busiest.map((value, hour) => ({ label: `${String(hour).padStart(2, '0')}:00`, value })).filter((row) => row.value)} unit=" 次" />
              {!busiest.some(Boolean) && <p className="note">還沒有資料。</p>}
            </Card>
            <Card icon={BarChart3} title="每日統計（最近 30 天）">
              {daily.length ? (
                <table className="credit-table">
                  <thead><tr><th>日期</th><th>排程</th><th>請求</th><th>同步系所</th><th>機器人</th><th>通知</th></tr></thead>
                  <tbody>
                    {[...daily].reverse().map((row) => (
                      <tr key={row.day}><td className="mono">{row.day.slice(5)}</td><td>{num(row.ticks)}</td><td>{num(row.requests)}</td><td>{num(row.catalogDepts)}</td><td>{num(row.bots)}</td><td>{num(row.notified)}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="note">還沒有資料。</p>}
            </Card>
          </div>

          <Card icon={Gauge} title="資源用量" note="Cloud Run 依實際排程耗時計算；Firestore 依排程次數與使用者人數估計。">
            <div className="admin-stats">
              <StatTile value={`${num(Math.round(cpuSeconds))} 秒`} label="本月排程 CPU（實際）" />
              <StatTile value={pct(cpuSeconds / 180_000)} label="佔 Cloud Run 免費額度" tone={cpuSeconds / 180_000 > 0.8 ? 'warn' : ''} />
              <StatTile value={num(limitNow?.portalfun)} label="查詢系統上限（每小時，估計）" />
              <StatTile value={num(limitNow?.isdna1)} label="選課系統上限（每小時，估計）" />
              <StatTile value={num(users.length)} label="登入過的帳號" />
            </div>
          </Card>
        </>
      )}
    </>
  );
}

// ---------------- 回饋（F15） ----------------

const FEEDBACK_KIND = { bug: '問題回報', idea: '功能建議', data: '課程資料有誤', other: '其他' };
const FEEDBACK_STATUS = [['new', '新的'], ['doing', '處理中'], ['done', '已完成']];

export function FeedbackPanel({ db }) {
  const [items, setItems] = useState(null);
  const [filter, setFilter] = useState('open');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'feedback'), orderBy('createdAt', 'desc'), limit(300)));
      setItems(snap.docs.map((item) => ({ id: item.id, ...item.data() })));
      setError('');
    } catch (e) { setError(e.message || '讀取失敗。請確認 firestore.rules 已部署。'); }
  }, [db]);
  useEffect(() => { load(); }, [load]);
  const setStatus = async (id, status) => {
    await updateDoc(doc(db, 'feedback', id), { status });
    setItems((list) => list.map((item) => (item.id === id ? { ...item, status } : item)));
  };
  const remove = async (id) => {
    if (!window.confirm('刪除這則回饋？刪除後無法復原。')) return;
    await deleteDoc(doc(db, 'feedback', id));
    setItems((list) => list.filter((item) => item.id !== id));
  };
  const shown = (items || []).filter((item) => (filter === 'open' ? item.status !== 'done' : filter === 'all' ? true : item.status === filter));
  return (
    <>
      <div className="admin-toolbar">
        <div className="seg" role="group" aria-label="篩選">
          {[['open', '未完成'], ['done', '已完成'], ['all', '全部']].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </div>
        <span className="note" style={{ flex: 1 }}>{items ? `共 ${items.length} 則，未完成 ${items.filter((item) => item.status !== 'done').length} 則` : ''}</span>
        <button type="button" className="btn" onClick={load}><RefreshCw size={14} />重新整理</button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {!items && !error && <p className="muted" role="status">讀取中…</p>}
      {items && !shown.length && <p className="note">沒有回饋。</p>}
      <ul className="admin-list">
        {shown.map((item) => (
          <li key={item.id} className="admin-card">
            <div className="admin-card-head">
              <span className={`poll-state ${item.status === 'done' ? 'ok' : item.status === 'new' ? 'warn' : ''}`}>{FEEDBACK_STATUS.find(([key]) => key === item.status)?.[1] || item.status}</span>
              <b>{FEEDBACK_KIND[item.kind] || item.kind}</b>
              <span className="note">{item.email}・{item.createdAt?.toDate?.().toLocaleString('zh-TW') || ''}・{item.lang}・{item.page}</span>
            </div>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{item.text}</p>
            <div className="admin-row-actions">
              <div className="seg" role="group" aria-label="狀態">
                {FEEDBACK_STATUS.map(([key, label]) => <button key={key} type="button" aria-pressed={item.status === key} onClick={() => setStatus(item.id, key)}>{label}</button>)}
              </div>
              <a className="btn ghost sm" href={`mailto:${item.email}?subject=${encodeURIComponent('YZU Classes 回饋')}`}>回信</a>
              <button type="button" className="btn ghost sm danger" onClick={() => remove(item.id)}>刪除</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
