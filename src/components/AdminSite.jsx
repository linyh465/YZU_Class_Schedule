// src/components/AdminSite.jsx
// 管理員頁的「總覽」「公告與維護」「壓力報告」三個分頁。
// 總覽與壓力報告讀 /api/seats/admin/*；公告、維護與功能開關寫 Firestore siteConfig/public（rules 限最高管理員）。
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertOctagon, BarChart3, Gauge, Megaphone, Power, RefreshCw, ToggleLeft, Users, Wrench } from 'lucide-react';
import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, updateDoc } from 'firebase/firestore';
import { seatApi } from '../new001/seats.js';
import { KIND_LABEL, formatTime } from './AdminPolling.jsx';
import { MAX_ANNOUNCEMENTS, SITE_FLAGS, isAnnouncementLive, liveAnnouncements, maintenanceActive, saveSiteConfig, useSiteConfig } from '../lib/siteConfig.js';
import { REQUESTS, SCHOOL_PROPOSALS, TICKS_PER_HOUR, applyProposals, estimateGcp, estimateSchoolLoad } from '../../shared/loadEstimate.js';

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

// ---------------- 壓力報告 ----------------

export function PressurePanel({ user, users }) {
  const { overview, error, loading, reload } = useAdminData(user);
  const [chosen, setChosen] = useState(() => new Set(['tiered-sync', 'off-period', 'keepalive-active-only', 'bot-jitter']));
  const load = useMemo(() => {
    if (!overview) return null;
    const bot = overview.bot;
    return estimateSchoolLoad({
      totalDepts: overview.sync.totalDepts || 60,
      syncIntervalMin: overview.sync.intervalMin,
      syncPaused: overview.sync.paused || overview.emergency?.stopped,
      watchExtraDepts: overview.tick?.watchDepts || 0,
      sessions: overview.counts?.sessions || 0,
      bots: bot?.active ? [{ intervalMin: bot.intervalMin, courses: (bot.groups || []).flatMap((group) => group.courses).length, loginEveryRun: false }] : [],
    });
  }, [overview]);
  const after = useMemo(() => (load ? applyProposals(load, [...chosen]) : null), [load, chosen]);
  const gcp = useMemo(() => estimateGcp({
    ticksPerHour: TICKS_PER_HOUR,
    tickSeconds: (overview?.tick?.durationMs || 20_000) / 1000,
    firestoreReadsPerTick: 40 + (overview?.counts?.watchers || 0) * 3,
    firestoreWritesPerTick: 10 + (overview?.tick?.catalogDepts || 0),
    users: users.length,
  }), [overview, users.length]);
  const toggle = (id) => setChosen((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <>
      <div className="admin-toolbar">
        <span className="note" style={{ flex: 1 }}>以下方案都還沒套用。勾選想核准的項目，回覆編號給開發者即可實作；有人追蹤或機器人目標的系所一律維持每 5 分鐘，不會讓你搶不到課。</span>
        <button type="button" className="btn" disabled={loading} onClick={reload}><RefreshCw size={14} />重新整理</button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {!load ? <p className="muted" role="status">讀取中…</p> : (
        <>
          <Card icon={Gauge} title="學校系統壓力（每小時請求數，估算上限）" note={`依目前設定推算：全校同步每 ${overview.sync.intervalMin} 分鐘、每輪最多 20 個系所；保存的學校登入 ${overview.counts?.sessions ?? 0} 組；學校端每次請求間隔至少 1 秒。`}>
            <div className="admin-stats">
              <StatTile value={num(load.portalfun)} label="查詢系統（目前）" />
              <StatTile value={num(after.portalfun)} label="查詢系統（核准後）" tone="ok" />
              <StatTile value={num(load.isdna1)} label="選課系統（目前）" />
              <StatTile value={num(after.isdna1)} label="選課系統（核准後）" tone="ok" />
              <StatTile value={load.total ? `-${Math.round((1 - after.total / load.total) * 100)}%` : '—'} label="總請求量變化" tone="ok" />
            </div>
            <Bars rows={load.parts.flatMap((part) => [
              { label: `${part.label}（目前）`, value: part.perHour },
              { label: `${part.label}（核准後）`, value: after.parts.find((item) => item.key === part.key).perHour, tone: 'ok' },
            ])} unit=" 次/時" />
          </Card>

          <Card icon={Activity} title="降載方案（待核准）">
            <ol className="admin-proposals">
              {SCHOOL_PROPOSALS.map((proposal, index) => (
                <li key={proposal.id}>
                  <label>
                    <input type="checkbox" checked={chosen.has(proposal.id)} onChange={() => toggle(proposal.id)} />
                    <span>
                      <b>S{index + 1}. {proposal.title}</b>
                      <small>{proposal.detail}</small>
                      <small className="ok">搶課影響：{proposal.impact}</small>
                    </span>
                  </label>
                </li>
              ))}
            </ol>
            <p className="note" style={{ margin: 0 }}>已勾選：{[...chosen].map((id) => `S${SCHOOL_PROPOSALS.findIndex((p) => p.id === id) + 1}`).sort().join('、') || '無'}</p>
          </Card>

          <Card icon={BarChart3} title="GCP 用量（每月粗估）" note="Cloud Run 最多 1 個執行個體、閒置時為 0；Cloud Scheduler 每 5 分鐘 1 個工作（免費額度 3 個）。">
            <div className="admin-stats">
              <StatTile value={num(gcp.ticks)} label="排程次數" />
              <StatTile value={pct(gcp.cpuFreeShare)} label="Cloud Run CPU（佔免費額度）" tone={gcp.cpuFreeShare > 0.8 ? 'warn' : ''} />
              <StatTile value={pct(gcp.readsFreeShare)} label="Firestore 讀取（佔免費額度）" tone={gcp.readsFreeShare > 0.8 ? 'warn' : ''} />
              <StatTile value={pct(gcp.writesFreeShare)} label="Firestore 寫入（佔免費額度）" tone={gcp.writesFreeShare > 0.8 ? 'warn' : ''} />
            </div>
            <ol className="admin-proposals plain">
              <li><b>G1. 人數沒變就不寫看板</b><small>全校同步只寫有變動的課，Firestore 寫入約減少 70%，前端下載的看板也變小。</small></li>
              <li><b>G2. 非選課期間 Scheduler 改每 15 分鐘</b><small>選課期間維持 5 分鐘；排程次數與 Cloud Run CPU 約減少 2/3。</small></li>
              <li><b>G3. 系統紀錄合併寫入</b><small>同一輪的同步、追蹤紀錄合成一筆，寫入再減少，保留期限維持 14 天（TTL）。</small></li>
              <li><b>G4. 課程資料加長快取</b><small>courses_*.json 加上版本雜湊與長快取（Hosting CDN），減少重複下載流量。</small></li>
              <li><b>G5. 預算警示</b><small>在 GCP 帳單設定每月 US$5 預算與 50%／90% 通知，異常用量立即知道。</small></li>
            </ol>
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
