// src/components/AdminManual.jsx
// 管理員「使用說明書」：預覽整張星圖，決定是否開放給使用者、開放哪些筆記（存在 siteConfig/manual）。
import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { BookOpen, Eye, Save } from 'lucide-react';
import { MANUAL_GROUPS, MANUAL_NOTES } from '../manual/manualContent.js';
import { saveManualConfig, useManualConfig } from '../manual/manualConfig.js';

const ManualViewer = lazy(() => import('../manual/ManualViewer.jsx'));
const ALL_IDS = MANUAL_NOTES.map((note) => note.id);
// 預設建議：管理員分類以外的筆記。
const SUGGESTED = MANUAL_NOTES.filter((note) => note.group !== 'admin').map((note) => note.id);

export function ManualAdmin({ db, user }) {
  const { config, loaded } = useManualConfig(db);
  const [enabled, setEnabled] = useState(false);
  const [published, setPublished] = useState(() => new Set());
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    setEnabled(config.enabled);
    setPublished(new Set(config.notes));
  }, [loaded, config.enabled, config.notes]);

  const dirty = loaded && (enabled !== config.enabled || [...published].sort().join() !== [...config.notes].sort().join());
  const toggle = (id) => setPublished((set) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleGroup = (groupId, on) => setPublished((set) => {
    const next = new Set(set);
    for (const note of MANUAL_NOTES) if (note.group === groupId) { if (on) next.add(note.id); else next.delete(note.id); }
    return next;
  });
  const shown = useMemo(() => (preview ? MANUAL_NOTES.filter((note) => published.has(note.id)) : MANUAL_NOTES), [preview, published]);
  const save = async () => {
    setBusy(true); setMessage({ text: '', error: false });
    try {
      await saveManualConfig(db, { enabled, notes: ALL_IDS.filter((id) => published.has(id)) }, user.email);
      setMessage({ text: enabled ? `已儲存：開放 ${published.size} 篇給使用者。` : '已儲存：目前不開放給使用者。', error: false });
    } catch (error) {
      setMessage({ text: `儲存失敗：${error?.code === 'permission-denied' ? '請先部署新的 firestore.rules。' : error?.message || '未知錯誤'}`, error: true });
    } finally { setBusy(false); }
  };

  return (
    <div className="admin-catalog">
      <section className="admin-card">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><BookOpen size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">使用說明書・{MANUAL_NOTES.length} 篇筆記、{MANUAL_GROUPS.length} 個分類</div>
            <div className="note">先在這裡看完整的星圖；決定開放時打開總開關並勾選要給使用者看的筆記（清單模式可以整組勾選）。使用者在「工具 → 使用說明書」看到。</div>
          </div>
          <span className={`poll-state ${config.enabled ? 'ok' : 'warn'}`}>{config.enabled ? `已開放 ${config.notes.length} 篇` : '未開放'}</span>
        </div>
        <div className="admin-row-actions">
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            <span>開放給使用者</span>
          </label>
          <button type="button" className="btn" onClick={() => setPublished(new Set(SUGGESTED))}>勾選建議（管理員以外）</button>
          <button type="button" className="btn" onClick={() => setPublished(new Set(ALL_IDS))}>全選</button>
          <button type="button" className="btn" onClick={() => setPublished(new Set())}>全不選</button>
          <button type="button" className="btn" aria-pressed={preview} onClick={() => setPreview(!preview)}><Eye size={14} />{preview ? '顯示全部筆記' : '預覽使用者看到的版本'}</button>
          <button type="button" className="btn primary" disabled={busy || !dirty} onClick={save}><Save size={14} />儲存</button>
          {message.text && <span role={message.error ? 'alert' : 'status'} className={`note ${message.error ? 'warn' : ''}`}>{message.text}</span>}
        </div>
        {preview && !shown.length && <p className="note warn">目前沒有勾選任何筆記，使用者會看不到說明書。</p>}
      </section>
      {shown.length > 0 && (
        <section className="admin-card">
          <Suspense fallback={<p className="muted" role="status">載入星圖…</p>}>
            <ManualViewer key={preview ? 'preview' : 'all'} notes={shown} admin={!preview} published={published} onTogglePublish={toggle} onToggleGroup={toggleGroup} />
          </Suspense>
        </section>
      )}
    </div>
  );
}
