// src/components/AdminPolling.jsx
// 權限頁的「輪詢狀態」與「系統紀錄」：透過 /api/seats/admin/*（只有最高管理員可用）讀取與控制。
import React, { useCallback, useEffect, useState } from 'react';
import { INTERVAL_CHOICES } from '../../shared/permissionRules.js';
import { Bot, Pause, Play, RefreshCw, School, Timer, Users } from 'lucide-react';
import { seatApi } from '../new001/seats.js';

// 最短 1 分鐘（全校同步的「其他系所」至少 5 分鐘）。
const INTERVALS = INTERVAL_CHOICES;
const EXTENDS = [[60, '+1 小時'], [1440, '+1 天'], [10080, '+7 天']];
const SYSTEM_LABEL = { portalfun: '全校課程查詢系統', isdna1: '選課系統', yzu: '本站' };
export const KIND_LABEL = {
  'portal-login': '登入查詢系統',
  'portal-logout': '登出查詢系統',
  refresh: '手動查詢人數',
  'catalog-sync': '全校人數同步',
  'watch-query': '追蹤課程查詢',
  'bot-run': '選課機器人執行',
  'bot-credentials': '選課機器人帳密',
  'bot-test': '選課機器人登入測試',
  'bot-schedule': '讀取選課清單（Portal 課表）',
  'bot-prelogin': '選課開放前先登入',
  'deadline-reminder': '選課截止提醒',
  'admin-change': '管理員調整輪詢',
  'catalog-run': '課程資料抓取',
};
const TARGET_LABEL = { sync: '全校人數同步', bot: '選課機器人', watch: '使用者追蹤', emergency: '緊急停止', catalog: '課程資料排程', courses: '全校課程', syllabi: '課綱', manual: '使用說明書' };
const ACTION_LABEL = { save: '儲存設定', stop: '停止', pause: '暫停', resume: '繼續', interval: '改間隔', extend: '延長', until: '設定結束時間', saved: '更新', deleted: '刪除' };

