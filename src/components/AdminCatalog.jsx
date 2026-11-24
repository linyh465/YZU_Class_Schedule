// src/components/AdminCatalog.jsx
// 管理員「資料排程」：全校課程清單、選課訊息與課綱多久抓一次（選課期間／非選課期間）、全部暫停、
// 強制使用選課期間的間隔（可設截止或不限）、立即抓取，以及目前發布的資料與最近一次執行的狀態。
import React, { useCallback, useEffect, useState } from 'react';
import { BookText, CalendarClock, DatabaseZap, Pause, Play, RefreshCw } from 'lucide-react';
import { seatApi } from '../new001/seats.js';
import { formatTime } from './AdminPolling.jsx';

const hoursLabel = (h) => (h % 24 === 0 ? `每 ${h / 24} 天` : `每 ${h} 小時`);
const MODE_LABEL = { auto: '依選課時程自動切換', open: '強制用「選課期間」的間隔', closed: '強制用「非選課期間」的間隔' };
const EXEC_LABEL = { running: '執行中', pending: '排隊中', succeeded: '成功', failed: '失敗', cancelled: '已取消' };

function toLocalInput(value) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function JobCard({ icon: Icon, title, note, job, busyAny, disabled, onRun }) {
  const exec = job.lastExecution;
  const tone = job.busy ? 'warn' : job.error ? 'bad' : exec?.state === 'failed' ? 'bad' : 'ok';
  const state = job.busy ? '執行中（或剛觸發）' : job.error ? '觸發失敗' : exec ? EXEC_LABEL[exec.state] || exec.state : '尚未由排程執行';
  return (
    <section className="admin-card poller">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Icon size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">{title}</div>
          <div className="note">{note}</div>
        </div>
        <span className={`poll-state ${tone}`}>{state}</span>
      </div>
      <dl className="poll-facts">
        <div><dt>上次觸發</dt><dd>{formatTime(job.triggeredAt)}{job.trigger ? `（${job.trigger === 'admin' ? '管理員' : '排程'}）` : ''}</dd></div>
        <div><dt>下次預計</dt><dd>{job.next ? formatTime(job.next) : '—（暫停或非選課期間不抓）'}</dd></div>
        {exec && <><div><dt>最近執行</dt><dd>{formatTime(exec.createdAt)} → {exec.completedAt ? formatTime(exec.completedAt) : '進行中'}</dd></div></>}
        {job.error && <><div><dt>錯誤</dt><dd className="warn">{job.error}（{formatTime(job.errorAt)}）</dd></div></>}
        {job.statusError && <><div><dt>狀態讀取</dt><dd className="note">無法讀取 Cloud Run 執行狀態（{job.statusError}），改用預估時間判斷。</dd></div></>}
        <div><dt>Cloud Run Job</dt><dd className="mono">{job.name}</dd></div>
      </dl>
      <div className="admin-row-actions">
        <button type="button" className="btn" disabled={disabled || busyAny} onClick={onRun} title={busyAny ? '有工作正在執行' : undefined}><Play size={14} />立即抓取</button>
      </div>
    </section>
  );
}

