// src/new001/invites.js
// 「分享給他人」：把一張工作表用 email 送給另一個 Google 帳號，對方登入後在課表上方看到邀請，按「接受」加入自己的課表。
// Firestore：sheetInvites/{自動 ID}，格式與 firestore.rules 的 validInvite() 一致。
// 只有寄件人與收件人（email 相符且已驗證）讀得到；接受或拒絕後由收件人刪除，寄件人也可以收回。
import { useCallback, useEffect, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, where } from 'firebase/firestore';
import { createWithQuota } from './writeQuota.js';
import { normalizeEmail, isEmailKey } from '../lib/permissions.js';

export const INVITE_MAX_PAYLOAD = 60_000;
const COLLECTION = 'sheetInvites';
const COURSE_FIELDS = ['id', 'baseId', 'classCode', 'name', 'teacher', 'credits', 'type', 'deptName', 'deptNo', 'term', 'times', 'roomsMap', 'colorClass'];

export class InviteError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** 只留下課表項目需要的欄位，避免把多餘資料送給對方。 */
function cleanCourse(course) {
  const out = {};
  for (const key of COURSE_FIELDS) if (course?.[key] !== undefined) out[key] = course[key];
  return out;
}

/** 解析收到的課程清單；格式不對時回傳 null。 */
export function parseInvitePayload(payload) {
  try {
    const data = JSON.parse(payload);
    const courses = Array.isArray(data?.courses) ? data.courses : null;
    if (!courses || courses.length > 60) return null;
    const clean = courses.filter((course) => course && typeof course === 'object' && (course.id || course.baseId)).map(cleanCourse);
    return clean.length === courses.length ? clean : null;
  } catch {
    return null;
  }
}

function toInvite(snap) {
  const data = snap.data();
  const courses = parseInvitePayload(data.payload);
  return {
    id: snap.id,
    fromUid: data.fromUid,
    fromEmail: data.fromEmail,
    fromName: data.fromName || data.fromEmail,
    toEmail: data.toEmail,
    term: data.term,
    sheetName: data.sheetName,
    courses: courses || [],
    valid: Boolean(courses),
    createdAt: data.createdAt?.toDate?.() || null,
  };
}

/**
 * 收件匣與寄件匣（即時更新）。未登入或沒有驗證過的 email 時不做任何事。
 * 回傳 { incoming, outgoing, send, remove }。
 */
export function useInvites({ user, db }) {
  const email = user?.emailVerified ? normalizeEmail(user.email) : '';
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);

  useEffect(() => {
    if (!db || !user || !email) { setIncoming([]); setOutgoing([]); return undefined; }
    const byTime = (a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0);
    const offIn = onSnapshot(query(collection(db, COLLECTION), where('toEmail', '==', email)),
      (snap) => setIncoming(snap.docs.map(toInvite).sort(byTime)), () => setIncoming([]));
    const offOut = onSnapshot(query(collection(db, COLLECTION), where('fromUid', '==', user.uid)),
      (snap) => setOutgoing(snap.docs.map(toInvite).sort(byTime)), () => setOutgoing([]));
    return () => { offIn(); offOut(); };
  }, [db, user, email]);

  const send = useCallback(async ({ toEmail, term, sheet, fromName }) => {
    if (!db || !user || !email) throw new InviteError('invite/sign-in');
    const target = normalizeEmail(toEmail);
    if (!isEmailKey(target)) throw new InviteError('invite/bad-email');
    if (target === email) throw new InviteError('invite/self');
    const courses = (sheet.courses || []).map(cleanCourse);
    if (!courses.length) throw new InviteError('invite/empty');
    if (courses.length > 60) throw new InviteError('invite/too-large');
    const payload = JSON.stringify({ courses });
    if (payload.length > INVITE_MAX_PAYLOAD) throw new InviteError('invite/too-large');
    if (outgoing.some((item) => item.toEmail === target && item.term === term && item.sheetName === sheet.name)) {
      throw new InviteError('invite/duplicate');
    }
    // S2：與每小時的建立次數一起寫入（超過上限會丟出 quota/exceeded）。
    await createWithQuota(db, user.uid, doc(collection(db, COLLECTION)), {
      fromUid: user.uid,
      fromEmail: email,
      fromName: String(fromName || user.displayName || email).slice(0, 100),
      toEmail: target,
      term,
      sheetName: String(sheet.name || '').slice(0, 40) || '課表',
      payload,
      createdAt: serverTimestamp(),
    }, 'invite');
    return target;
  }, [db, user, email, outgoing]);

  /** 接受、拒絕或收回都是刪除這份邀請。 */
  const remove = useCallback(async (id) => {
    if (!db) return;
    await deleteDoc(doc(db, COLLECTION, id));
  }, [db]);

  return { enabled: Boolean(db && user && email), incoming, outgoing, send, remove };
}
