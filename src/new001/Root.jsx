import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import { createTermScheduleState } from '../lib/termScheduleStore.js';
import { useCloudSchedule } from '../lib/useCloudSchedule.js';
import { loadPermissions, readIsAdmin, resolvePermissions, touchUserDirectory, withAdminOnlyFeatures } from '../lib/permissions.js';
import { readLocalWorkspaces, validateWorkspaceState } from '../lib/workspaceBackup.js';
import { loginSyncPlan, mergeLocalIntoCloud, readHandled, workspaceSummary, writeHandled } from '../lib/loginSync.js';
import New001App from './App.jsx';
import { I18nProvider, useI18n } from './i18n.js';

function guestSync(t) {
  const [label, short] = t('syncGuest');
  return { label, short, tone: 'idle', retry: null, banner: null };
}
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

function CloudSynced({ auth, db, user, permissions, isAdmin }) {
  const { t } = useI18n();
  const [state, setState] = useState(createTermScheduleState);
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
    if (hasUnsyncedChanges && !window.confirm(t('unsyncedLeave'))) return;
    await signOut(auth).catch(() => {});
  };

  // 這台裝置未登入時排的課表（登入後只讀一次）。
  const guestRef = useRef(undefined);
  if (guestRef.current === undefined) {
    try { guestRef.current = readLocalWorkspaces(window.localStorage); } catch { guestRef.current = null; }
  }
  const guestState = guestRef.current;
  // 雲端載入後決定怎麼處理：只有本機有資料就直接上傳；兩邊都有就讓使用者選。
  const [plan, setPlan] = useState(null);
  // 上傳本機課表（直接上傳、合併、本機覆蓋）時，等雲端確實存好才記下「處理過」；
  // 上傳失敗或還沒存完就離開時，下次登入仍會再上傳或詢問。選「用雲端」不需要上傳，直接記下。
  const pendingHandled = useRef(null);
  useEffect(() => {
    if (!ready || plan) return;
    const next = loginSyncPlan(state, guestState, readHandled(user.uid));
    if (next === 'upload') {
      setState(guestState);
      pendingHandled.current = guestState;
    }
    setPlan(next === 'ask' ? 'ask' : 'done');
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status !== 'synced' || hasUnsyncedChanges || !pendingHandled.current) return;
    writeHandled(user.uid, pendingHandled.current);
    pendingHandled.current = null;
  }, [status, hasUnsyncedChanges, user.uid]);
  const chooseSync = (choice) => {
    if (choice === 'merge') setState((previous) => mergeLocalIntoCloud(previous, guestState));
    if (choice === 'local') setState(guestState);
    if (choice === 'cloud') writeHandled(user.uid, guestState);
    else pendingHandled.current = guestState;
    setPlan('done');
  };
  const syncChoice = plan === 'ask' ? { local: workspaceSummary(guestState), cloud: workspaceSummary(state), choose: chooseSync } : null;

  const labels = {
    loading: [...t('syncLoading'), 'idle'],
    synced: [...t('syncSynced'), ''],
    saving: [...t('syncSaving'), 'idle'],
    conflict: [...t('syncConflict'), 'warn'],
    error: [errorCode === 'schedule/payload-too-large' ? t('syncTooLarge') : t('syncError')[0], t('syncError')[1], 'warn'],
  };
  const [label, short, tone] = labels[status] || labels.loading;
  const banner = status === 'conflict' ? (
    <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      {t('conflictBanner')}
      <button type="button" className="btn" onClick={() => { if (window.confirm(t('keepLocalConfirm'))) keepLocal(); }}>{t('keepLocal')}</button>
      <button type="button" className="btn" onClick={() => { if (window.confirm(t('useCloudConfirm'))) acceptRemote(); }}>{t('useCloud')}</button>
    </span>
  ) : status === 'error' ? t('syncRetrying', label) : null;

  if (!ready) return <Loading text={t('loadingCloud')} />;
  return (
    <New001App account={{
      user, db, permissions, controller: { state, setState },
      sync: { label, short, tone, retry: status === 'error' || status === 'saving' ? retry : null, banner },
      syncChoice,
      onSignIn: null, onSignOut: leave, isAdmin,
    }} />
  );
}

function SignedIn({ auth, db, user }) {
  const { t } = useI18n();
  const [permissions, setPermissions] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    touchUserDirectory(db, user);
    // 最高管理員看 admin claim（S5）；管理員一律擁有所有功能，不受 grants 影響。
    Promise.all([loadPermissions(db, user), readIsAdmin(user)]).then(([result, admin]) => {
      if (!alive) return;
      setIsAdmin(admin);
      setPermissions(withAdminOnlyFeatures(result, admin));
    });
    return () => { alive = false; };
  }, [db, user]);
  const leave = () => signOut(auth).catch(() => {});
  if (!permissions) return <Loading text={t('checkingPermissions')} />;
  if (!permissions.schedule) {
    return (
      <div className="n1" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16 }}>
        <p>{t('noSchedulePermission')}</p>
        <button type="button" className="btn" onClick={leave}>{t('signOut')}</button>
      </div>
    );
  }
  if (!permissions.sync) {
    return (
      <New001App account={{
        user, db, permissions, controller: null,
        sync: { label: t('syncDisabled')[0], short: t('syncDisabled')[1], tone: 'idle', retry: null, banner: null },
        onSignIn: null, onSignOut: leave, isAdmin,
      }} />
    );
  }
  return <CloudSynced auth={auth} db={db} user={user} permissions={permissions} isAdmin={isAdmin} />;
}

export default function New001Root() {
  return <I18nProvider><RootInner /></I18nProvider>;
}

function RootInner() {
  const { t } = useI18n();
  // 登入後記住這台裝置：關掉瀏覽器再回來仍是登入狀態，直到按「登出」。
  const services = getScheduleFirebase({ remember: true });
  const [user, setUser] = useState(undefined);
  const { signIn, failed } = useSignIn(services?.auth);

  useEffect(() => {
    if (!services) return undefined;
    redirectCompletion ??= getRedirectResult(services.auth).catch(() => null);
    return onAuthStateChanged(services.auth, setUser, () => setUser(null));
  }, [services]);

  if (!services) {
    return <New001App account={{ user: null, db: null, permissions: GUEST_PERMISSIONS, controller: null, sync: guestSync(t), onSignIn: null, onSignOut: null, isAdmin: false }} />;
  }
  if (user === undefined) return <Loading text={t('loading')} />;
  if (user) return <SignedIn key={user.uid} {...services} user={user} />;
  return (
    <New001App account={{
      user: null, db: null, permissions: GUEST_PERMISSIONS, controller: null,
      sync: { ...guestSync(t), banner: failed ? t('googleFailed') : null },
      onSignIn: signIn, onSignOut: null, isAdmin: false,
    }} />
  );
}
