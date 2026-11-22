import React, { useState } from 'react';
import { BellRing, ExternalLink } from 'lucide-react';
import { Dialog, DialogHead, useToast } from './ui.jsx';
import { CATEGORY_LABEL, conflictsWith, courseCategory, courseKey, courseName, credits, formatTimes, selectionMessage, syllabusUrl, teacherName } from './model.js';
import { seatState, seatText } from './seats.js';

export default function CourseDetail({ course, ws, seatsCtx, onClose, onToggle }) {
  const toast = useToast();
  const source = ws.catalogByKey.get(courseKey(course)) || course;
  const added = ws.hasCourse(source);
  const clashes = added ? [] : conflictsWith(source, ws.courses);
  const message = selectionMessage(source);
  const seat = seatsCtx?.board?.[courseKey(source)];
  const watching = seatsCtx?.watches?.some((item) => item.key === courseKey(source));
  const [busy, setBusy] = useState(false);
  const minInterval = seatsCtx?.permissions?.seatWatch?.minIntervalMin || 10;
  const [interval, setIntervalMin] = useState(Math.max(minInterval, 10));

  const toggleWatch = async () => {
    setBusy(true);
    try {
      if (watching) await seatsCtx.unwatch(courseKey(source));
      else await seatsCtx.watch({ key: courseKey(source), deptNo: String(source.dept_no || source.deptNo || ''), name: courseName(source), intervalMin: interval });
      toast(watching ? '已停止追蹤。' : `已追蹤，每 ${interval} 分鐘查一次，有名額會通知你。`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog label={courseName(source)} onClose={onClose}>
      <DialogHead
        kicker={`${courseKey(source).replace('_', ' ')} · ${source.dept_name_s || source.deptName || ''} · ${source.cos_type_name || source.type || ''}`}
        title={courseName(source)}
        sub={source.cos_name && source.cos_name !== courseName(source) ? source.cos_name : null}
        onClose={onClose}
      />
      <div className="facts">
        <div><small>教師</small><b>{teacherName(source)}</b></div>
        <div><small>時間</small><b>{formatTimes(source)}</b></div>
        <div><small>學分・類別</small><b>{credits(source)}・{CATEGORY_LABEL[courseCategory(source)]}</b></div>
      </div>

      {message && (
        <div style={{ marginTop: 16 }}>
          <div className="label">選課訊息</div>
          <p style={{ margin: 0, lineHeight: 1.8 }}>{message}</p>
        </div>
      )}

      {seatsCtx?.permissions?.seatQuery && (
        <div style={{ marginTop: 16 }}>
          <div className="label">選課人數／人數上限</div>
          <div className="row" style={{ paddingTop: 0 }}>
            {seat ? <span className={`seat ${seatState(seat)}`} style={{ fontSize: 14, padding: '3px 10px' }}>{seatText(seat)}</span> : <span className="muted">尚無資料</span>}
            {seat?.at && <span className="note">{seat.at.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 更新</span>}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" disabled={busy || !seatsCtx.signedInSchool} onClick={async () => {
              setBusy(true);
              try { await seatsCtx.refresh([String(source.dept_no || source.deptNo || '')]); toast('已更新人數。'); } catch (error) { toast(error.message, 'error'); } finally { setBusy(false); }
            }}>立即查詢</button>
          </div>
          {!seatsCtx.signedInSchool && <p className="note" style={{ margin: 0 }}>要查即時人數，請先在「我的 → 學校登入（餘額）」登入。</p>}
          {seatsCtx.signedInSchool && seatsCtx.permissions.seatWatch.activeNow && (
            <div className="row">
              <BellRing size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              <span>{watching ? '追蹤中：有名額會通知你' : '額滿時定時查詢'}</span>
              <span style={{ flex: 1 }} />
              {!watching && (
                <select className="field" style={{ width: 120, height: 36 }} aria-label="查詢間隔" value={interval} onChange={(event) => setIntervalMin(Number(event.target.value))}>
                  {Array.from({ length: 12 }, (_, i) => (i + 1) * 5).filter((n) => n >= minInterval).map((n) => <option key={n} value={n}>每 {n} 分鐘</option>)}
                </select>
              )}
              <button type="button" className="btn" disabled={busy} onClick={toggleWatch}>{watching ? '停止追蹤' : '開始追蹤'}</button>
            </div>
          )}
        </div>
      )}

      {clashes.length > 0 && <div className="alert" style={{ marginTop: 16 }}>與 {clashes.map(courseName).join('、')} 衝堂。</div>}

      <div className="actions">
        <a className="btn" href={syllabusUrl(source, ws.term)} target="_blank" rel="noreferrer noopener"><ExternalLink size={15} /> 開啟課綱</a>
        <button type="button" className={`btn ${added ? 'danger' : 'primary'}`} disabled={!added && clashes.length > 0 && !ws.allowConflict} onClick={() => { onToggle(source); if (added) onClose(); }}>
          {added ? '移出課表' : clashes.length ? (ws.allowConflict ? '仍要加入' : '衝堂，無法加入') : '加入課表'}
        </button>
      </div>
    </Dialog>
  );
}
