// src/components/AdminCredentials.jsx
// S1 管理員「帳密保存」：選課機器人帳密的保存數量、預定刪除時間、核准狀態、刪除後剩餘數量與刪除紀錄。
// 到了刪除時間，伺服器只有在管理員核准「這一個刪除時間」之後才會刪除；未核准時會提醒並繼續保留。
// 這個頁面只顯示數量與時間，不會顯示任何帳號或密碼。
import React, { useCallback, useEffect, useState } from 'react';
import { Check, KeyRound, RefreshCw, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react';
import { seatApi } from '../new001/seats.js';
import { formatTime } from './AdminPolling.jsx';

const STATUS = {
  pending: ['尚未核准（到期後會保留並提醒）', 'warn'],
  approved: ['已核准，到期自動刪除', 'ok'],
  done: ['本期已刪除', 'ok'],
};
const TRIGGER = { scheduled: '到期自動刪除', manual: '管理員立即刪除' };

function Stat({ value, label, tone = '' }) {
  return <div className={`admin-stat ${tone}`}><b>{value}</b><span>{label}</span></div>;
}

const fullTime = (value) => (value ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—');

export function CredentialsPanel({ user }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setData(await seatApi(user, 'GET', 'admin/credentials')); } catch (e) { setError(e.message || '讀取失敗。'); }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  const act = async (body, done) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await seatApi(user, 'POST', 'admin/credentials', body);
      setData(result);
      setMessage(typeof done === 'function' ? done(result) : done);
    } catch (e) {
      setError(e.message || '操作失敗。');
      load();
    } finally { setBusy(false); }
  };

  if (!data) return <section className="admin-card">{error ? <div className="alert" role="alert">{error}</div> : <p className="muted" role="status">讀取中…</p>}</section>;

  const [statusText, statusTone] = STATUS[data.status] || [data.status, ''];
  const keys = Object.entries(data.byKey || {});

  const approve = () => {
    if (!window.confirm(`核准在 ${fullTime(data.purgeAt)} 刪除所有保存的帳密？\n目前 ${data.stored} 份，刪除後預計剩 ${data.remainingAfter} 份。\n（之後若修改刪除時間，需要重新核准。）`)) return;
    act({ action: 'approve', purgeAt: data.purgeAt }, '已核准；到了刪除時間會自動刪除。');
  };
  const revoke = () => {
    if (!window.confirm('撤回核准？到了刪除時間將不會刪除，只會提醒。')) return;
    act({ action: 'revoke' }, '已撤回核准。');
  };
  const purgeNow = () => {
    const typed = window.prompt(`立即刪除所有保存的帳密，無法復原，使用者的選課機器人會停止。\n請輸入目前保存的份數（${data.stored}）以確認：`);
    if (typed === null) return;
    if (Number(typed.trim()) !== data.stored) { setError('份數不符，已取消。'); return; }
    act({ action: 'purge-now', confirmCount: data.stored }, (r) => `已刪除 ${r.lastRun?.deleted ?? 0} 份，刪除後剩 ${r.lastRun?.remaining ?? r.stored} 份。`);
  };
  const rotate = () => act({ action: 'rotate' }, (r) => `已重新加密 ${r.rotateResult?.rotated ?? 0} 筆${r.rotateResult?.failed ? `，失敗 ${r.rotateResult.failed} 筆` : ''}${r.needsRotation ? `；還有 ${r.needsRotation} 份待處理，可再按一次` : ''}。`);

  return (
    <div className="admin-catalog">
      <section className="admin-card">
        <div className="admin-card-head">
          <span className="avatar" aria-hidden="true"><KeyRound size={17} /></span>
          <div className="admin-who">
            <div className="admin-name">選課機器人帳密保存</div>
            <div className="note">帳密以 AES-256-GCM 加密保存在伺服器（資料金鑰由 Cloud KMS 保護）。到了刪除時間，必須由管理員核准才會刪除；未核准時只會提醒並繼續保留。這裡只顯示數量，不會顯示任何帳號或密碼。</div>
          </div>
          <span className={`poll-state ${statusTone}`}>{statusText}</span>
        </div>
        <div className="admin-stats">
          <Stat value={data.stored} label="目前保存的帳密（人）" tone={data.stored ? 'warn' : 'ok'} />
          <Stat value={data.willDelete} label="這次刪除會刪掉" />
          <Stat value={data.remainingAfter} label="刪除後預計剩下" tone="ok" />
          <Stat value={data.needsRotation} label="需重新加密" tone={data.needsRotation ? 'warn' : ''} />
        </div>
        <dl className="poll-facts">
          <div><dt>預定刪除時間</dt><dd>{fullTime(data.purgeAt)}{data.due && data.status !== 'done' ? '（已到期）' : ''}</dd></div>
          <div><dt>核准</dt><dd>{data.approval ? `${data.approval.by || '管理員'}・${fullTime(data.approval.at)}` : '尚未核准'}</dd></div>
          <div><dt>接受新帳密</dt><dd>{data.acceptingNew ? '是' : '否（已過刪除時間，不再接受新的帳密）'}</dd></div>
          <div><dt>最早／最近儲存</dt><dd>{formatTime(data.oldestSavedAt)}／{formatTime(data.newestSavedAt)}</dd></div>
          <div><dt>加密金鑰</dt><dd>目前 <span className="mono">{data.currentKey}</span>{keys.length ? `；${keys.map(([id, n]) => `${id}: ${n} 份`).join('、')}` : ''}</dd></div>
        </dl>
        <p className="note">刪除時間沿用「輪詢狀態」頁的「學校登入清除時間」；修改時間後原本的核准會失效，需要重新核准。</p>
        <div className="admin-row-actions">
          {data.status === 'pending' && <button type="button" className="btn primary" disabled={busy} onClick={approve}><Check size={14} />核准到期刪除</button>}
          {data.status === 'approved' && <button type="button" className="btn" disabled={busy} onClick={revoke}><X size={14} />撤回核准</button>}
          <button type="button" className="btn danger" disabled={busy || !data.stored} onClick={purgeNow}><Trash2 size={14} />立即刪除全部</button>
          <button type="button" className="btn" disabled={busy || !data.needsRotation} onClick={rotate}><RotateCcw size={14} />重新加密到目前金鑰</button>
          <span className="spacer" />
          <button type="button" className="btn" disabled={busy} onClick={load}><RefreshCw size={14} />重新整理</button>
        </div>
        {message && <p role="status" className="note ok">{message}</p>}
        {error && <div className="alert" role="alert">{error}</div>}
      </section>

      <h2 className="admin-name announce-h"><ShieldCheck size={15} aria-hidden="true" /> 刪除紀錄</h2>
      <section className="admin-card">
        {!data.history?.length ? <p className="note">還沒有刪除紀錄。</p> : (
          <table className="poll-table">
            <thead><tr><th>執行時間</th><th>方式</th><th>預定時間</th><th>刪除前</th><th>刪除</th><th>刪除後剩</th><th>核准／執行者</th></tr></thead>
            <tbody>
              {data.history.map((run) => (
                <tr key={run.executedAt}>
                  <td>{fullTime(run.executedAt)}</td>
                  <td>{TRIGGER[run.trigger] || run.trigger}</td>
                  <td>{run.purgeAt ? fullTime(run.purgeAt) : '—'}</td>
                  <td className="mono">{run.before}</td>
                  <td className="mono">{run.deleted}</td>
                  <td className="mono">{run.remaining}</td>
                  <td>{run.by || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
