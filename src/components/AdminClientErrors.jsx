// src/components/AdminClientErrors.jsx
// 1.9.0 前端錯誤監控（#94）：使用者瀏覽器裡沒被處理的錯誤，依最後發生時間排序（最近 30 天、最多 50 種）。
// 內容已在瀏覽器與伺服器各整理一次：沒有使用者帳號、網址參數、email 或學號。
import React, { useCallback, useEffect, useState } from 'react';
import { Bug, RefreshCw } from 'lucide-react';
import { seatApi } from '../new001/seats.js';

const KIND = { error: '程式錯誤', rejection: '未處理的 Promise', react: '畫面錯誤' };
const fullTime = (value) => (value ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—');

export function ClientErrorsPanel({ user }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try { setData(await seatApi(user, 'GET', 'admin/client-errors')); } catch (e) { setError(e.message || '讀取失敗。'); } finally { setBusy(false); }
  }, [user]);
  useEffect(() => { load(); }, [load]);
  const list = data?.errors || [];
  return (
    <section className="admin-card" aria-label="前端錯誤">
      <div className="admin-card-head">
        <span className="avatar" aria-hidden="true"><Bug size={17} /></span>
        <div className="admin-who">
          <div className="admin-name">前端錯誤（最近 30 天）</div>
          <div className="note">使用者瀏覽器裡沒被處理的錯誤。只收錯誤訊息與程式位置，網址參數、email、學號都已遮掉；同一個錯誤每分鐘最多記一次，次數會累計。完整紀錄也在 Cloud Logging 的 Error Reporting（服務名稱 yzu-web）。</div>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={load}><RefreshCw size={14} />重新整理</button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {!data && !error && <p className="muted" role="status">讀取中…</p>}
      {data && !list.length && <p className="note">最近 30 天沒有前端錯誤。</p>}
      {list.length > 0 && (
        <ul className="admin-errors">
          {list.map((item) => (
            <li key={item.fp}>
              <details>
                <summary>
                  <b className="mono">×{item.count}</b>
                  <span className="admin-error-msg">{item.message}</span>
                  <small className="muted">{KIND[item.kind] || item.kind} · {item.path || '/'} · {item.release ? `v${item.release}` : '版本不明'} · 最後 {fullTime(item.lastAt)}</small>
                </summary>
                {item.stack ? <pre className="admin-error-stack">{item.stack}</pre> : <p className="note">沒有程式位置。</p>}
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
