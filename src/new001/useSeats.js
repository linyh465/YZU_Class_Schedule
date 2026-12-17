// src/new001/useSeats.js
// 餘額查詢狀態：共享看板、自己的學校登入與追蹤清單。沒有權限或未登入時全部為空，不發出任何請求。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { termKey } from '../lib/termScheduleStore.js';
import { readMyWatches, readSeatBoard, seatApi } from './seats.js';

const BOARD_REFRESH_MS = 2 * 60_000;

export function useSeats({ user, db, permissions, term }) {
  const enabled = Boolean(user && db && permissions?.seatQuery);
  const key = termKey(term);
  const [board, setBoard] = useState({});
  const [mine, setMine] = useState(null);

  const reloadBoard = useCallback(async () => {
    if (!enabled) return;
    try { setBoard(await readSeatBoard(db, key)); } catch { /* 看板讀不到時保留舊資料 */ }
  }, [db, enabled, key]);

  const reloadMine = useCallback(async () => {
    if (!enabled) return;
    try { setMine(await readMyWatches(db, user.uid)); } catch { setMine(null); }
  }, [db, enabled, user]);

  useEffect(() => {
    if (!enabled) { setBoard({}); setMine(null); return undefined; }
    reloadBoard();
    reloadMine();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reloadBoard(); }, BOARD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, reloadBoard, reloadMine]);

  const expiresAt = mine?.sessionExpiresAt?.toDate ? mine.sessionExpiresAt.toDate() : null;
  const signedInSchool = Boolean(mine?.sessionValid && expiresAt && expiresAt > new Date());
  // 1.9.2：登入逾時、伺服器正在用儲存的帳密自動重新連線（追蹤清單保留）。
  const reconnect = mine?.reconnect || null;
  const reconnecting = Boolean(!signedInSchool && reconnect?.pending && !reconnect?.gaveUp);
  const reconnectNextAt = reconnect?.nextAt?.toDate ? reconnect.nextAt.toDate() : null;
  const watches = useMemo(() => (mine?.term === key ? mine.courses || [] : []), [mine, key]);
  const history = useMemo(() => (Array.isArray(mine?.history) ? mine.history : []), [mine]);

  const putWatches = useCallback(async (courses) => {
    await seatApi(user, 'PUT', 'watches', { term: key, courses: courses.map(({ key: k, deptNo, name, intervalMin }) => ({ key: k, deptNo, name, intervalMin })) });
    await reloadMine();
  }, [key, reloadMine, user]);

  return {
    enabled,
    permissions,
    board,
    watches,
    history,
    signedInSchool,
    reconnecting,
    reconnectNextAt,
    accountHint: mine?.accountHint || '',
    expiresAt,
    reload: () => Promise.all([reloadBoard(), reloadMine()]),
    startLogin: () => seatApi(user, 'POST', 'login/start'),
    /** 選課助手：用伺服器加密保存的帳密連線（不必輸入驗證碼）。 */
    storedLogin: async () => {
      const result = await seatApi(user, 'POST', 'login/stored');
      await reloadMine();
      return result;
    },
    finishLogin: async (payload) => {
      const result = await seatApi(user, 'POST', 'login/finish', payload);
      await reloadMine();
      return result;
    },
    logout: async () => {
      await seatApi(user, 'DELETE', 'session');
      await reloadMine();
    },
    refresh: async (deptNos) => {
      const unique = [...new Set(deptNos.filter(Boolean))].slice(0, 5);
      if (!unique.length) throw Object.assign(new Error('這門課缺少系所資料，無法查詢。'), { code: 'seats/no-dept' });
      const result = await seatApi(user, 'POST', 'refresh', { term: key, deptNos: unique });
      const now = new Date();
      setBoard((previous) => ({ ...previous, ...Object.fromEntries(Object.entries(result.seats).map(([k, s]) => [k, { ...s, at: now }])) }));
      return result;
    },
    watch: (course) => putWatches([...watches.filter((item) => item.key !== course.key), course]),
    unwatch: (courseKey) => putWatches(watches.filter((item) => item.key !== courseKey)),
  };
}