export function CatalogPanel({ user }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = (result) => {
    setData(result);
    setForm({ ...result.settings, overrideUntil: toLocalInput(result.settings.overrideUntil) });
  };
  const load = useCallback(async () => {
    try { apply(await seatApi(user, 'GET', 'admin/catalog')); setError(''); } catch (e) { setError(e.message || '讀取失敗。'); }
  }, [user]);
  useEffect(() => { load(); }, [load]);

  const act = async (body, done) => {
    setBusy(true); setError(''); setMessage('');
    try { apply(await seatApi(user, 'POST', 'admin/catalog', body)); if (done) setMessage(done); } catch (e) { setError(e.message || '操作失敗。'); } finally { setBusy(false); }
  };
  const save = (patch = {}) => {
    const next = { ...form, ...patch };
    const until = next.override !== 'auto' && next.overrideUntil ? new Date(next.overrideUntil).toISOString() : null;
    act({ action: 'save', settings: { paused: next.paused, openHours: Number(next.openHours), closedHours: Number(next.closedHours), syllabusDays: Number(next.syllabusDays), syllabusInClosed: next.syllabusInClosed, override: next.override, overrideUntil: until } }, '已儲存排程設定。');
  };

  if (!data || !form) return <section className="admin-card">{error ? <div className="alert" role="alert">{error}</div> : <p className="muted" role="status">讀取中…</p>}</section>;
  const busyAny = data.jobs.courses.busy || data.jobs.syllabi.busy;
  const published = data.published;
  const dirty = JSON.stringify({ ...data.settings, overrideUntil: toLocalInput(data.settings.overrideUntil) }) !== JSON.stringify(form);
  return (
    <div className="admin-catalog">
      <section className="admin-card">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><CalendarClock size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">抓取排程・{data.term}</div>
            <div className="note">
              目前{data.windowOpen ? '在選課期間' : '不在選課期間'}，使用「{data.mode === 'open' ? '選課期間' : '非選課期間'}」的間隔。
              {data.emergency && <b className="warn">　緊急停止中：排程不會連到學校。</b>}
            </div>
          </div>
          <span className={`poll-state ${form.paused ? 'warn' : 'ok'}`}>{data.settings.paused ? '全部暫停' : '運作中'}</span>
        </div>
        <div className="grid2 admin-catalog-form">
          <label>
            <span className="label">選課期間：全校課程與選課訊息</span>
            <select className="field" value={form.openHours} onChange={(e) => setForm({ ...form, openHours: Number(e.target.value) })}>
              {data.choices.openHours.map((h) => <option key={h} value={h}>{hoursLabel(h)}</option>)}
            </select>
          </label>
          <label>
            <span className="label">非選課期間：全校課程與選課訊息</span>
            <select className="field" value={form.closedHours} onChange={(e) => setForm({ ...form, closedHours: Number(e.target.value) })}>
              {data.choices.closedHours.map((h) => <option key={h} value={h}>{hoursLabel(h)}</option>)}
            </select>
          </label>
          <label>
            <span className="label">課綱（所有課程全部重抓）</span>
            <select className="field" value={form.syllabusDays} onChange={(e) => setForm({ ...form, syllabusDays: Number(e.target.value) })}>
              {data.choices.syllabusDays.map((d) => <option key={d} value={d}>{`每 ${d} 天`}</option>)}
            </select>
          </label>
          <label className="row" style={{ gap: 8, alignSelf: 'end', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.syllabusInClosed} onChange={(e) => setForm({ ...form, syllabusInClosed: e.target.checked })} />
            <span className="note" style={{ margin: 0 }}>非選課期間也重抓課綱</span>
          </label>
          <label>
            <span className="label">模式</span>
            <select className="field" value={form.override} onChange={(e) => setForm({ ...form, override: e.target.value })}>
              {data.choices.override.map((mode) => <option key={mode} value={mode}>{MODE_LABEL[mode]}</option>)}
            </select>
          </label>
          {form.override !== 'auto' && (
            <label>
              <span className="label">強制模式的截止時間（空白＝不限截止）</span>
              <input className="field" type="datetime-local" value={form.overrideUntil || ''} onChange={(e) => setForm({ ...form, overrideUntil: e.target.value })} />
            </label>
          )}
        </div>
        <p className="note">一次完整的全校課程抓取約 45 分鐘（每個請求間隔 1.5 秒）；兩個工作不會同時執行。全校課程抓完後會自動補上新課的課綱。選課期間依 {data.term} 的選課時程判斷。</p>
        <div className="admin-row-actions">
          <button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => save()}>儲存設定</button>
          {data.settings.paused
            ? <button type="button" className="btn" disabled={busy} onClick={() => save({ paused: false })}><Play size={14} />恢復抓取</button>
            : <button type="button" className="btn danger" disabled={busy} onClick={() => { if (window.confirm('暫停所有全校課程與課綱的抓取？（立即抓取仍可使用）')) save({ paused: true }); }}><Pause size={14} />全部暫停抓取</button>}
          <button type="button" className="btn" disabled={busy} onClick={() => act({ action: 'refresh' }, '已更新狀態。')}><RefreshCw size={14} />更新狀態</button>
          {message && <span role="status" className="note">{message}</span>}
        </div>
        {error && <div className="alert" role="alert">{error}</div>}
        {data.blockedUntil && new Date(data.blockedUntil) > new Date() && <p className="note warn">上次觸發失敗，排程在 {formatTime(data.blockedUntil)} 前不會自動重試（可以手動按「立即抓取」）。</p>}
      </section>

      <div className="admin-poll-grid">
        <JobCard icon={DatabaseZap} title="全校課程與選課訊息" note="課程清單、時間地點、選課訊息；完成後補新課的課綱" job={data.jobs.courses} busyAny={busyAny}
          disabled={busy || data.emergency} onRun={() => act({ action: 'run', job: 'courses' }, '已觸發全校課程抓取，約 45 分鐘後完成。')} />
        <JobCard icon={BookText} title="課綱" note="所有課程的課綱、成績計算、指定用書、教師聯絡方式與 Office hour（約 45 分鐘）" job={data.jobs.syllabi} busyAny={busyAny}
          disabled={busy || data.emergency} onRun={() => act({ action: 'run', job: 'syllabi' }, '已觸發課綱抓取。')} />
      </div>

      <section className="admin-card">
        <div className="admin-name">目前發布的資料</div>
        {!published ? <p className="note">還沒有讀到發布資料（{formatTime(data.headCheckedAt)} 檢查）。</p> : (
          <dl className="poll-facts">
            <div><dt>課程清單抓取</dt><dd>{formatTime(published.listFetchedAt)}</dd></div>
            <div><dt>課綱抓取</dt><dd>{formatTime(published.syllabusFetchedAt)}</dd></div>
            <div><dt>發布時間</dt><dd>{formatTime(published.publishedAt)}（{published.mode === 'syllabi' ? '課綱' : '全校課程'}）</dd></div>
            <div><dt>課程／課綱</dt><dd>{published.courseCount ?? '—'} 門課・{published.syllabusCount ?? '—'} 份課綱{published.syllabusIncomplete != null ? `（${published.syllabusIncomplete} 份還沒有每週進度）` : ''}</dd></div>
            <div><dt>版本</dt><dd className="mono">{published.version}</dd></div>
            <div><dt>檢查時間</dt><dd>{formatTime(data.headCheckedAt)}</dd></div>
          </dl>
        )}
      </section>
    </div>
  );
}
