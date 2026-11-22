import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import {
  ALL_USERS_KEY,
  FEATURES,
  INTERVAL_CHOICES,
  isEmailKey,
  isSuperAdmin,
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

const ink = 'text-[#2B2620]';
const quiet = 'text-[#7A6F62]';
const btn = 'rounded-md border border-[#C5B7A6] bg-white px-3 py-1.5 text-sm font-semibold hover:bg-[#F2ECE4] disabled:opacity-50';
const primaryBtn = 'rounded-md border border-[#8B6F3E] bg-[#8B6F3E] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#765C31] disabled:opacity-50';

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
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-[#D8CCBC]">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={current === key}
          onClick={() => onChange(key === 'on' ? true : key === 'off' ? false : undefined)}
          className={`px-2 py-1 text-xs ${current === key ? 'bg-[#2B2620] text-white' : 'bg-white text-[#3A352F] hover:bg-[#F2ECE4]'}`}
        >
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

  return (
    <li className="rounded-lg border border-[#E4DACC] bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className={`font-semibold ${ink}`}>{isAll ? '所有使用者（預設）' : entry.key}</p>
          <p className={`text-xs ${quiet}`}>
            {isAll ? '每個人都套用這份設定，除非下面另有個別設定。' : entry.user
              ? `${entry.user.displayName || '未提供名稱'} · 最近登入 ${formatDate(entry.user.lastSeenAt)}`
              : '尚未登入過；登入後自動套用'}
            {entry.grant?.updatedAt && ` · 設定更新 ${formatDate(entry.grant.updatedAt)}`}
          </p>
        </div>
        <p className={`text-xs ${quiet}`}>
          生效：{FEATURES.filter(({ key }) => effective[key]).map(({ label }) => label).join('、') || '無'}
          {effective.seatWatch.activeNow && '、定時查詢（目前有效）'}
        </p>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(({ key, label }) => (
          <label key={key} className="flex items-center justify-between gap-2 text-sm">
            <span className={ink}>{label}</span>
            <FeatureChoice label={label} value={form[key]} allowInherit={!isAll} onChange={(value) => update({ [key]: value })} />
          </label>
        ))}
      </div>

      <fieldset className="mt-4 rounded-md border border-[#EFE7DB] bg-[#FBF8F3] p-3">
        <legend className={`px-1 text-sm font-semibold ${ink}`}>定時查詢餘額</legend>
        {!isAll && (
          <label className="mb-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.customWatch} onChange={(event) => update({ customWatch: event.target.checked })} />
            <span>個別設定（不勾選則沿用所有使用者的設定）</span>
          </label>
        )}
        {form.customWatch && (
          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.seatWatch.enabled} onChange={(event) => updateWatch({ enabled: event.target.checked })} />
              <span>允許定時查詢</span>
            </label>
            <label className="flex items-center gap-2">
              <span>最短間隔</span>
              <select className="rounded border border-[#D8CCBC] px-2 py-1" value={form.seatWatch.minIntervalMin}
                onChange={(event) => updateWatch({ minIntervalMin: Number(event.target.value) })}>
                {INTERVAL_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{minutes} 分鐘</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span>最多追蹤</span>
              <input type="number" min="1" max="10" className="w-16 rounded border border-[#D8CCBC] px-2 py-1"
                value={form.seatWatch.maxWatches} onChange={(event) => updateWatch({ maxWatches: Number(event.target.value) })} />
              <span>門課</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.seatWatch.unlimited} onChange={(event) => updateWatch({ unlimited: event.target.checked })} />
              <span>不限時間</span>
            </label>
            {!form.seatWatch.unlimited && (
              <>
                <label className="flex flex-col gap-1 sm:col-span-1 lg:col-span-2">
                  <span className={quiet}>開始（台北時間）</span>
                  <input type="datetime-local" className="rounded border border-[#D8CCBC] px-2 py-1"
                    value={form.seatWatch.validFrom} onChange={(event) => updateWatch({ validFrom: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-1 lg:col-span-2">
                  <span className={quiet}>結束（台北時間）</span>
                  <input type="datetime-local" className="rounded border border-[#D8CCBC] px-2 py-1"
                    value={form.seatWatch.validUntil} onChange={(event) => updateWatch({ validUntil: event.target.value })} />
                </label>
              </>
            )}
          </div>
        )}
      </fieldset>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input className="min-w-[12rem] flex-1 rounded border border-[#D8CCBC] px-2 py-1 text-sm" maxLength={200}
          placeholder="備註（例如：同班同學）" value={form.note} onChange={(event) => update({ note: event.target.value })} />
        <button className={primaryBtn} disabled={busy || !dirty} onClick={save}>{busy ? '處理中…' : '儲存'}</button>
        {!isAll && entry.grant && <button className={btn} disabled={busy} onClick={remove}>移除個別設定</button>}
        {message && <span role="status" className={`text-sm ${quiet}`}>{message}</span>}
      </div>
    </li>
  );
}

/** 餘額服務設定：管理員 Telegram 通知與學校登入清除時間（寫入 seatConfig/main）。 */
function SeatSettings({ db, user }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });

  useEffect(() => {
    let active = true;
    readSeatConfig(db).then((config) => {
      if (!active) return;
      const next = { adminTelegramChatId: config.adminTelegramChatId || '', sessionPurgeAt: toLocalInput(config.sessionPurgeAt) };
      setForm(next);
      setSaved(next);
    }).catch(() => active && setMessage({ text: '讀取餘額服務設定失敗。', error: true }));
    return () => { active = false; };
  }, [db]);

  if (!form) return null;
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
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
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
    <section className="mb-6 rounded-lg border border-[#E4DACC] bg-white p-4">
      <h2 className={`mb-1 font-bold ${ink}`}>餘額服務設定</h2>
      <p className={`mb-3 text-xs ${quiet}`}>管理員通知會收到排程錯誤與到期清除的訊息；學校登入在清除時間一到就全部刪除，留空時沿用部署設定。</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className={`mb-1 block ${quiet}`}>管理員 Telegram chat ID</span>
          <input className="w-full rounded border border-[#D8CCBC] px-3 py-1.5" inputMode="numeric" placeholder="例如 123456789"
            value={form.adminTelegramChatId} onChange={(event) => setForm({ ...form, adminTelegramChatId: event.target.value })} />
        </label>
        <label className="text-sm">
          <span className={`mb-1 block ${quiet}`}>學校登入清除時間（第三階段結束）</span>
          <input className="w-full rounded border border-[#D8CCBC] px-3 py-1.5" type="datetime-local"
            value={form.sessionPurgeAt} onChange={(event) => setForm({ ...form, sessionPurgeAt: event.target.value })} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className={primaryBtn} disabled={busy || !dirty} onClick={save}>儲存</button>
        <button className={btn} disabled={busy || dirty || !saved?.adminTelegramChatId} onClick={testTelegram}
          title={dirty ? '請先儲存' : undefined}>傳送 Telegram 測試訊息</button>
        {message.text && <span role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-[#8A3B22]' : quiet}`}>{message.text}</span>}
      </div>
    </section>
  );
}

function AdminConsole({ auth, db, user }) {
  const [grants, setGrants] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [filter, setFilter] = useState('');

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
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DACC] pb-4">
        <div>
          <h1 className={`text-xl font-bold ${ink}`}>YZU Classes 權限管理</h1>
          <p className={`text-sm ${quiet}`}>個別設定逐欄覆蓋「所有使用者」；關掉同步會立即拒絕該帳號的雲端讀寫。</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className={quiet}>{user.email}</span>
          <a className={btn} href="./">回課表</a>
          <button className={btn} onClick={() => signOut(auth)}>登出</button>
        </div>
      </header>

      <SeatSettings db={db} user={user} />

      <div className="mb-4 flex flex-wrap gap-2">
        <input className="min-w-[14rem] flex-1 rounded border border-[#D8CCBC] px-3 py-1.5 text-sm" type="email"
          placeholder="新增指定使用者 email（對方未登入過也可以）" value={newEmail}
          onChange={(event) => setNewEmail(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && addEmail()} />
        <button className={primaryBtn} onClick={addEmail}>新增</button>
        <input className="w-48 rounded border border-[#D8CCBC] px-3 py-1.5 text-sm" placeholder="篩選 email 或名稱"
          value={filter} onChange={(event) => setFilter(event.target.value)} />
        <button className={btn} onClick={reload}>重新整理</button>
      </div>

      {error && <p role="alert" className="mb-3 rounded border border-[#E8C4B8] bg-[#FBEFEA] px-3 py-2 text-sm text-[#8A3B22]">{error}</p>}
      {!grants ? <p className={`text-sm ${quiet}`} role="status">讀取中…</p> : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <GrantRow key={entry.key} entry={{ ...entry, grant: entry.grant?.__draft ? null : entry.grant }}
              allGrant={allGrant} adminEmail={user.email} db={db} onSaved={reload} />
          ))}
        </ul>
      )}
      <p className={`mt-6 text-xs ${quiet}`}>管理員頁面看不到任何人的課表內容、學校密碼或登入 cookie。</p>
    </div>
  );
}

