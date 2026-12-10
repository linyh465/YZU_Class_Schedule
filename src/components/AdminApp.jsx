import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { ArrowLeft, Bell, Lock, LogOut, Moon, Plus, RefreshCw, Search, Shield, Sun, Trash2 } from 'lucide-react';
import { appCheckHeaders, getScheduleFirebase } from '../lib/firebaseSchedule.js';
import {
  ADMIN_ONLY_FEATURES,
  ALL_USERS_KEY,
  FEATURES,
  INTERVAL_CHOICES,
  isEmailKey,
  readIsAdmin,
  listGrants,
  listUsers,
  normalizeEmail,
  readSeatConfig,
  removeGrant,
  resolvePermissions,
  saveGrant,
  saveSeatConfig,
  SEAT_WATCH_DEFAULT,
} from '../lib/permissions.js';
import { useTheme } from '../new001/ui.jsx';
import { buildLabel, releaseLabel } from '../lib/appVersion.js';
import { AuditPanel, PollingPanel } from './AdminPolling.jsx';
import { CatalogPanel } from './AdminCatalog.jsx';
import { AnnouncePanel } from './AdminAnnounce.jsx';
import { ManualAdmin } from './AdminManual.jsx';
import { ReviewsPanel } from './AdminReviews.jsx';
import { FeedbackPanel, OverviewPanel, SitePanel, SystemPanel } from './AdminSite.jsx';
import { GrantTable } from './AdminGrants.jsx';
import { CredentialsPanel } from './AdminCredentials.jsx';
import { ClientErrorsPanel } from './AdminClientErrors.jsx';
import { ALERT_LEVELS, normalizeAlertPolicy } from '../../shared/alertPolicy.js';
import { CalendarMark } from '../new001/Account.jsx';
import '../new001/new001.css';
import './AdminApp.css';

