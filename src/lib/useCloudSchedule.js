// src/lib/useCloudSchedule.js
// 已登入工作區的雲端同步 hook（React 19）。呼叫端須以帳號作 key 重新掛載，並負責登出前的未同步提示。
//
// 狀態語意：
//   idle     沒有 db 或 uid，不同步
//   loading  等待第一個伺服器 snapshot（ready=false，UI 不可編輯）
//   saving   有本地改動尚未被伺服器確認（debounce 中、寫入中或驗證中）
//   synced   本地與伺服器確認的版本一致
//   error    見 errorCode；可重試的錯誤會自動退避重試，retry() 立即重試／立即同步
//   conflict 他裝置有新版本且本地有未同步改動；本地草稿保留，呼叫 keepLocal() 或 useRemote()
//
// 判斷「本地編輯」的依據是物件 identity：本 hook 傳給 replaceState 的物件不算編輯，
// 因此載入雲端或他裝置資料永遠不會觸發回寫。replaceState 必須原樣存入收到的物件。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSchedule,
  saveSchedule,
  subscribeSchedule,
  SCHEDULE_CONFLICT,
  SCHEDULE_INVALID_REMOTE,
} from './firebaseSchedule.js';

const DEBOUNCE_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

const IDLE_VIEW = Object.freeze({
  ready: false,
  status: 'idle',
  errorCode: null,
  conflictRevision: null,
  hasUnsyncedChanges: false,
});


export function useCloudSchedule({ db, uid, state, replaceState, validateState }) {
  const [view, setView] = useState(IDLE_VIEW);
  const stateRef = useRef(state);
  const fnsRef = useRef({ replaceState, validateState });
  const sessionRef = useRef(null);

  useEffect(() => {
    fnsRef.current = { replaceState, validateState };
  });

  // 本地狀態變更：與 base 不同 identity 才視為編輯，debounce 後寫入。
  useEffect(() => {
    stateRef.current = state;
    const s = sessionRef.current;
    if (!s) return;
    if (canSave(s) && state !== s.base.state) schedule(s, DEBOUNCE_MS);
    publish(s);
  }, [state]);

  useEffect(() => {
    if (!db || !uid) return undefined;
    const s = {
      alive: true,
      db,
      uid,
      stateRef,
      fnsRef,
      setView,
      blank: stateRef.current, // 空 doc 時保留的新空白狀態
      ready: false,
      base: { revision: 0, payload: null, state: stateRef.current }, // 本地所依據的伺服器版本

      remote: null, // 最新已知的伺服器版本
      unconfirmed: [], // 結果未知或寫入中的嘗試，用來辨識自己的 echo，避免假衝突
      inFlight: false,
      verifying: false,
      conflict: null,
      blocked: false, // 遠端資料無法驗證時暫停寫入，避免覆蓋（例如較新 schema）
      saveError: null,
      syncError: null,
      listening: false,
      unsubscribe: null,
      debounce: null,
      retryTimer: null,
      backoff: 0,
    };
    sessionRef.current = s;
    publish(s);
    listen(s);

    const onOnline = () => {
      if (s.saveError?.retryable || !s.listening || !s.ready) retryNow(s);
    };
    window.addEventListener('online', onOnline);
    return () => {
      s.alive = false;
      s.unsubscribe?.();
      clearTimeout(s.debounce);
      clearTimeout(s.retryTimer);
      window.removeEventListener('online', onOnline);
      if (sessionRef.current === s) sessionRef.current = null;
    };
  }, [db, uid]);


  const retry = useCallback(() => withSession(sessionRef, retryNow), []);
  const keepLocal = useCallback(() => withSession(sessionRef, resolveKeepLocal), []);
  const useRemote = useCallback(() => withSession(sessionRef, resolveUseRemote), []);

  const current = db && uid ? view : IDLE_VIEW;
  // acceptRemote 與 useRemote 相同；在事件處理器中直接呼叫時可避開 rules-of-hooks lint 誤判。
  return { ...current, retry, keepLocal, useRemote, acceptRemote: useRemote };
}

// ---------- session 邏輯（純函式，皆以 session 物件 s 為參數） ----------

function withSession(ref, fn) {
  const s = ref.current;
  if (s?.alive) fn(s);
}

const latest = (s) => s.stateRef.current;
const isDirty = (s) => latest(s) !== s.base.state;
const canSave = (s) => s.alive && s.ready && !s.conflict && !s.blocked;
const errorInfo = (err) => ({
  code: typeof err?.code === 'string' ? err.code : 'schedule/unknown',
  retryable: Boolean(err?.retryable),
});