export function formatTime(value, withDate = true) {
  if (!value) return '—';
  const date = new Date(value);
  return date.toLocaleString('zh-TW', withDate
    ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function toLocalInput(value) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const expired = (value) => Boolean(value) && new Date(value) <= new Date();

/** 一個輪詢項目：狀態、間隔、結束時間與控制按鈕。 */
function PollerCard({ icon: Icon, title, subtitle, state, rows, paused, intervalMin, until, busy, onAction, children, canControl = true, minInterval = 1 }) {
  const [draft, setDraft] = useState(toLocalInput(until));
  useEffect(() => { setDraft(toLocalInput(until)); }, [until]);
  return (
    <section className="admin-card poller">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Icon size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">{title}</div>
          {subtitle && <div className="note">{subtitle}</div>}
        </div>
        <span className={`poll-state ${state.tone}`}>{state.label}</span>
      </div>
      <dl className="poll-facts">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {children}
      {canControl && (
        <div className="poll-controls">
          <button type="button" className="btn" disabled={busy} onClick={() => onAction({ action: paused ? 'resume' : 'pause' })}>
            {paused ? <><Play size={14} />繼續</> : <><Pause size={14} />暫停</>}
          </button>
          <label className="admin-inline">
            <span>每</span>
            <select className="field sm" value={intervalMin} disabled={busy} onChange={(e) => onAction({ action: 'interval', intervalMin: Number(e.target.value) })}>
              {INTERVALS.filter((n) => n >= minInterval).map((n) => <option key={n} value={n}>{n} 分鐘</option>)}
            </select>
          </label>
          <span className="poll-until">
            <span className="note">結束：{until ? formatTime(until) : '不限'}{expired(until) ? '（已到期）' : ''}</span>
            {until && EXTENDS.map(([minutes, label]) => (
              <button key={minutes} type="button" className="btn ghost sm" disabled={busy} onClick={() => onAction({ action: 'extend', extendMin: minutes })}>{label}</button>
            ))}
          </span>
          <span className="poll-until">
            <input type="datetime-local" className="field sm" aria-label="新的結束時間" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button type="button" className="btn ghost sm" disabled={busy || !draft} onClick={() => onAction({ action: 'until', until: new Date(draft).toISOString() })}>設定</button>
            {until && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => onAction({ action: 'until', until: null })}>不限</button>}
          </span>
        </div>
      )}
    </section>
  );
}

function syncState(sync) {
  if (sync.paused) return { label: '已暫停', tone: 'idle' };
  if (expired(sync.until)) return { label: '已到期', tone: 'idle' };
  if (!sync.sessionOk) return { label: '需要學校登入', tone: 'warn' };
  return { label: '運作中', tone: 'ok' };
}

function botState(bot) {
  if (!bot.credentialsSet) return { label: '未設定帳密', tone: 'idle' };
  if (bot.pausedUntil && new Date(bot.pausedUntil) > new Date()) {
    // 1.9.4：暫停有兩種：異常登入（10 分鐘）與 1.9.1 的「年級還沒開放，等到下一批開放」。
    // 舊版後端沒有 pauseReason：暫停超過 11 分鐘的一定不是異常登入。
    const waiting = bot.pauseReason ? bot.pauseReason === 'out-of-period' : new Date(bot.pausedUntil) - Date.now() > 11 * 60_000;
    return waiting ? { label: `等待開放（${formatTime(bot.pausedUntil)}）`, tone: 'idle' } : { label: '異常登入暫停中', tone: 'warn' };
  }
  if (expired(bot.until)) return { label: '已到期', tone: 'idle' };
  return bot.active ? { label: '運作中', tone: 'ok' } : { label: '已暫停', tone: 'idle' };
}

function watchState(watch) {
  if (watch.adminPaused) return { label: '管理員暫停', tone: 'idle' };
  if (expired(watch.pollUntil)) return { label: '已到期', tone: 'idle' };
  if (!watch.sessionValid) return { label: '學校登入失效', tone: 'warn' };
  if (!watch.grantActive) return { label: '不在權限期間', tone: 'warn' };
  if (!watch.active || !watch.courses.length) return { label: '沒有追蹤', tone: 'idle' };
  return { label: '運作中', tone: 'ok' };
}

export function PollingPanel({ user }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try { setData(await seatApi(user, 'GET', 'admin/overview')); setError(''); } catch (e) { setError(e.message || '讀取失敗。'); }
  }, [user]);
  useEffect(() => {
    load();
    // R34：每 60 秒、而且只在頁面看得到時更新，減少 Cloud Run 喚醒。
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const act = (target, uid) => async (payload) => {
    setBusy(true); setMessage('');
    try {
      setData(await seatApi(user, 'POST', 'admin/poller', { target, uid, ...payload }));
      setMessage('已更新。');
    } catch (e) { setMessage(e.message || '操作失敗。'); } finally { setBusy(false); }
  };

  if (error) return <div className="alert" role="alert">{error}（請確認 yzu-seats 服務已部署最新版本）</div>;
  if (!data) return <p className="muted" role="status">讀取輪詢狀態…</p>;
  const { tick, sync, bot, watches } = data;
  return (
    <div className="admin-polling">
      <div className="admin-card tick">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><Timer size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">排程：{data.load?.fastTick ? '每分鐘一輪（有人用 5 分鐘以下的間隔）' : '每 5 分鐘一輪（有人設 5 分鐘以下時改成每分鐘）'}</div>
            <div className="note">
              {tick ? `上一輪 ${formatTime(tick.at)}（${Math.round((tick.durationMs || 0) / 1000)} 秒）・同步 ${tick.catalogDepts || 0} 個系所・追蹤查詢 ${tick.watchDepts || 0} 個・${tick.watchers || 0} 位使用者追蹤中・機器人執行 ${tick.bots || 0} 次・通知 ${tick.notified || 0} 則・保持學校登入 ${tick.kept || 0} 個`
                : '還沒有排程紀錄。'}
            </div>
          </div>
          <button type="button" className="btn" onClick={load}><RefreshCw size={14} />重新整理</button>
        </div>
        {message && <p className="note" role="status" style={{ margin: 0 }}>{message}</p>}
      </div>

      <PollerCard icon={School} title="全校選課人數同步" subtitle={`${SYSTEM_LABEL.portalfun}・${sync.term || '未設定學期'}・用管理員的學校登入`}
        state={syncState(sync)} paused={sync.paused} intervalMin={sync.intervalMin} until={sync.until} busy={busy} onAction={act('sync')} minInterval={5}
        rows={[
          ['上次同步', formatTime(sync.lastRunAt)],
          ['下次約', sync.paused ? '—' : formatTime(sync.nextAt)],
          ['已同步系所', `${sync.syncedDepts}/${sync.totalDepts || '?'}`],
          ['最新／最舊', `${formatTime(sync.newestAt)}／${formatTime(sync.oldestAt)}`],
          ['錯誤', sync.lastError || '無'],
        ]}>
        <label className="admin-inline" style={{ marginTop: 6 }}>
          <span>熱門系所（有人追蹤或機器人目標）每</span>
          <select className="field sm" value={sync.priorityMin || 5} disabled={busy} onChange={(e) => act('sync')({ action: 'priority', priorityMin: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} 分鐘</option>)}
          </select>
          <span className="note">選課期間才生效；低於 5 分鐘時排程改成每分鐘跑，學校的請求會跟著增加，請到「系統運行」看負擔。</span>
        </label>
      </PollerCard>

      <PollerCard icon={Bot} title="選課機器人" subtitle={`${SYSTEM_LABEL.isdna1}・${bot.accountHint || '未設定帳號'}・${bot.term || ''}`}
        state={botState(bot)} paused={!bot.active} intervalMin={bot.intervalMin} until={bot.until} busy={busy} onAction={act('bot', bot.uid)}
        canControl={bot.exists}
        rows={[
          ['上次執行', formatTime(bot.lastRunAt)],
          // 1.9.4：暫停中（等待開放或異常登入）時，下次執行是暫停結束的時間。
          ['下次約', bot.active ? formatTime(bot.pausedUntil && new Date(bot.pausedUntil) > new Date(bot.nextAt) ? bot.pausedUntil : bot.nextAt) : '—'],
          ['目標', bot.groups.length ? bot.groups.map((g) => `${g.id.replace(/^g/, '組')}：${g.courses.map((k) => k.replace('_', '')).join('/')}${bot.doneGroups.includes(g.id) ? ' ✓' : ''}`).join('　') : '尚未設定'],
        ]} />

      <div className="kicker" style={{ marginTop: 6 }}><Users size={12} aria-hidden="true" /> 使用者餘額追蹤（{watches.length}）</div>
      {!watches.length && <p className="note">目前沒有使用者登入學校或追蹤課程。</p>}
      {watches.map((watch) => (
        <PollerCard key={watch.uid} icon={Users} title={watch.email || watch.uid}
          subtitle={`${SYSTEM_LABEL.portalfun}・${watch.term || ''}・學校登入${watch.sessionValid ? `到 ${formatTime(watch.sessionExpiresAt)}` : '已失效'}`}
          state={watchState(watch)} paused={watch.adminPaused} intervalMin={watch.courses[0]?.intervalMin || 10} until={watch.pollUntil}
          busy={busy} onAction={act('watch', watch.uid)}
          rows={[['上次輪詢', formatTime(watch.lastTickAt)], ['權限期間到', watch.grantUntil ? formatTime(watch.grantUntil) : '不限']]}>
          {watch.courses.length > 0 && (
            <table className="poll-table">
              <thead><tr><th>課程</th><th>間隔</th><th>上次查詢</th><th>下次約</th><th>人數</th></tr></thead>
              <tbody>
                {watch.courses.map((course) => (
                  <tr key={course.key}>
                    <td><b>{course.name}</b><span className="mono">{course.key.replace('_', '')}・{course.deptNo}</span></td>
                    <td>{course.intervalMin} 分</td>
                    <td>{formatTime(course.lastCheckedAt)}</td>
                    <td>{formatTime(course.nextAt)}</td>
                    <td className="mono">{course.lastSeat ? `${course.lastSeat.e}/${course.lastSeat.l}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PollerCard>
      ))}
      <p className="note">「間隔」會套用到這位使用者追蹤的所有課；使用者之後自己修改追蹤時，會依他的權限重新設定。權限期間在「權限設定」分頁調整。</p>
    </div>
  );
}

/** 系統紀錄轉 CSV（R16：紀錄永久保存，可下載備份）。 */
export function auditCsv(entries) {
  const head = ['時間', '系統', '種類', '結果', '代碼', 'email', '學期', '系所', '課程', '說明', '耗時毫秒'];
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = entries.map((entry) => [entry.at, entry.system, entry.kind, entry.ok ? 'ok' : 'fail', entry.code, entry.email, entry.term,
    (entry.depts || []).join(' '), (entry.courses || []).join(' '), entry.detail, entry.durationMs].map(cell).join(','));
  return `\ufeff${[head.map(cell).join(','), ...rows].join('\r\n')}`;
}

/** R31：在已載入的紀錄裡搜尋 email、課號、系所、錯誤代碼或說明。 */
export function matchAudit(entry, needle) {
  const text = [entry.email, entry.code, entry.kind, KIND_LABEL[entry.kind], entry.detail, entry.term, ...(entry.depts || []), ...(entry.courses || [])].join(' ').toLowerCase();
  return needle.toLowerCase().split(/\s+/).filter(Boolean).every((token) => text.includes(token));
}

export function AuditPanel({ user }) {
  const [system, setSystem] = useState('');
  const [entries, setEntries] = useState(null);
  const [next, setNext] = useState(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await seatApi(user, 'GET', `admin/audit?limit=300${system ? `&system=${system}` : ''}`);
      setEntries(result.entries);
      setNext(result.next || null);
      setError('');
    } catch (e) { setError(e.message || '讀取失敗。'); }
  }, [user, system]);
  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const result = await seatApi(user, 'GET', `admin/audit?limit=300&before=${encodeURIComponent(next)}${system ? `&system=${system}` : ''}`);
      setEntries((previous) => [...(previous || []), ...result.entries.filter((entry) => !(previous || []).some((item) => item.id === entry.id))]);
      setNext(result.entries.length ? result.next : null);
    } catch (e) { setError(e.message || '讀取失敗。'); } finally { setLoadingMore(false); }
  };
  useEffect(() => {
    load();
  }, [load]);
  const shown = (entries || []).filter((entry) => !query.trim() || matchAudit(entry, query));
  const exportCsv = () => {
    const blob = new Blob([auditCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `yzu-audit-${new Date().toLocaleDateString('sv-SE')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="admin-polling">
      <div className="admin-toolbar">
        <div className="seg" role="group" aria-label="篩選系統">
          {[['', '全部'], ['portalfun', SYSTEM_LABEL.portalfun], ['isdna1', SYSTEM_LABEL.isdna1], ['yzu', '管理操作']].map(([value, label]) => (
            <button key={value || 'all'} type="button" aria-pressed={system === value} onClick={() => setSystem(value)}>{label}</button>
          ))}
        </div>
        <div className="search admin-filter">
          <input className="field" aria-label="搜尋紀錄" placeholder="搜尋 email、課號、系所、錯誤代碼…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button type="button" className="btn" onClick={load}><RefreshCw size={14} />重新整理</button>
        <button type="button" className="btn" disabled={!shown.length} onClick={exportCsv}>下載 CSV</button>
      </div>
      <p className="note" style={{ margin: 0 }}>紀錄永久保存，只記錄查詢與登入的時間、系所與結果，不含密碼、cookie 或任何人的課表。目前載入 {entries?.length || 0} 筆{query.trim() ? `，符合 ${shown.length} 筆` : ''}。</p>
      {error && <div className="alert" role="alert">{error}（請確認 yzu-seats 服務已部署最新版本）</div>}
      {!entries && !error && <p className="muted" role="status">讀取紀錄…</p>}
      {entries && !entries.length && <p className="note">目前沒有紀錄。</p>}
      {entries && entries.length > 0 && (
        <ol className="audit-list">
          {shown.map((entry) => (
            <li key={entry.id} className={entry.ok ? '' : 'bad'}>
              <span className="mono audit-time">{formatTime(entry.at)}</span>
              <span className={`audit-system ${entry.system}`}>{SYSTEM_LABEL[entry.system] || entry.system}</span>
              <span className="audit-body">
                <b>{KIND_LABEL[entry.kind] || entry.kind}</b>
                {entry.target && `・${TARGET_LABEL[entry.target] || entry.target}`}
                {entry.action && `・${ACTION_LABEL[entry.action] || entry.action}`}
                {entry.email && <span className="note">　{entry.email}</span>}
                {entry.term && <span className="note">　{entry.term}</span>}
                {entry.depts?.length > 0 && <span className="note">　系所 {entry.depts.join('、')}</span>}
                {entry.courses?.length > 0 && <span className="note">　{entry.courses.join('、')}</span>}
                {entry.detail && <span className="note">　{entry.detail}</span>}
                {entry.durationMs != null && <span className="note">　{Math.round(entry.durationMs / 100) / 10} 秒</span>}
              </span>
              <span className={`audit-result ${entry.ok ? 'ok' : 'warn'}`}>{entry.ok ? '成功' : entry.code || '失敗'}</span>
            </li>
          ))}
        </ol>
      )}
      {next && <button type="button" className="btn ghost" disabled={loadingMore} onClick={more}>{loadingMore ? '讀取中…' : '載入更早的紀錄'}</button>}
    </div>
  );
}
