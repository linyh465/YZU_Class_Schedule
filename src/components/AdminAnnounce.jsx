// src/components/AdminAnnounce.jsx
// FEATURE-001 管理員「選課公告」：公告來源、自動爬蟲排程、公告審核與選課時程／規則的版本管理。
// 每學期更新選課規則與時程不必改程式或重新部署：
//   官方公告擷取 → 異動偵測 → 資料結構化 → 新舊版本比較 → 管理員審核（可編輯）→ 正式發布 → 歷史版本保存（可回復）。
// 爬蟲擷取的內容一律視為不可信任的資料，只以純文字顯示；發布前伺服器會再驗證格式。
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, CalendarClock, Check, FileClock, Globe, History, ListChecks, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { seatApi } from '../new001/seats.js';
import { formatTime } from './AdminPolling.jsx';

const STATUS_LABEL = { pending: '待審核', published: '發布中', superseded: '已被取代', rejected: '已拒絕' };
const STATUS_TONE = { pending: 'warn', published: 'ok', superseded: '', rejected: 'bad' };
const ORIGIN_LABEL = { crawler: '爬蟲擷取', admin: '管理員建立', rollback: '回復舊版本' };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const EMPTY_SOURCE = { name: '', url: 'https://www.yzu.edu.tw/', year: '', semester: '', category: 'timetable', type: 'page', enabled: true, autoMonitor: true, schedule: { mode: 'daily', time: '08:00', weekday: 1, intervalHours: 24, at: null }, notes: '' };
const EVENT_FIELDS = [['id', '代碼', 120], ['title', '名稱', 160], ['startDate', '開始日期', 130], ['startTime', '開始時間', 90], ['endDate', '結束日期', 130], ['endTime', '結束時間', 90], ['audience', '說明', 240]];

function toLocalInput(value) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function scheduleText(schedule, modes) {
  if (!schedule) return '—';
  if (schedule.mode === 'daily') return `每天 ${schedule.time}`;
  if (schedule.mode === 'weekly') return `每週${WEEKDAYS[schedule.weekday] || ''} ${schedule.time}`;
  if (schedule.mode === 'interval') return `每 ${schedule.intervalHours} 小時`;
  if (schedule.mode === 'once') return `${formatTime(schedule.at)} 一次`;
  return modes?.[schedule.mode] || schedule.mode;
}

function Stat({ value, label, tone = '' }) {
  return <div className={`admin-stat ${tone}`}><b>{value}</b><span>{label}</span></div>;
}