function serialize(value) {
  try {
    const out = JSON.stringify(value);
    return typeof out === 'string' ? out : null;
  } catch {
    return null;
  }
}


function publish(s) {
  if (!s.alive) return;
  const error = s.saveError ?? s.syncError;
  const unsynced = s.ready && (s.inFlight || s.verifying || isDirty(s) || Boolean(s.conflict));
  let status;
  if (!s.ready) status = error ? 'error' : 'loading';
  else if (s.conflict) status = 'conflict';
  else if (error) status = 'error';
  else status = unsynced ? 'saving' : 'synced';
  const next = {
    ready: s.ready,
    status,
    errorCode: error?.code ?? null,
    conflictRevision: s.conflict ? s.conflict.revision : null,
    hasUnsyncedChanges: unsynced,
  };
  s.setView((prev) =>
    Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next,
  );
}

function schedule(s, delay) {
  clearTimeout(s.debounce);
  s.debounce = setTimeout(() => {
    s.debounce = null;
    flush(s);
  }, delay);
}

function scheduleRetry(s) {
  clearTimeout(s.retryTimer);

  s.backoff = Math.min(MAX_BACKOFF_MS, s.backoff ? s.backoff * 2 : 2000);
  const delay = Math.round(s.backoff * (0.8 + Math.random() * 0.4));
  s.retryTimer = setTimeout(() => {
    s.retryTimer = null;
    flush(s);
  }, delay);
}

function prune(s) {
  s.unconfirmed = s.unconfirmed.filter((u) => u.revision > s.base.revision);
}

function listen(s) {
  s.unsubscribe?.();
  s.listening = true;
  try {
    s.unsubscribe = subscribeSchedule(
      s.db,
      s.uid,
      (record) => onServerRecord(s, record, false),
      (err) => {
        if (!s.alive) return;
        if (err.code === SCHEDULE_INVALID_REMOTE) {
          s.blocked = true;
        } else {
          s.listening = false;
          s.unsubscribe = null;
        }
        s.syncError = errorInfo(err);
        publish(s);
      },
    );

  } catch (err) {
    s.listening = false;
    s.syncError = errorInfo(err);
    publish(s);
  }
}

/** 套用遠端資料（不回寫）。驗證失敗時暫停寫入並回傳 false。 */
function applyRemote(s, record) {
  let next;
  try {
    next =
      record.payload === null
        ? s.blank
        : s.fnsRef.current.validateState(JSON.parse(record.payload));
  } catch {
    s.blocked = true;
    s.syncError = { code: SCHEDULE_INVALID_REMOTE, retryable: false };
    return false;
  }
  s.blocked = false;
  s.syncError = null;
  s.base = { revision: record.revision, payload: record.payload, state: next };
  prune(s);
  s.stateRef.current = next;
  s.fnsRef.current.replaceState(next);
  return true;
}

function onServerRecord(s, record, authoritative) {
  if (!s.alive) return;
  const prev = s.remote;

  if (
    !authoritative && s.ready && prev?.handled &&
    prev.revision === record.revision && prev.payload === record.payload
  ) {
    return; // 重複的 snapshot（例如 metadata 變化）
  }
  s.remote = { revision: record.revision, payload: record.payload, handled: false };
  if (s.ready) {
    reconcile(s, authoritative);
    return;
  }
  s.remote.handled = true;
  if (record.revision === 0) {
    // 空 doc：維持新的空白，不寫入
    s.base = { revision: 0, payload: null, state: latest(s) };
    s.blocked = false;
    s.syncError = null;
    s.ready = true;
  } else if (applyRemote(s, record)) {
    s.ready = true;
  }
  publish(s);
}

/**
 * 比對最新伺服器版本與本地 base。
 * authoritative=true 表示來自伺服器 read（transaction 衝突後），可信任較低 revision（例如被刪除後重建）。
 */
