// src/components/AdminGrants.jsx
// 權限設定的表格檢視（R32）與批次套用（R33）。點「編輯」切到原本的卡片檢視。
import React, { useMemo, useState } from 'react';
import { ALL_USERS_KEY, FEATURES, resolvePermissions, saveGrant } from '../lib/permissions.js';

const mark = (value) => (value === true ? '✓' : value === false ? '✕' : '·');

/** 把既有的 grant 轉回 saveGrant 接受的表單，只改 feature 一欄。 */
export function grantWithFeature(grant, feature, value) {
  const form = {};
  for (const { key } of FEATURES) if (grant && typeof grant[key] === 'boolean') form[key] = grant[key];
  form[feature] = value;
  if (grant?.seatWatch) {
    const toDate = (time) => (time?.toDate ? time.toDate() : time || null);
    form.seatWatch = { ...grant.seatWatch, validFrom: toDate(grant.seatWatch.validFrom), validUntil: toDate(grant.seatWatch.validUntil) };
  }
  form.note = grant?.note || '';
  return form;
}

export function GrantTable({ entries, allGrant, db, adminEmail, onSaved, onEdit }) {
  const [picked, setPicked] = useState(() => new Set());
  const [feature, setFeature] = useState(FEATURES[0].key);
  const [value, setValue] = useState('on');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const rows = useMemo(() => entries.filter((entry) => entry.key !== ALL_USERS_KEY), [entries]);
  const allPicked = rows.length > 0 && rows.every((row) => picked.has(row.key));
  const toggle = (key) => setPicked((previous) => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  const apply = async () => {
    const target = value === 'on' ? true : value === 'off' ? false : undefined;
    const label = FEATURES.find((item) => item.key === feature)?.label;
    if (!window.confirm(`把 ${picked.size} 個帳號的「${label}」設為「${value === 'on' ? '開' : value === 'off' ? '關' : '沿用'}」？`)) return;
    setBusy(true);
    setMessage('');
    let done = 0;
    try {
      for (const key of picked) {
        const entry = rows.find((row) => row.key === key);
        await saveGrant(db, key, grantWithFeature(entry?.grant, feature, target), adminEmail);
        done += 1;
      }
      setMessage(`已更新 ${done} 個帳號。`);
      setPicked(new Set());
      onSaved();
    } catch (error) {
      setMessage(`更新到第 ${done + 1} 個時失敗：${error.message || '錯誤'}`);
    } finally { setBusy(false); }
  };

  return (
    <section className="admin-card">
      <div className="admin-row-actions">
        <span className="note">勾選帳號後批次設定：</span>
        <select className="field sm" style={{ flex: '0 0 auto', width: 140 }} value={feature} onChange={(e) => setFeature(e.target.value)} aria-label="功能">
          {FEATURES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
        <div className="seg" role="group" aria-label="設定值">
          {[['inherit', '沿用'], ['on', '開'], ['off', '關']].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={value === key} onClick={() => setValue(key)}>{label}</button>
          ))}
        </div>
        <button type="button" className="btn primary" disabled={busy || !picked.size} onClick={apply}>套用到 {picked.size} 個帳號</button>
        {message && <span className="note" role="status">{message}</span>}
      </div>
      <div className="grant-table-wrap">
        <table className="grant-table">
          <thead>
            <tr>
              <th><input type="checkbox" aria-label="全選" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((row) => row.key)))} /></th>
              <th>帳號</th>
              {FEATURES.map(({ key, label }) => <th key={key} title="個別設定（· 為沿用）／生效">{label}</th>)}
              <th>追蹤</th>
              <th>最後上線</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => {
              const effective = resolvePermissions(allGrant, entry.grant);
              const seen = entry.user?.lastSeenAt?.toDate?.();
              return (
                <tr key={entry.key} className={picked.has(entry.key) ? 'picked' : ''}>
                  <td><input type="checkbox" aria-label={`選取 ${entry.key}`} checked={picked.has(entry.key)} onChange={() => toggle(entry.key)} /></td>
                  <td><div className="grant-email">{entry.key}</div>{entry.user?.displayName && <div className="note">{entry.user.displayName}</div>}</td>
                  {FEATURES.map(({ key }) => (
                    <td key={key} className={effective[key] ? 'on' : 'off'} title={effective[key] ? '生效：開' : '生效：關'}>
                      {mark(entry.grant?.[key])}<small>{effective[key] ? '開' : '關'}</small>
                    </td>
                  ))}
                  <td>{entry.grant?.seatWatch?.enabled ? '自訂' : '沿用'}</td>
                  <td className="note">{seen ? seen.toLocaleDateString('zh-TW') : '—'}</td>
                  <td><button type="button" className="btn ghost sm" onClick={() => onEdit(entry.key)}>編輯</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
