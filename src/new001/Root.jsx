import React, { useCallback, useEffect, useState } from 'react';
import { getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import { createTermScheduleState } from '../lib/termScheduleStore.js';
import { useCloudSchedule } from '../lib/useCloudSchedule.js';
import { isSuperAdmin, loadPermissions, resolvePermissions, touchUserDirectory } from '../lib/permissions.js';
import { hasSavedSchedules, mergeWorkspaceBackup, readLocalWorkspaces, validateWorkspaceState } from '../lib/workspaceBackup.js';
import New001App from './App.jsx';

const GUEST_SYNC = { label: '課表存在這台裝置', short: '本機', tone: 'idle', retry: null, banner: null };
const GUEST_PERMISSIONS = resolvePermissions(null, null);

let redirectCompletion;

function useSignIn(auth) {
  const [failed, setFailed] = useState(false);
  const signIn = useCallback(async () => {
    setFailed(false);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      if (error?.code === 'auth/popup-blocked') {
        try { await signInWithRedirect(auth, provider); } catch { setFailed(true); }
      } else if (error?.code !== 'auth/popup-closed-by-user') setFailed(true);
    }
  }, [auth]);
  return { signIn, failed };
}

function Loading({ text }) {
  return <div className="n1" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><p className="muted" role="status">{text}</p></div>;
}

function CloudSynced({ auth, db, user, permissions }) {
  const [state, setState] = useState(createTermScheduleState);
  const [dismissedGuest, setDismissedGuest] = useState(false);
  const { ready, status, errorCode, retry, keepLocal, acceptRemote, hasUnsyncedChanges } = useCloudSchedule({
    db, uid: user.uid, state, replaceState: setState, validateState: validateWorkspaceState,
  });

  useEffect(() => {
    if (!hasUnsyncedChanges) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsyncedChanges]);

  const leave = async () => {
    if (hasUnsyncedChanges && !window.confirm('仍有未同步的變更，確定要登出嗎？')) return;
    await signOut(auth).catch(() => {});
  };

  let guestState = null;
  try { guestState = readLocalWorkspaces(window.localStorage); } catch { guestState = null; }
  const cloudEmpty = ready && !hasSavedSchedules(state);
  const offerGuest = ready && !dismissedGuest && cloudEmpty && guestState && hasSavedSchedules(guestState);

  const labels = {
    loading: ['正在載入雲端課表', '載入中', 'idle'],
    synced: ['課表已同步', '已同步', ''],
    saving: ['同步中', '同步中', 'idle'],
    conflict: ['其他裝置更新了課表', '待處理', 'warn'],
    error: [errorCode === 'schedule/payload-too-large' ? '課表超過雲端上限' : '同步暫時無法完成', '未同步', 'warn'],
  };
  const [label, short, tone] = labels[status] || labels.loading;
  const banner = status === 'conflict' ? (
    <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      其他裝置更新了課表，請選擇要保留的版本。
      <button type="button" className="btn" onClick={() => { if (window.confirm('用這台裝置的版本覆蓋雲端？')) keepLocal(); }}>保留本機</button>
      <button type="button" className="btn" onClick={() => { if (window.confirm('放棄這台裝置未同步的變更，改用雲端？')) acceptRemote(); }}>使用雲端</button>
    </span>
  ) : offerGuest ? (
    <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      這台裝置有未登入時排的課表，要加入你的雲端課表嗎？
      <button type="button" className="btn" onClick={() => { setState((previous) => mergeWorkspaceBackup(previous, guestState)); setDismissedGuest(true); }}>加入</button>
      <button type="button" className="btn ghost" onClick={() => setDismissedGuest(true)}>略過</button>
    </span>
  ) : status === 'error' ? `${label}，會自動重試。` : null;

  if (!ready) return <Loading text="正在載入雲端課表…" />;
  return (
    <New001App account={{
      user, db, permissions, controller: { state, setState },
      sync: { label, short, tone, retry: status === 'error' || status === 'saving' ? retry : null, banner },
      onSignIn: null, onSignOut: leave, isAdmin: isSuperAdmin(user),
    }} />
  );
}

function SignedIn({ auth, db, user }) {
  const [permissions, setPermissions] = useState(null);
  useEffect(() => {
    let alive = true;
    touchUserDirectory(db, user);
    loadPermissions(db, user).then((result) => { if (alive) setPermissions(result); });
    return () => { alive = false; };
  }, [db, user]);
  const leave = () => signOut(auth).catch(() => {});
  if (!permissions) return <Loading text="正在確認帳號權限…" />;
  if (!permissions.schedule) {
    return (
      <div className="n1" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16 }}>
        <p>管理員目前沒有開放此帳號使用課表功能。</p>
        <button type="button" className="btn" onClick={leave}>登出</button>
      </div>
    );
  }
  if (!permissions.sync) {
    return (
      <New001App account={{
        user, db, permissions, controller: null,
        sync: { label: '此帳號未開放雲端同步，課表只存在這台裝置', short: '未開放同步', tone: 'idle', retry: null, banner: null },
        onSignIn: null, onSignOut: leave, isAdmin: isSuperAdmin(user),
      }} />
    );
  }
  return <CloudSynced auth={auth} db={db} user={user} permissions={permissions} />;
}

export default function New001Root() {
  const services = getScheduleFirebase();
  const [user, setUser] = useState(undefined);
  const { signIn, failed } = useSignIn(services?.auth);

  useEffect(() => {
    if (!services) return undefined;
    redirectCompletion ??= getRedirectResult(services.auth).catch(() => null);
    return onAuthStateChanged(services.auth, setUser, () => setUser(null));
  }, [services]);

  if (!services) {
    return <New001App account={{ user: null, db: null, permissions: GUEST_PERMISSIONS, controller: null, sync: GUEST_SYNC, onSignIn: null, onSignOut: null, isAdmin: false }} />;
  }
  if (user === undefined) return <Loading text="載入中…" />;
  if (user) return <SignedIn key={user.uid} {...services} user={user} />;
  return (
    <New001App account={{
      user: null, db: null, permissions: GUEST_PERMISSIONS, controller: null,
      sync: { ...GUEST_SYNC, banner: failed ? 'Google 登入失敗，你仍可用訪客模式。' : null },
      onSignIn: signIn, onSignOut: null, isAdmin: false,
    }} />
  );
}