function reconcile(s, authoritative = false) {
  const remote = s.remote;
  if (!s.alive || !s.ready || s.inFlight || s.verifying || !remote) {
    publish(s);

    return;
  }
  if (remote.handled) {
    // 已處理過的遠端版本不因本地 base 前進而重新判斷（避免假衝突）
    if (canSave(s) && isDirty(s) && !s.debounce && !s.retryTimer) schedule(s, DEBOUNCE_MS);
    publish(s);
    return;
  }
  remote.handled = true;
  if (s.conflict) {
    if (authoritative || remote.revision > s.conflict.revision) s.conflict = remote;
    publish(s);
    return;
  }
  const base = s.base;
  const same = remote.revision === base.revision && remote.payload === base.payload;
  const stale = !authoritative && remote.revision !== 0 && remote.revision < base.revision;

  if (same) {
    s.blocked = false;
    s.syncError = null;
  } else if (!stale) {
    const own = s.unconfirmed.find(
      (u) => u.revision === remote.revision && u.payload === remote.payload,
    );
    if (own) {
      // 自己的寫入（snapshot 先於 ack 到達，或 ack 遺失）
      s.base = own;
      prune(s);
      s.saveError = null;
      s.backoff = 0;
      clearTimeout(s.retryTimer);

      s.retryTimer = null;
    } else if (!isDirty(s)) {
      applyRemote(s, remote);
    } else if (serialize(latest(s)) === remote.payload) {
      s.base = { revision: remote.revision, payload: remote.payload, state: latest(s) };
      prune(s);
    } else {
      s.conflict = remote;
      clearTimeout(s.debounce);
      s.debounce = null;
    }
  }
  if (canSave(s) && isDirty(s) && !s.debounce && !s.retryTimer) schedule(s, DEBOUNCE_MS);
  publish(s);
}

async function flush(s) {
  clearTimeout(s.debounce);
  s.debounce = null;
  if (!canSave(s) || s.inFlight || s.verifying) return;
  const local = latest(s);
  if (local === s.base.state) {
    publish(s);
    return;
  }
  const payload = serialize(local);
  if (payload === null) {
    s.saveError = { code: 'schedule/serialize-failed', retryable: false };
    publish(s);
    return;
  }
  if (payload === s.base.payload) {

    s.base = { ...s.base, state: local };
    s.saveError = null;
    publish(s);
    return;
  }

  const expected = s.base.revision;
  s.unconfirmed.push({ revision: expected + 1, payload, state: local });
  s.inFlight = true;
  publish(s);
  try {
    const revision = await saveSchedule(s.db, s.uid, payload, expected);
    if (!s.alive) return;
    s.inFlight = false;
    s.saveError = null;
    s.backoff = 0;
    clearTimeout(s.retryTimer);
    s.retryTimer = null;
    if (revision >= s.base.revision) {
      s.base = { revision, payload, state: local };
      prune(s);
    }
  } catch (err) {
    if (!s.alive) return;
    s.inFlight = false;
    if (err?.code === SCHEDULE_CONFLICT) {
      await verifyFromServer(s);
      return;
    }
    s.saveError = errorInfo(err);
    if (s.saveError.retryable) scheduleRetry(s);
  }

  reconcile(s);
}

/** 以伺服器 read 取得權威版本，再交給 reconcile 判斷是自己的寫入、可直接採用或真正衝突。 */
async function verifyFromServer(s) {
  s.verifying = true;
  publish(s);
  let record;
  try {
    record = await getSchedule(s.db, s.uid);
  } catch (err) {
    if (!s.alive) return;
    s.verifying = false;
    const info = errorInfo(err);
    if (info.code === SCHEDULE_INVALID_REMOTE) {
      s.blocked = true;
      s.syncError = info;
    } else if (!s.ready) {
      s.syncError = info;
    } else {
      s.saveError = info;
      if (info.retryable) scheduleRetry(s);
    }
    publish(s);
    return;
  }
  if (!s.alive) return;
  s.verifying = false;
  s.saveError = null;
  onServerRecord(s, record, true);
}


function retryNow(s) {
  clearTimeout(s.retryTimer);
  s.retryTimer = null;
  s.backoff = 0;
  if (!s.listening) listen(s);
  if (!s.ready || s.blocked) {
    if (!s.verifying) verifyFromServer(s);
    return;
  }
  s.saveError = null;
  flush(s);
}

/** 保留本機：以衝突時的遠端 revision 為基準重新寫入本地草稿。 */
function resolveKeepLocal(s) {
  const remote = s.conflict;
  if (!remote) return;
  s.conflict = null;
  s.blocked = false;
  s.syncError = null;
  s.saveError = null;
  s.base = { revision: remote.revision, payload: remote.payload, state: null };
  prune(s);
  publish(s);
  flush(s);
}

/** 使用雲端：捨棄本地草稿，套用衝突時（或其後更新）的遠端版本。 */
function resolveUseRemote(s) {
  const remote = s.conflict;
  if (!remote) return;
  s.conflict = null;

  s.saveError = null;
  clearTimeout(s.debounce);
  s.debounce = null;
  if (applyRemote(s, remote)) reconcile(s);
  else publish(s);
}
