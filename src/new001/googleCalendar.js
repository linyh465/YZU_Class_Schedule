// src/new001/googleCalendar.js
// F11：直接寫入 Google 日曆（主要日曆）。用 Firebase 的 Google 登入加上 calendar.events 權限取得存取權杖，
// 每堂課建立一個每週重複 18 週的活動（排除國定假日）；同一學期再匯出時，比對課程時段，寫入完成後才移除過期活動。
import { GoogleAuthProvider, reauthenticateWithPopup, signInWithPopup } from 'firebase/auth';
import { PERIOD_TIMES, blocksFor, courseKey, courseName, roomsByCode, teacherName } from './model.js';
import { termKey } from '../lib/termScheduleStore.js';

const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';

/** 取得有 calendar.events 權限的存取權杖（會跳出 Google 同意視窗）。 */
export async function calendarToken(auth) {
  const provider = new GoogleAuthProvider();
  provider.addScope(SCOPE);
  if (auth.currentUser?.email) provider.setCustomParameters({ login_hint: auth.currentUser.email });
  const result = auth.currentUser ? await reauthenticateWithPopup(auth.currentUser, provider) : await signInWithPopup(auth, provider);
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!token) throw Object.assign(new Error('沒有取得 Google 日曆權限。'), { code: 'calendar/no-token' });
  return token;
}

const ymd = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** 純函式：課表 → Google 日曆活動（方便測試）。 */
export function calendarEvents(courses, term, startDate, holidays = [], lang = 'zh') {
  const weekday = startDate.getDay() || 7;
  const tag = termKey(term);
  return blocksFor(courses).map((block) => {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + ((block.day - weekday + 7) % 7));
    const day = ymd(date);
    const [start] = PERIOD_TIMES[block.start];
    const [, end] = PERIOD_TIMES[block.end];
    const room = roomsByCode(block.course)[block.day * 100 + block.start] || '';
    const exdates = holidays
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h) && h >= day && new Date(`${h}T12:00:00Z`).getUTCDay() === new Date(`${day}T12:00:00Z`).getUTCDay())
      .map((h) => `${h.replace(/-/g, '')}T${start.replace(':', '')}00`);
    return {
      summary: courseName(block.course, lang),
      location: room === '地點未定' ? '' : room,
      description: `${courseKey(block.course).replace('_', ' ')}・${teacherName(block.course, lang)}\nYZU Classes ${tag}`,
      start: { dateTime: `${day}T${start}:00`, timeZone: 'Asia/Taipei' },
      end: { dateTime: `${day}T${end}:00`, timeZone: 'Asia/Taipei' },
      recurrence: ['RRULE:FREQ=WEEKLY;COUNT=18', ...(exdates.length ? [`EXDATE;TZID=Asia/Taipei:${exdates.join(',')}`] : [])],
      extendedProperties: { private: { yzuClass: tag, yzuSlot: courseKey(block.course) + "/" + block.day + "/" + block.start } },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
    };
  });
}

async function call(token, url, options = {}) {
  const response = await fetch(url, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) } });
  if (options.method === 'DELETE' && [404, 410].includes(response.status)) return null;
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw Object.assign(new Error(detail?.error?.message || 'Google Calendar HTTP ' + response.status), {
      code: response.status === 403 ? 'calendar/forbidden' : 'calendar/error',
    });
  }
  return response.status === 204 ? null : response.json();
}

/** Identify a slot across exports. Preserve the previous generation until all writes succeed. */
export async function pushToGoogleCalendar(token, events, tag) {
  const existing = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({ privateExtendedProperty: 'yzuClass=' + tag, maxResults: '250', singleEvents: 'false' });
    if (pageToken) query.set('pageToken', pageToken);
    const page = await call(token, API + '?' + query);
    existing.push(...(page.items || []).filter((item) => !item.recurringEventId && item.status !== 'cancelled'));
    pageToken = page.nextPageToken;
  } while (pageToken);

  const bySlot = new Map(existing.map((item) => [item.extendedProperties?.private?.yzuSlot, item]));
  const retained = new Set();
  let written = 0;
  for (const event of events) {
    const props = event.extendedProperties.private;
    const previous = bySlot.get(props.yzuSlot);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(event)));
    const signature = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (previous) retained.add(previous.id);
    if (previous?.extendedProperties?.private?.yzuSignature === signature) continue;
    const body = JSON.stringify({ ...event, extendedProperties: { private: { ...props, yzuSignature: signature } } });
    if (previous) {
      await call(token, API + '/' + encodeURIComponent(previous.id), { method: 'PATCH', headers: { 'If-Match': previous.etag }, body });
    } else {
      await call(token, API, { method: 'POST', body });
    }
    written += 1;
  }
  const obsolete = existing.filter((item) => !retained.has(item.id));
  for (const item of obsolete) {
    await call(token, API + '/' + encodeURIComponent(item.id), { method: 'DELETE', headers: { 'If-Match': item.etag } });
  }
  return { added: written, removed: obsolete.length };
}