function toLocalInput(date) {
  if (!date) return '';
  const d = typeof date.toDate === 'function' ? date.toDate() : date;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(date) {
  if (!date) return '';
  const d = typeof date.toDate === 'function' ? date.toDate() : date;
  return d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 三態開關：沿用「所有使用者」/ 開 / 關。「所有使用者」那一列只有開 / 關。 */
function FeatureChoice({ value, onChange, allowInherit, label }) {
  const options = allowInherit
    ? [['inherit', '沿用'], ['on', '開'], ['off', '關']]
    : [['on', '開'], ['off', '關']];
  const current = value === true ? 'on' : value === false ? 'off' : 'inherit';
  return (
    <div role="radiogroup" aria-label={label} className="seg">
      {options.map(([key, text]) => (
        <button key={key} type="button" role="radio" aria-checked={current === key} aria-pressed={current === key}
          onClick={() => onChange(key === 'on' ? true : key === 'off' ? false : undefined)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function grantToForm(grant, isAll) {
  const form = {};
  for (const { key, fallback } of FEATURES) {
    if (grant && key in grant) form[key] = grant[key] === true;
    else if (isAll) form[key] = fallback;
  }
  form.customWatch = isAll || Boolean(grant?.seatWatch);
  const watch = grant?.seatWatch || SEAT_WATCH_DEFAULT;
  form.seatWatch = {
    enabled: watch.enabled === true,
    unlimited: !watch.validFrom && !watch.validUntil,
    validFrom: toLocalInput(watch.validFrom),
    validUntil: toLocalInput(watch.validUntil),
    minIntervalMin: watch.minIntervalMin || SEAT_WATCH_DEFAULT.minIntervalMin,
    maxWatches: watch.maxWatches || SEAT_WATCH_DEFAULT.maxWatches,
  };
  form.note = grant?.note || '';
  return form;
}

function formToSave(form) {
  const result = {};
  for (const { key } of FEATURES) result[key] = form[key];
  if (form.customWatch) {
    const watch = form.seatWatch;
    result.seatWatch = {
      enabled: watch.enabled,
      validFrom: watch.unlimited ? null : fromLocalInput(watch.validFrom),
      validUntil: watch.unlimited ? null : fromLocalInput(watch.validUntil),
      minIntervalMin: watch.minIntervalMin,
      maxWatches: watch.maxWatches,
    };
  }
  result.note = form.note;
  return result;
}

function GrantRow({ entry, allGrant, adminEmail, db, onSaved }) {
  const isAll = entry.key === ALL_USERS_KEY;
  const [form, setForm] = useState(() => grantToForm(entry.grant, isAll));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setForm(grantToForm(entry.grant, isAll));
    setDirty(false);
  }, [entry.grant, isAll]);

  const update = (patch) => {
    setForm((previous) => ({ ...previous, ...patch }));
    setDirty(true);
    setMessage('');
  };
  const updateWatch = (patch) => update({ seatWatch: { ...form.seatWatch, ...patch } });

  const effective = useMemo(() => {
    const preview = formToSave(form);
    const asGrant = { ...preview };
    for (const { key } of FEATURES) if (asGrant[key] === undefined) delete asGrant[key];
    return resolvePermissions(isAll ? null : allGrant, asGrant);
  }, [form, allGrant, isAll]);

  const save = async () => {
    if (form.customWatch && form.seatWatch.enabled && !form.seatWatch.unlimited
      && (!form.seatWatch.validFrom || !form.seatWatch.validUntil)) {
      setMessage('請填寫開始與結束時間，或勾選不限時間。');
      return;
    }
    setBusy(true);
    try {
      await saveGrant(db, entry.key, formToSave(form), adminEmail);
      setDirty(false);
      setMessage('已儲存');
      onSaved();
    } catch (error) {
      setMessage(error?.message?.includes('permission') ? '儲存被拒絕（權限或欄位不符）。' : (error?.message || '儲存失敗。'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`移除 ${entry.key} 的個別設定？之後他會套用「所有使用者」的預設。`)) return;
    setBusy(true);
    try {
      await removeGrant(db, entry.key);
      onSaved();
    } catch (error) {
      setMessage(error?.message || '移除失敗。');
    } finally {
      setBusy(false);
    }
  };

  const active = FEATURES.filter(({ key }) => effective[key]).map(({ label }) => label);
  if (effective.seatWatch.activeNow) active.push('定時查詢（目前有效）');
  const initial = [...(entry.user?.displayName || entry.key)][0]?.toUpperCase() || '?';

  return (
    <li className={`admin-card ${isAll ? 'all' : ''} ${dirty ? 'dirty' : ''}`}>
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true">{isAll ? <Shield size={18} /> : initial}</span>
        <div className="admin-who">
          <div className="admin-name">{isAll ? '所有使用者（預設）' : entry.key}</div>
          <div className="note">
            {isAll ? '每個人都套用這份設定，除非下面另有個別設定。' : entry.user
              ? `${entry.user.displayName || '未提供名稱'}・最近登入 ${formatDate(entry.user.lastSeenAt)}`
              : '尚未登入過；登入後自動套用'}
            {entry.grant?.updatedAt && `・設定更新 ${formatDate(entry.grant.updatedAt)}`}
          </div>
        </div>
        <div className="admin-effective">
          <span className="kicker">生效</span>
          <span>{active.join('、') || '無'}</span>
        </div>
      </div>

      <div className="admin-features">
        {FEATURES.map(({ key, label }) => (
          <div key={key} className="admin-feature">
            <span>{label}</span>
            <FeatureChoice label={label} value={form[key]} allowInherit={!isAll} onChange={(value) => update({ [key]: value })} />
          </div>
        ))}
      </div>

      <fieldset className="admin-watch">
        <legend>定時查詢餘額</legend>
        {!isAll && (
          <label className="admin-check">
            <input type="checkbox" checked={form.customWatch} onChange={(event) => update({ customWatch: event.target.checked })} />
            <span>個別設定（不勾選則沿用所有使用者的設定）</span>
          </label>
        )}
        {form.customWatch && (
          <div className="admin-watch-grid">
            <label className="admin-check">
              <input type="checkbox" checked={form.seatWatch.enabled} onChange={(event) => updateWatch({ enabled: event.target.checked })} />
              <span>允許定時查詢</span>
            </label>
            <label className="admin-inline">
              <span>最短間隔</span>
              <select className="field sm" value={form.seatWatch.minIntervalMin}
                onChange={(event) => updateWatch({ minIntervalMin: Number(event.target.value) })}>
                {INTERVAL_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{minutes} 分鐘</option>)}
              </select>
            </label>
            <label className="admin-inline">
              <span>最多追蹤</span>
              <input type="number" min="1" max="20" className="field sm" style={{ width: 72 }}
                value={form.seatWatch.maxWatches} onChange={(event) => updateWatch({ maxWatches: Number(event.target.value) })} />
              <span>門課</span>
            </label>
            <label className="admin-check">
              <input type="checkbox" checked={form.seatWatch.unlimited} onChange={(event) => updateWatch({ unlimited: event.target.checked })} />
              <span>不限時間</span>
            </label>
            {!form.seatWatch.unlimited && (
              <>
                <label className="admin-stack">
                  <span className="note">開始（台北時間）</span>
                  <input type="datetime-local" className="field sm" value={form.seatWatch.validFrom} onChange={(event) => updateWatch({ validFrom: event.target.value })} />
                </label>
                <label className="admin-stack">
                  <span className="note">結束（台北時間）</span>
                  <input type="datetime-local" className="field sm" value={form.seatWatch.validUntil} onChange={(event) => updateWatch({ validUntil: event.target.value })} />
                </label>
              </>
            )}
          </div>
        )}
      </fieldset>

      <div className="admin-row-actions">
        <input className="field sm" maxLength={200} aria-label="備註" placeholder="備註（例如：同班同學）" value={form.note} onChange={(event) => update({ note: event.target.value })} />
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={save}>{busy ? '處理中…' : '儲存'}</button>
        {!isAll && entry.grant && <button type="button" className="btn ghost danger" disabled={busy} onClick={remove}><Trash2 size={14} />移除個別設定</button>}
        {message && <span role="status" className="note">{message}</span>}
      </div>
    </li>
  );
}

/** 僅限最高管理員的功能：鎖定，不能在這裡開放給其他帳號。 */
function AdminOnlyPanel() {
  return (
    <section className="admin-card locked" aria-label="僅限管理員的功能">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Lock size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">僅限管理員的功能</div>
          <div className="note">這些功能固定只有最高管理員（admin claim）能使用，其他帳號一律關閉，也無法在下方個別開放。</div>
        </div>
      </div>
      <div className="admin-features">
        {ADMIN_ONLY_FEATURES.map(({ key, label, description }) => (
          <div key={key} className="admin-feature locked">
            <div>
              <div>{label}</div>
              <div className="note" style={{ lineHeight: 1.5 }}>{description}</div>
            </div>
            <span className="lock-badge"><Lock size={12} aria-hidden="true" />僅管理員</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 餘額服務設定：管理員 Telegram 通知與學校登入清除時間（寫入 seatConfig/main）。 */
/** R17：管理員通知（Telegram 與寄給管理員的機器人／同步 email）的分級與時段。 */
function AlertPolicyEditor({ value, onChange }) {
  const policy = normalizeAlertPolicy(value);
  const toggle = (field, key) => {
    const list = policy[field].includes(key) ? policy[field].filter((item) => item !== key) : [...policy[field], key];
    onChange({ ...policy, [field]: list });
  };
  return (
    <fieldset className="admin-watch">
      <legend>管理員通知分級</legend>
      <div className="seg" role="radiogroup" aria-label="通知模式">
        {[['always', '任何時間都送'], ['schedule', '安靜時段只送指定項目'], ['paused', '全部暫停']].map(([mode, label]) => (
          <button key={mode} type="button" role="radio" aria-checked={policy.mode === mode} aria-pressed={policy.mode === mode} onClick={() => onChange({ ...policy, mode })}>{label}</button>
        ))}
      </div>
      {policy.mode !== 'paused' && (
        <div className="admin-row-actions" style={{ marginTop: 10 }}>
          <span className="note">{policy.mode === 'schedule' ? '安靜時段以外送：' : '要送的等級：'}</span>
          {ALERT_LEVELS.map(({ key, label, note }) => (
            <label key={key} className="row" style={{ gap: 4 }} title={note}><input type="checkbox" checked={policy.levels.includes(key)} onChange={() => toggle('levels', key)} />{label}</label>
          ))}
        </div>
      )}
      {policy.mode === 'schedule' && (
        <div className="admin-row-actions" style={{ marginTop: 6 }}>
          <span className="note">安靜時段（台北時間）</span>
          <input className="field" style={{ width: 110, flex: '0 0 auto' }} type="time" value={policy.quietStart} onChange={(e) => onChange({ ...policy, quietStart: e.target.value })} />
          <span className="note">到</span>
          <input className="field" style={{ width: 110, flex: '0 0 auto' }} type="time" value={policy.quietEnd} onChange={(e) => onChange({ ...policy, quietEnd: e.target.value })} />
          <span className="note">只送：</span>
          {ALERT_LEVELS.map(({ key, label, note }) => (
            <label key={key} className="row" style={{ gap: 4 }} title={note}><input type="checkbox" checked={policy.quietLevels.includes(key)} onChange={() => toggle('quietLevels', key)} />{label}</label>
          ))}
        </div>
      )}
      <p className="note" style={{ margin: '8px 0 0' }}>錯誤：排程失敗、查詢錯誤。警告：學校登入失效、機器人失敗或暫停、同步失敗。資訊：機器人選上、同步成功、到期清除、緊急停止。一般使用者的通知不受影響。</p>
    </fieldset>
  );
}

function SeatSettings({ db, user }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });

  useEffect(() => {
    let active = true;
    readSeatConfig(db).then((config) => {
      if (!active) return;
      const next = { adminTelegramChatId: config.adminTelegramChatId || '', sessionPurgeAt: toLocalInput(config.sessionPurgeAt), alertPolicy: normalizeAlertPolicy(config.alertPolicy) };
      setForm(next);
      setSaved(next);
    }).catch(() => active && setMessage({ text: '讀取餘額服務設定失敗。', error: true }));
    return () => { active = false; };
  }, [db]);

  if (!form) return message.text ? <div className="alert" role="alert">{message.text}</div> : null;
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  const save = async () => {
    setBusy(true);
    setMessage({ text: '', error: false });
    try {
      await saveSeatConfig(db, { ...form, sessionPurgeAt: fromLocalInput(form.sessionPurgeAt) }, user.email);
      setSaved(form);
      setMessage({ text: '已儲存。伺服器約一分鐘內套用。', error: false });
    } catch (error) {
      setMessage({ text: error.message || '儲存失敗。', error: true });
    } finally {
      setBusy(false);
    }
  };

  const testTelegram = async () => {
    setBusy(true);
    setMessage({ text: '', error: false });
    try {
      const response = await fetch('/api/seats/admin/telegram-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(await appCheckHeaders()) },
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || '測試訊息傳送失敗。');
      setMessage({ text: '已送出測試訊息，請到 Telegram 確認。', error: false });
    } catch (error) {
      setMessage({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card" aria-label="餘額服務設定">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Bell size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">餘額服務設定</div>
          <div className="note">管理員 Telegram 會收到排程錯誤、到期清除、選課機器人與全校同步的通知；學校登入在清除時間一到就全部刪除；選課機器人保存的帳密要到「帳密保存」核准後才會在這個時間刪除。留空時沿用部署設定。</div>
        </div>
      </div>
      <div className="grid2">
        <label>
          <span className="label">管理員 Telegram chat ID</span>
          <input className="field" inputMode="numeric" placeholder="例如 123456789"
            value={form.adminTelegramChatId} onChange={(event) => setForm({ ...form, adminTelegramChatId: event.target.value })} />
        </label>
        <label>
          <span className="label">學校登入清除時間（第三階段結束）</span>
          <input className="field" type="datetime-local"
            value={form.sessionPurgeAt} onChange={(event) => setForm({ ...form, sessionPurgeAt: event.target.value })} />
        </label>
      </div>
      <AlertPolicyEditor value={form.alertPolicy} onChange={(alertPolicy) => setForm({ ...form, alertPolicy })} />
      <div className="admin-row-actions">
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={save}>儲存</button>
        <button type="button" className="btn" disabled={busy || dirty || !saved?.adminTelegramChatId} onClick={testTelegram}
          title={dirty ? '請先儲存' : undefined}>傳送 Telegram 測試訊息</button>
        {message.text && <span role={message.error ? 'alert' : 'status'} className={`note ${message.error ? 'warn' : ''}`}>{message.text}</span>}
      </div>
    </section>
  );
}

const TABS = [['overview', '總覽'], ['site', '公告與維護'], ['grants', '權限設定'], ['polling', '輪詢狀態'], ['catalog', '資料排程'], ['credentials', '帳密保存'], ['announce', '選課公告'], ['audit', '系統紀錄'], ['reviews', '評論審核'], ['feedback', '回饋'], ['system', '系統運行'], ['manual', '使用說明書']];
const TAB_IDS = TABS.map(([id]) => id);

function AdminConsole({ auth, db, user, theme }) {
  const [grants, setGrants] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [filter, setFilter] = useState('');
  const [grantView, setGrantView] = useState('table');
  const [view, setView] = useState(() => (TAB_IDS.includes(window.location.hash.slice(1)) ? window.location.hash.slice(1) : 'overview'));
  const choose = (next) => { setView(next); window.history.replaceState(null, '', `#${next}`); };

  const reload = useCallback(async () => {
    setError('');
    try {
      const [grantList, userList] = await Promise.all([listGrants(db), listUsers(db)]);
      setGrants(grantList);
      setUsers(userList);
    } catch {
      setError('讀取失敗。請確認 firestore.rules 已部署，且你以最高管理員帳號登入。');
      setGrants([]);
    }
  }, [db]);

  useEffect(() => { reload(); }, [reload]);

  const entries = useMemo(() => {
    if (!grants) return [];
    const byKey = new Map(grants.map((grant) => [grant.key, grant]));
    const byEmail = new Map(users.map((item) => [normalizeEmail(item.email), item]));
    const keys = new Set([...byKey.keys(), ...byEmail.keys()].filter((key) => key && key !== ALL_USERS_KEY));
    const list = [...keys].sort().map((key) => ({ key, grant: byKey.get(key) || null, user: byEmail.get(key) || null }));
    const needle = filter.trim().toLowerCase();
    const filtered = needle
      ? list.filter((entry) => entry.key.includes(needle) || String(entry.user?.displayName || '').toLowerCase().includes(needle))
      : list;
    return [{ key: ALL_USERS_KEY, grant: byKey.get(ALL_USERS_KEY) || null, user: null }, ...filtered];
  }, [grants, users, filter]);

  const allGrant = grants?.find((grant) => grant.key === ALL_USERS_KEY) || null;

  const addEmail = () => {
    const key = normalizeEmail(newEmail);
    if (!isEmailKey(key)) return setError('請輸入正確的 email。');
    if (grants?.some((grant) => grant.key === key)) return setError('這個 email 已經有設定。');
    setError('');
    setGrants((previous) => [...(previous || []), { key, __draft: true }]);
    setFilter(key);
    setNewEmail('');
  };

  return (
    <div className="admin-wrap">
      <AdminTopBar user={user} theme={theme} onSignOut={() => signOut(auth)} />
      <div>
        <div className="kicker gold">管理員控制台・{users.length} 位登入過的使用者</div>
        <h1 className="title" style={{ cursor: 'default' }}>{TABS.find(([id]) => id === view)?.[1] || '管理員'}</h1>
        {view === 'grants' && <p className="note" style={{ margin: '6px 0 0' }}>個別設定逐欄覆蓋「所有使用者」；關掉同步會立即拒絕該帳號的雲端讀寫。</p>}
      </div>
      <div className="rule" />

      <nav className="seg admin-tabs" role="tablist" aria-label="管理頁面">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} aria-pressed={view === id} onClick={() => choose(id)}>{label}</button>
        ))}
      </nav>

      {view === 'polling' && <><SeatSettings db={db} user={user} /><PollingPanel user={user} /></>}
      {view === 'catalog' && <CatalogPanel user={user} />}
      {view === 'credentials' && <CredentialsPanel user={user} />}
      {view === 'announce' && <AnnouncePanel user={user} />}
      {view === 'manual' && <ManualAdmin db={db} user={user} />}
      {view === 'audit' && <AuditPanel user={user} />}
      {view === 'overview' && <OverviewPanel user={user} users={users} grants={grants || []} />}
      {view === 'site' && <SitePanel db={db} user={user} />}
      {view === 'system' && <SystemPanel user={user} users={users} />}
      {view === 'system' && <ClientErrorsPanel user={user} />}
      {view === 'feedback' && <FeedbackPanel db={db} />}
      {view === 'reviews' && <ReviewsPanel db={db} users={users} />}
      {view === 'grants' && (<>
      {ADMIN_ONLY_FEATURES.length > 0 && <AdminOnlyPanel />}

      <div className="admin-toolbar">
        <form className="admin-add" onSubmit={(event) => { event.preventDefault(); addEmail(); }}>
          <input className="field" type="email" aria-label="新增指定使用者 email" placeholder="新增指定使用者 email（對方未登入過也可以）"
            value={newEmail} onChange={(event) => setNewEmail(event.target.value)} />
          <button type="submit" className="btn primary"><Plus size={15} />新增</button>
        </form>
        <div className="search admin-filter">
          <Search size={15} aria-hidden="true" />
          <input className="field" aria-label="篩選 email 或名稱" placeholder="篩選 email 或名稱" value={filter} onChange={(event) => setFilter(event.target.value)} />
        </div>
        <button type="button" className="btn" onClick={reload}><RefreshCw size={14} />重新整理</button>
        <div className="seg" role="group" aria-label="檢視方式">
          <button type="button" aria-pressed={grantView === 'table'} onClick={() => setGrantView('table')}>表格</button>
          <button type="button" aria-pressed={grantView === 'cards'} onClick={() => setGrantView('cards')}>卡片</button>
        </div>
      </div>

      {error && <div role="alert" className="alert">{error}</div>}
      {grants && grantView === 'table' && (
        <GrantTable entries={entries} allGrant={allGrant} db={db} adminEmail={user.email} onSaved={reload}
          onEdit={(key) => { setFilter(key); setGrantView('cards'); }} />
      )}
      {!grants ? <p className="muted" role="status">讀取中…</p> : grantView === 'cards' && (
        <ul className="admin-list">
          {entries.map((entry) => (
            <GrantRow key={entry.key} entry={{ ...entry, grant: entry.grant?.__draft ? null : entry.grant }}
              allGrant={allGrant} adminEmail={user.email} db={db} onSaved={reload} />
          ))}
        </ul>
      )}
      </>)}
      <p className="note" style={{ textAlign: 'center' }}>管理員頁面看不到任何人的課表內容、學校密碼或登入 cookie。</p>
      <p className="note mono" style={{ textAlign: 'center', margin: 0 }}>{releaseLabel() || '開發版'}・{buildLabel()}</p>
    </div>
  );
}

function AdminTopBar({ user, theme, onSignOut }) {
  return (
    <header className="admin-top">
      <a className="admin-brand" href="/" aria-label="回到課表">
        <span className="brand-mark" aria-hidden="true"><CalendarMark /></span>
        <span>
          <span className="brand-name">元智排課</span>
          <span className="kicker" style={{ display: 'block' }}>ADMIN CONSOLE</span>
        </span>
      </a>
      <span style={{ flex: 1 }} />
      {user && <span className="note admin-email">{user.email}</span>}
      <button type="button" className="pill icon-pill" onClick={theme.toggle} aria-label="切換晝夜主題" title="切換晝夜主題">
        {theme.theme === 'night' ? <Moon size={14} style={{ color: 'var(--accent)' }} /> : <Sun size={14} style={{ color: 'var(--accent)' }} />}
      </button>
      <a className="pill" href="/"><ArrowLeft size={13} />回課表</a>
      {user && onSignOut && <button type="button" className="pill" onClick={onSignOut}><LogOut size={13} />登出</button>}
    </header>
  );
}

function CenterCard({ theme, user, onSignOut, children }) {
  return (
    <div className="admin-wrap">
      <AdminTopBar user={user} theme={theme} onSignOut={onSignOut} />
      <div className="admin-center">
        <div className="admin-card admin-gate">{children}</div>
      </div>
    </div>
  );
}

export default function AdminApp() {
  // 與首頁相同：登入後記住這台裝置，不會每次關掉瀏覽器就登出。
  const services = getScheduleFirebase({ remember: true });
  const theme = useTheme();
  const [user, setUser] = useState(undefined);
  const [admin, setAdmin] = useState(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!services) return undefined;
    return onAuthStateChanged(services.auth, setUser, () => setUser(null));
  }, [services]);
  // S5：看 ID token 的 admin claim；強制更新一次 token，剛設定 claim 時不必重新登入。
  useEffect(() => {
    let alive = true;
    setAdmin(undefined);
    if (user) readIsAdmin(user, true).then((value) => { if (alive) setAdmin(value); });
    return () => { alive = false; };
  }, [user]);

  let body;
  if (!services) {
    body = <CenterCard theme={theme}><p>此版本未設定 Firebase，無法使用管理員頁面。</p></CenterCard>;
  } else if (user === undefined) {
    body = <CenterCard theme={theme}><p className="muted" role="status">檢查登入狀態…</p></CenterCard>;
  } else if (!user) {
    const enter = async () => {
      setFailed(false);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try { await signInWithPopup(services.auth, provider); } catch (error) {
        if (error?.code === 'auth/popup-blocked') {
          try { await signInWithRedirect(services.auth, provider); } catch { setFailed(true); }
        } else if (error?.code !== 'auth/popup-closed-by-user') setFailed(true);
      }
    };
    body = (
      <CenterCard theme={theme}>
        <div className="kicker gold">ADMIN</div>
        <h1 className="title" style={{ cursor: 'default', fontSize: 28 }}>權限管理</h1>
        <div className="rule" style={{ width: 56, margin: '14px auto' }} />
        <p className="note">請以最高管理員的 Google 帳號登入。登入後這台裝置會記住你，直到按「登出」。</p>
        <button type="button" className="btn primary" style={{ height: 46, width: '100%' }} onClick={enter}>使用 Google 登入</button>
        {failed && <div role="alert" className="alert" style={{ marginTop: 12 }}>登入失敗，請重試。</div>}
      </CenterCard>
    );
  } else if (admin === undefined) {
    body = <CenterCard theme={theme}><p className="muted" role="status">確認管理員身分中…</p></CenterCard>;
  } else if (!admin) {
    body = (
      <CenterCard theme={theme} user={user} onSignOut={() => signOut(services.auth)}>
        <Lock size={22} style={{ color: 'var(--accent)' }} aria-hidden="true" />
        <p>此頁面僅限最高管理員使用。</p>
        <div className="actions" style={{ justifyContent: 'center' }}>
          <a className="btn" href="/">回課表</a>
          <button type="button" className="btn" onClick={() => signOut(services.auth)}>換帳號</button>
        </div>
      </CenterCard>
    );
  } else {
    body = <AdminConsole {...services} user={user} theme={theme} />;
  }

  return <div className="n1 admin" data-theme={theme.theme}>{body}</div>;
}