export default function AdminApp() {
  const services = getScheduleFirebase();
  const [user, setUser] = useState(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!services) return undefined;
    return onAuthStateChanged(services.auth, setUser, () => setUser(null));
  }, [services]);

  if (!services) return <p className="p-6 text-sm">此版本未設定 Firebase，無法使用管理員頁面。</p>;
  if (user === undefined) return <p className="p-6 text-sm" role="status">檢查登入狀態…</p>;

  if (!user) {
    const enter = async () => {
      setFailed(false);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try { await signInWithPopup(services.auth, provider); } catch (error) {
        if (error?.code !== 'auth/popup-closed-by-user') setFailed(true);
      }
    };
    return (
      <div className="mx-auto mt-24 max-w-sm space-y-3 p-6 text-center">
        <h1 className={`text-lg font-bold ${ink}`}>權限管理</h1>
        <p className={`text-sm ${quiet}`}>請以最高管理員的 Google 帳號登入。</p>
        <button className={primaryBtn} onClick={enter}>使用 Google 登入</button>
        {failed && <p role="alert" className="text-sm text-[#8A3B22]">登入失敗，請重試。</p>}
      </div>
    );
  }

  if (!isSuperAdmin(user)) {
    return (
      <div className="mx-auto mt-24 max-w-sm space-y-3 p-6 text-center">
        <p className={ink}>此頁面僅限最高管理員使用。</p>
        <div className="flex justify-center gap-2">
          <a className={btn} href="./">回課表</a>
          <button className={btn} onClick={() => signOut(services.auth)}>換帳號</button>
        </div>
      </div>
    );
  }

  return <AdminConsole {...services} user={user} />;
}