/** 公告來源的新增／編輯表單。 */
function SourceForm({ initial, choices, busy, onSave, onCancel }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_SOURCE, ...initial, schedule: { ...EMPTY_SOURCE.schedule, ...(initial?.schedule || {}) } }));
  const set = (patch) => setForm((value) => ({ ...value, ...patch }));
  const setSchedule = (patch) => setForm((value) => ({ ...value, schedule: { ...value.schedule, ...patch } }));
  const submit = (event) => {
    event.preventDefault();
    const schedule = { ...form.schedule, at: form.schedule.mode === 'once' && form.schedule.atLocal ? new Date(form.schedule.atLocal).toISOString() : form.schedule.at };
    delete schedule.atLocal;
    onSave({ ...form, schedule });
  };
  return (
    <form className="admin-card" onSubmit={submit} aria-label={initial?.id ? '編輯公告來源' : '新增公告來源'}>
      <div className="admin-name">{initial?.id ? `編輯：${initial.name}` : '新增公告來源'}</div>
      <div className="grid2 admin-catalog-form">
        <label><span className="label">公告來源名稱</span><input className="field" required maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label><span className="label">學校官方公告網址（只接受 https://*.yzu.edu.tw）</span><input className="field" required type="url" maxLength={500} value={form.url} onChange={(e) => set({ url: e.target.value })} /></label>
        <label><span className="label">學年度</span><input className="field" inputMode="numeric" pattern="\d{3}" placeholder="115" value={form.year} onChange={(e) => set({ year: e.target.value })} /></label>
        <label><span className="label">學期</span>
          <select className="field" value={form.semester} onChange={(e) => set({ semester: e.target.value })}>
            <option value="">（不限）</option><option value="1">1（上學期）</option><option value="2">2（下學期）</option><option value="3">3（暑修）</option>
          </select>
        </label>
        <label><span className="label">公告類別</span>
          <select className="field" value={form.category} onChange={(e) => set({ category: e.target.value })}>
            {Object.entries(choices.categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label><span className="label">資料來源類型</span>
          <select className="field" value={form.type} onChange={(e) => set({ type: e.target.value })}>
            {Object.entries(choices.types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label><span className="label">爬取頻率（Asia/Taipei）</span>
          <select className="field" value={form.schedule.mode} onChange={(e) => setSchedule({ mode: e.target.value })}>
            {Object.entries(choices.modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {(form.schedule.mode === 'daily' || form.schedule.mode === 'weekly') && (
          <label><span className="label">時間</span><input className="field" type="time" value={form.schedule.time} onChange={(e) => setSchedule({ time: e.target.value })} /></label>
        )}
        {form.schedule.mode === 'weekly' && (
          <label><span className="label">星期</span>
            <select className="field" value={form.schedule.weekday} onChange={(e) => setSchedule({ weekday: Number(e.target.value) })}>
              {WEEKDAYS.map((day, index) => <option key={day} value={index}>星期{day}</option>)}
            </select>
          </label>
        )}
        {form.schedule.mode === 'interval' && (
          <label><span className="label">間隔（小時，1–168）</span><input className="field" type="number" min={1} max={168} value={form.schedule.intervalHours} onChange={(e) => setSchedule({ intervalHours: Number(e.target.value) })} /></label>
        )}
        {form.schedule.mode === 'once' && (
          <label><span className="label">指定日期與時間</span><input className="field" type="datetime-local" required value={form.schedule.atLocal ?? toLocalInput(form.schedule.at)} onChange={(e) => setSchedule({ atLocal: e.target.value })} /></label>
        )}
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}><input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><span className="note" style={{ margin: 0 }}>啟用</span></label>
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}><input type="checkbox" checked={form.autoMonitor} onChange={(e) => set({ autoMonitor: e.target.checked })} /><span className="note" style={{ margin: 0 }}>依排程自動監控</span></label>
      </div>
      <label><span className="label">管理員備註</span><textarea className="field" rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      <p className="note">只會連到元智大學官方網站的公開頁面；遵守 robots.txt，每次最多 8 個請求、同一主機間隔 3 秒，不會登入或繞過驗證碼。PDF 只做異動偵測，請開啟原檔檢視內容。</p>
      <div className="admin-row-actions">
        <button type="submit" className="btn primary" disabled={busy}>儲存</button>
        <button type="button" className="btn" onClick={onCancel}>取消</button>
      </div>
    </form>
  );
}

/** 新舊版本差異摘要。 */
function DiffSummary({ diff }) {
  if (!diff) return null;
  if (diff.empty) return <p className="note">與目前發布的版本相同。</p>;
  const ev = diff.events;
  return (
    <ul className="note announce-diff">
      {ev.added.length > 0 && <li className="ok">新增時程：{ev.added.join('、')}</li>}
      {ev.removed.length > 0 && <li className="warn">移除時程：{ev.removed.join('、')}</li>}
      {ev.changed.map((item) => (
        <li key={item.id}>變更 <b>{item.id}</b>：{item.fields.map((field) => `${field} ${item.before[field] ?? '—'} → ${item.after[field] ?? '—'}`).join('；')}</li>
      ))}
      {diff.rules.added.length > 0 && <li className="ok">新增規則：{diff.rules.added.join('、')}</li>}
      {diff.rules.removed.length > 0 && <li className="warn">移除規則：{diff.rules.removed.join('、')}</li>}
      {diff.rules.changed.length > 0 && <li>變更規則：{diff.rules.changed.map((item) => item.id).join('、')}</li>}
      {diff.other.length > 0 && <li>其他欄位：{diff.other.join('、')}</li>}
    </ul>
  );
}

/** 待審核版本的編輯器：時程表格、規則、學分、停課日與進階欄位（JSON）。 */
function VersionEditor({ version, busy, onSave, onCancel }) {
  const [events, setEvents] = useState(() => (version.data.events || []).map((event) => ({ ...event })));
  const [rules, setRules] = useState(() => (version.data.rules || []).map((rule) => ({ ...rule })));
  const [credits, setCredits] = useState(() => ({ min: version.data.credits?.min ?? '', max: version.data.credits?.max ?? '', note: version.data.credits?.note || '' }));
  const [holidays, setHolidays] = useState(() => (version.data.holidays || []).join(', '));
  const [advanced, setAdvanced] = useState(() => JSON.stringify({ sources: version.data.sources || {}, priority: version.data.priority || null, checkedAt: version.data.checkedAt || '' }, null, 2));
  const [error, setError] = useState('');
  const sourceKeys = useMemo(() => { try { return Object.keys(JSON.parse(advanced).sources || {}); } catch { return []; } }, [advanced]);
  const save = () => {
    let extra;
    try { extra = JSON.parse(advanced); } catch { setError('進階欄位不是合法的 JSON。'); return; }
    setError('');
    const clean = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== '' && value != null));
    onSave({
      ...extra,
      priority: extra.priority || undefined,
      events: events.map(clean),
      rules: rules.map(clean),
      credits: credits.min === '' && credits.max === '' && !credits.note ? undefined : clean({ min: credits.min === '' ? '' : Number(credits.min), max: credits.max === '' ? '' : Number(credits.max), note: credits.note }),
      holidays: holidays.split(/[,，\s]+/).filter(Boolean),
    });
  };
  return (
    <section className="admin-card" aria-label={`編輯 v${version.version}`}>
      <div className="admin-name">編輯待審核版本 v{version.version}（{version.term}）</div>
      <div className="announce-table-wrap">
        <table className="poll-table announce-edit">
          <thead><tr>{EVENT_FIELDS.map(([, label]) => <th key={label}>{label}</th>)}<th>來源</th><th /></tr></thead>
          <tbody>
            {events.map((event, index) => (
              <tr key={index}>
                {EVENT_FIELDS.map(([key, label, width]) => (
                  <td key={key}>
                    <input className="field sm" aria-label={`${label}（第 ${index + 1} 項）`} style={{ minWidth: width }}
                      type={key.endsWith('Date') ? 'date' : key.endsWith('Time') ? 'time' : 'text'}
                      value={event[key] || ''} onChange={(e) => setEvents(events.map((item, i) => (i === index ? { ...item, [key]: e.target.value } : item)))} />
                  </td>
                ))}
                <td>
                  <select className="field sm" aria-label={`來源（第 ${index + 1} 項）`} value={event.source || ''} onChange={(e) => setEvents(events.map((item, i) => (i === index ? { ...item, source: e.target.value } : item)))}>
                    <option value="">—</option>
                    {sourceKeys.map((key) => <option key={key} value={key}>{key}</option>)}
                  </select>
                </td>
                <td><button type="button" className="btn ghost sm icon" aria-label={`刪除第 ${index + 1} 項`} onClick={() => setEvents(events.filter((_, i) => i !== index))}><X size={13} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="admin-row-actions"><button type="button" className="btn sm" onClick={() => setEvents([...events, { id: '', title: '', startDate: '' }])}><Plus size={13} />新增時程</button></div>

      <div className="label">選課規則</div>
      {rules.map((rule, index) => (
        <div key={index} className="announce-rule">
          <input className="field sm" aria-label={`規則標題（第 ${index + 1} 條）`} maxLength={60} value={rule.title || ''} onChange={(e) => setRules(rules.map((item, i) => (i === index ? { ...item, title: e.target.value } : item)))} />
          <textarea className="field" aria-label={`規則內容（第 ${index + 1} 條）`} rows={2} maxLength={1000} value={rule.text || ''} onChange={(e) => setRules(rules.map((item, i) => (i === index ? { ...item, text: e.target.value } : item)))} />
          <button type="button" className="btn ghost sm icon" aria-label={`刪除第 ${index + 1} 條規則`} onClick={() => setRules(rules.filter((_, i) => i !== index))}><X size={13} /></button>
        </div>
      ))}
      <div className="admin-row-actions"><button type="button" className="btn sm" onClick={() => setRules([...rules, { title: '', text: '' }])}><Plus size={13} />新增規則</button></div>

      <div className="grid2 admin-catalog-form">
        <label><span className="label">學分下限</span><input className="field" type="number" min={0} max={40} value={credits.min} onChange={(e) => setCredits({ ...credits, min: e.target.value })} /></label>
        <label><span className="label">學分上限</span><input className="field" type="number" min={0} max={40} value={credits.max} onChange={(e) => setCredits({ ...credits, max: e.target.value })} /></label>
        <label><span className="label">學分說明</span><input className="field" maxLength={300} value={credits.note} onChange={(e) => setCredits({ ...credits, note: e.target.value })} /></label>
        <label><span className="label">停課日（YYYY-MM-DD，逗號分隔）</span><input className="field" value={holidays} onChange={(e) => setHolidays(e.target.value)} /></label>
      </div>
      <details>
        <summary className="note">進階：公告來源、優選資格與最後確認日期（JSON）</summary>
        <textarea className="field mono" rows={10} spellCheck={false} aria-label="進階欄位 JSON" value={advanced} onChange={(e) => setAdvanced(e.target.value)} />
      </details>
      {error && <div className="alert" role="alert">{error}</div>}
      <div className="admin-row-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={save}>儲存草稿</button>
        <button type="button" className="btn" onClick={onCancel}>取消</button>
      </div>
    </section>
  );
}

function VersionCard({ version, busy, onEdit, onApprove, onReject, onRollback }) {
  const ev = version.data?.events || [];
  return (
    <section className="admin-card poller">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><FileClock size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">{version.term}・v{version.version}</div>
          <div className="note">{ORIGIN_LABEL[version.origin] || version.origin}・{formatTime(version.createdAt)}・以 v{version.basedOn} 為基礎{version.note ? `・${version.note}` : ''}</div>
        </div>
        <span className={`poll-state ${STATUS_TONE[version.status] || ''}`}>{STATUS_LABEL[version.status] || version.status}</span>
      </div>
      {version.status === 'pending' && <DiffSummary diff={version.diff} />}
      {version.extracted?.dates?.length > 0 && (
        <details>
          <summary className="note">擷取來源（{version.extracted.dates.length} 筆日期{version.extracted.credits ? `，學分 ${version.extracted.credits.min}–${version.extracted.credits.max}` : ''}）</summary>
          <ul className="note announce-diff">{version.extracted.dates.map((item) => <li key={item.id}><b>{item.title}</b>：{item.line}</li>)}</ul>
        </details>
      )}
      <p className="note">{ev.length} 項時程・{(version.data?.rules || []).length} 條規則{version.reviewedBy ? `・${STATUS_LABEL[version.status]}：${version.reviewedBy} ${formatTime(version.reviewedAt)}` : ''}{version.rejectReason ? `（${version.rejectReason}）` : ''}</p>
      <div className="admin-row-actions">
        {version.status === 'pending' && <>
          <button type="button" className="btn" disabled={busy} onClick={onEdit}><Pencil size={14} />編輯</button>
          <button type="button" className="btn primary" disabled={busy} onClick={onApprove}><Check size={14} />核准發布</button>
          <button type="button" className="btn danger" disabled={busy} onClick={onReject}><X size={14} />拒絕</button>
        </>}
        {version.status === 'superseded' && <button type="button" className="btn" disabled={busy} onClick={onRollback}><RotateCcw size={14} />回復到這個版本</button>}
      </div>
    </section>
  );
}

export function AnnouncePanel({ user }) {
  const [data, setData] = useState(null);
  const [term, setTerm] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingSource, setEditingSource] = useState(null);
  const [editingVersion, setEditingVersion] = useState(null);
  const [snapshots, setSnapshots] = useState(null);

  const load = useCallback(async (targetTerm = term) => {
    try {
      const result = await seatApi(user, 'GET', `admin/announce${targetTerm ? `?term=${encodeURIComponent(targetTerm)}` : ''}`);
      setData(result);
      setTerm(result.term);
      setError('');
    } catch (e) { setError(e.message || '讀取失敗。'); }
  }, [term, user]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (body, done) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await seatApi(user, 'POST', 'admin/announce', { term, ...body });
      if (result.snapshots) setSnapshots(result.snapshots); else setData(result);
      if (done) setMessage(done);
      return true;
    } catch (e) { setError(e.message || '操作失敗。'); return false; } finally { setBusy(false); }
  };

  if (!data) return <section className="admin-card">{error ? <div className="alert" role="alert">{error}</div> : <p className="muted" role="status">讀取中…</p>}</section>;
  const published = data.published;
  const failedRuns = data.runs.filter((run) => !run.ok);
  return (
    <div className="admin-catalog">
      <section className="admin-card">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><ListChecks size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">選課公告與時程・{data.term}</div>
            <div className="note">爬蟲與擷取的結果只會成為「待審核」版本，核准後才會在網站上生效；所有版本都會保留，可回復。</div>
          </div>
          <span className={`poll-state ${data.settings.paused ? 'warn' : 'ok'}`}>{data.settings.paused ? '爬蟲全部暫停' : '爬蟲運作中'}</span>
        </div>
        <div className="admin-stats">
          <Stat value={data.counts.sources} label="公告來源" />
          <Stat value={data.counts.enabled} label="已啟用" />
          <Stat value={data.counts.monitored} label="自動監控中" />
          <Stat value={data.counts.pending} label="待審核版本" tone={data.counts.pending ? 'warn' : ''} />
          <Stat value={data.counts.failing} label="爬取失敗的來源" tone={data.counts.failing ? 'warn' : ''} />
          <Stat value={published ? `v${published.version}` : '—'} label={published?.builtin ? '時程與規則（內建資料）' : '時程與規則版本'} tone={published && !published.builtin ? 'ok' : ''} />
        </div>
        <dl className="poll-facts">
          <div><dt>最後執行</dt><dd>{formatTime(data.lastRunAt)}</dd></div>
          <div><dt>下次預計執行</dt><dd>{data.settings.paused ? '—（已暫停）' : formatTime(data.nextRunAt)}</dd></div>
          <div><dt>目前發布</dt><dd>{published?.builtin ? '程式內建的資料（尚未發布任何版本）' : published ? `v${published.version}・${formatTime(published.publishedAt)}・${published.publishedBy}` : '—'}</dd></div>
        </dl>
        {data.missingSchedule && (
          <div className="alert" role="alert">
            {data.term} 還沒有核准的選課時程，網站上看不到各階段時間，選課機器人也無法在開放瞬間準時出發。
            {data.versions.some((item) => item.status === 'pending') ? '請在下方審核待審核版本（分年級開放會拆成「優先選課開放」與「全校選課」兩項，請對照公告）。' : '請確認公告來源有設定這學期，或按「手動建立新版本」。'}
          </div>
        )}
        <div className="admin-row-actions">
          <label className="row" style={{ gap: 6, whiteSpace: "nowrap" }}>
            <span className="note" style={{ margin: 0 }}>學期</span>
            <input className="field sm" style={{ width: 90 }} value={term} pattern="\d{3}-[1-3]" aria-label="學期（例如 115-2）" onChange={(e) => setTerm(e.target.value)} />
            <button type="button" className="btn sm" onClick={() => load(term)}>切換</button>
          </label>
          <span className="spacer" />
          <button type="button" className="btn" disabled={busy} onClick={() => setEditingSource({})}><Plus size={14} />新增公告來源</button>
          <button type="button" className="btn" disabled={busy} onClick={() => act({ action: 'version-create', note: '管理員手動建立' }, '已建立待審核版本。')}><FileClock size={14} />手動建立新版本</button>
          {data.settings.paused
            ? <button type="button" className="btn" disabled={busy} onClick={() => act({ action: 'settings', paused: false }, '已恢復自動爬取。')}><Play size={14} />恢復爬蟲</button>
            : <button type="button" className="btn danger" disabled={busy} onClick={() => { if (window.confirm('暫停所有公告來源的自動爬取？（手動執行仍可使用）')) act({ action: 'settings', paused: true }, '已暫停自動爬取。'); }}><Pause size={14} />暫停爬蟲</button>}
          <button type="button" className="btn" disabled={busy} onClick={() => load()}><RefreshCw size={14} />重新整理</button>
        </div>
        {message && <p role="status" className="note ok">{message}</p>}
        {error && <div className="alert" role="alert">{error}</div>}
      </section>

      {editingSource && (
        <SourceForm initial={editingSource} choices={data.choices} busy={busy} onCancel={() => setEditingSource(null)}
          onSave={async (source) => { if (await act({ action: 'source-save', id: editingSource.id || '', source }, '已儲存公告來源。')) setEditingSource(null); }} />
      )}
      {editingVersion && (
        <VersionEditor version={editingVersion} busy={busy} onCancel={() => setEditingVersion(null)}
          onSave={async (draft) => { if (await act({ action: 'version-save', term: editingVersion.term, version: editingVersion.version, data: draft }, `已儲存 v${editingVersion.version} 草稿。`)) setEditingVersion(null); }} />
      )}

      <h2 className="admin-name announce-h">待審核版本</h2>
      {![...data.versions, ...data.pending].some((item) => item.status === 'pending') && <p className="note">目前沒有待審核的版本。</p>}
      <div className="admin-poll-grid">
        {[...data.versions, ...data.pending].filter((item) => item.status === 'pending').map((version) => (
          <VersionCard key={version.id} version={version} busy={busy}
            onEdit={() => setEditingVersion(version)}
            onApprove={() => { if (window.confirm(`核准並發布 ${version.term} v${version.version}？網站上的選課時程與規則會立即更新。`)) act({ action: 'version-approve', term: version.term, version: version.version, confirm: true }, `已發布 v${version.version}。`); }}
            onReject={() => { const reason = window.prompt('拒絕的原因（選填）', ''); if (reason !== null) act({ action: 'version-reject', term: version.term, version: version.version, reason }, `已拒絕 v${version.version}。`); }} />
        ))}
      </div>

      <h2 className="admin-name announce-h"><Globe size={15} aria-hidden="true" /> 公告來源</h2>
      {!data.sources.length && <p className="note">還沒有公告來源。按「新增公告來源」加入教務處的選課公告網址。</p>}
      <div className="admin-poll-grid">
        {data.sources.map((source) => (
          <section key={source.id} className={`admin-card poller ${source.archived ? 'announce-archived' : ''}`}>
            <div className="admin-card-head">
              <span className="avatar" aria-hidden="true"><CalendarClock size={17} /></span>
              <div className="admin-who">
                <div className="admin-name">{source.name}</div>
                <div className="note announce-url">{source.url}</div>
              </div>
              <span className={`poll-state ${source.archived ? '' : !source.enabled ? '' : source.failCount ? 'bad' : 'ok'}`}>{source.archived ? '已封存' : !source.enabled ? '已停用' : source.failCount ? `失敗 ${source.failCount} 次` : source.autoMonitor ? '自動監控' : '只手動'}</span>
            </div>
            <dl className="poll-facts">
              <div><dt>學年度／學期</dt><dd>{source.year || '—'}{source.semester ? `-${source.semester}` : ''}</dd></div>
              <div><dt>類別／類型</dt><dd>{data.choices.categories[source.category]}・{data.choices.types[source.type]}</dd></div>
              <div><dt>排程</dt><dd>{scheduleText(source.schedule, data.choices.modes)}</dd></div>
              <div><dt>最後爬取</dt><dd>{formatTime(source.lastCrawlAt)}</dd></div>
              <div><dt>最後成功</dt><dd>{formatTime(source.lastSuccessAt)}</dd></div>
              <div><dt>下次預計</dt><dd>{formatTime(source.nextCrawlAt)}</dd></div>
              <div><dt>最近結果</dt><dd className={source.error ? 'warn' : ''}>{source.lastResult || '—'}</dd></div>
              {source.notes && <div><dt>備註</dt><dd>{source.notes}</dd></div>}
            </dl>
            <div className="admin-row-actions">
              {!source.archived && <>
                <button type="button" className="btn sm" disabled={busy} onClick={() => act({ action: 'source-run', id: source.id }, `已執行「${source.name}」。`)}><Play size={13} />立即執行</button>
                <button type="button" className="btn sm" disabled={busy} onClick={() => setEditingSource(source)}><Pencil size={13} />編輯</button>
                <button type="button" className="btn sm" disabled={busy} onClick={() => act({ action: 'source-toggle', id: source.id, enabled: !source.enabled }, source.enabled ? '已停用。' : '已啟用。')}>{source.enabled ? <><Pause size={13} />停用</> : <><Play size={13} />啟用</>}</button>
              </>}
              <button type="button" className="btn sm ghost" disabled={busy} onClick={() => act({ action: 'source-archive', id: source.id, archived: !source.archived }, source.archived ? '已取消封存。' : '已封存。')}><Archive size={13} />{source.archived ? '取消封存' : '封存'}</button>
              {source.archived && <button type="button" className="btn sm danger" disabled={busy} onClick={() => { if (window.confirm(`永久刪除「${source.name}」？已擷取的公告與版本會保留。`)) act({ action: 'source-delete', id: source.id }, '已刪除。'); }}><Trash2 size={13} />刪除</button>}
            </div>
          </section>
        ))}
      </div>

      <h2 className="admin-name announce-h">最近更新的公告</h2>
      <section className="admin-card">
        {!data.items.length ? <p className="note">還沒有擷取到公告。</p> : (
          <table className="poll-table">
            <thead><tr><th>公告</th><th>類型</th><th>最後異動</th><th>版本數</th><th /></tr></thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td><b>{item.title || '（無標題）'}</b><a className="note announce-url" href={item.url} target="_blank" rel="noreferrer noopener">{item.url}</a>{item.duplicateOf && <span className="note">（與其他公告內容相同，已略過）</span>}</td>
                  <td>{item.kind === 'pdf' ? 'PDF' : item.kind === 'list' ? '列表' : '網頁'}</td>
                  <td>{formatTime(item.changedAt || item.firstSeenAt)}</td>
                  <td className="mono">{item.versions || 1}</td>
                  <td><button type="button" className="btn ghost sm" disabled={busy} onClick={() => act({ action: 'item-snapshots', itemId: item.id })}><History size={13} />歷史快照</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {snapshots && (
          <div className="announce-snapshots">
            <div className="admin-row-actions"><b>歷史快照（{snapshots.length}）</b><button type="button" className="btn ghost sm" onClick={() => setSnapshots(null)}><X size={13} />關閉</button></div>
            {snapshots.map((snap) => (
              <details key={snap.id}>
                <summary className="note">{formatTime(snap.fetchedAt)}・{snap.change === 'new' ? '新公告' : '內容異動'}・<span className="mono">{String(snap.hash).slice(0, 10)}</span></summary>
                {/* 外部內容一律以純文字顯示 */}
                <pre className="announce-text">{snap.text || '（PDF 或沒有文字內容，請開啟原始檔案）'}</pre>
              </details>
            ))}
          </div>
        )}
      </section>

      <h2 className="admin-name announce-h">版本歷史・{data.term}</h2>
      <div className="admin-poll-grid">
        {data.versions.filter((item) => item.status !== 'pending').map((version) => (
          <VersionCard key={version.id} version={version} busy={busy}
            onRollback={() => { if (window.confirm(`回復到 v${version.version}？會建立一個內容相同的新版本並立即發布。`)) act({ action: 'version-rollback', version: version.version, confirm: true }, `已回復到 v${version.version}。`); }} />
        ))}
        {!data.versions.some((item) => item.status !== 'pending') && <p className="note">這個學期還沒有發布過版本，網站使用程式內建的資料。</p>}
      </div>

      <h2 className="admin-name announce-h">爬蟲執行日誌</h2>
      <section className="admin-card">
        {failedRuns.length > 0 && <p className="note warn">最近 {data.runs.length} 次執行中有 {failedRuns.length} 次失敗。</p>}
        {!data.runs.length ? <p className="note">還沒有執行紀錄。</p> : (
          <table className="poll-table">
            <thead><tr><th>時間</th><th>來源</th><th>觸發</th><th>結果</th><th>請求</th></tr></thead>
            <tbody>
              {data.runs.map((run) => (
                <tr key={run.id}>
                  <td>{formatTime(run.at)}</td>
                  <td>{run.sourceName}</td>
                  <td>{run.trigger === 'admin' ? '管理員' : '排程'}</td>
                  <td className={run.ok ? '' : 'warn'}>{run.ok ? `新增 ${run.newItems}・異動 ${run.changedItems}・待審核 ${run.drafts}` : run.error?.message}{run.warnings?.length ? `（${run.warnings.join('；')}）` : ''}</td>
                  <td className="mono">{run.requests}・{((run.durationMs || 0) / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
