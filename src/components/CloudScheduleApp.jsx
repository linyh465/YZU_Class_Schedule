import React, { useEffect, useState } from 'react';
import { getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import NewApp from '../NewApp.jsx';
import { getScheduleFirebase } from '../lib/firebaseSchedule.js';
import { createTermScheduleState } from '../lib/termScheduleStore.js';
import { useCloudSchedule } from '../lib/useCloudSchedule.js';
import { loadPermissions, readIsAdmin, touchUserDirectory } from '../lib/permissions.js';
import { downloadWorkspaceBackup, hasSavedSchedules, mergeWorkspaceBackup, readLocalWorkspaces, validateWorkspaceState } from '../lib/workspaceBackup.js';

const button = 'rounded-md border border-[#C5B7A6] bg-white px-2.5 py-1 font-semibold hover:bg-[#F2ECE4] disabled:opacity-50';

function AccountBar({ children }) {
  return (
    <div className="relative z-[72] flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 border-b border-[#EAE3D9] bg-[#F6F1E9] px-3 py-1.5 text-xs text-[#3A352F]">
      {children}
    </div>
  );
}

const SYNC_LABELS = {
  loading: '正在載入雲端課表',
  synced: '課表已同步',
  saving: '課表同步中',
  conflict: '其他裝置更新了課表。請選擇要保留的版本。',
  error: '同步暫時無法完成',
};

function SyncedSchedule({ auth, db, user, adminLink }) {
  const [state, setState] = useState(createTermScheduleState);
  const [notice, setNotice] = useState('');
  const { ready, status, errorCode, retry, keepLocal, acceptRemote, hasUnsyncedChanges } = useCloudSchedule({
    db, uid: user.uid, state, replaceState: setState, validateState: validateWorkspaceState,
  });

  useEffect(() => {
    if (!hasUnsyncedChanges) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasUnsyncedChanges]);

  const importGuest = () => {
    try {
      const local = readLocalWorkspaces(window.localStorage);
      if (!hasSavedSchedules(local)) return setNotice('此瀏覽器沒有訪客課表可匯入。');
      setState((previous) => mergeWorkspaceBackup(previous, local));
      setNotice('已加入此瀏覽器的訪客課表。');
    } catch {
      setNotice('無法讀取此瀏覽器的訪客課表。');
    }
  };

  const backup = () => {
    try {
      downloadWorkspaceBackup(state);
    } catch {
      setNotice('無法下載備份，請確認課表格式。');
    }
  };

  const leave = async () => {
    if (hasUnsyncedChanges && !window.confirm('仍有未同步的課表變更。確定要登出並放棄這些變更嗎？')) return;
    try {
      await signOut(auth);
    } catch {
      setNotice('登出失敗，請重試。');
    }
  };

  const syncStatus = errorCode === 'schedule/payload-too-large'
    ? '課表超過雲端儲存上限，請先下載所有學期備份。'
    : SYNC_LABELS[status];
  const accountTools = (
    <AccountBar>
      <span>{user.email || 'Google 帳號'}</span>
      <span role="status">{syncStatus}</span>
      {notice && <span role="status">{notice}</span>}
      {status === 'error' && <button className={button} onClick={() => { setNotice(''); retry(); }}>重試同步</button>}
      {status === 'conflict' && (
        <>
          <button className={button} onClick={() => {
            if (window.confirm('確定要用本機版本覆蓋雲端的所有學期課表嗎？')) {
              setNotice('');
              keepLocal();
            }
          }}>保留本機版本</button>
          <button className={button} onClick={() => {
            if (window.confirm('確定要放棄未同步的變更並載入雲端課表嗎？')) {
              setNotice('');
              acceptRemote();
            }
          }}>載入雲端版本</button>
        </>
      )}
      {ready && <button className={button} onClick={importGuest}>匯入訪客課表</button>}
      {ready && <button className={button} onClick={backup}>下載所有學期</button>}
      {adminLink}
      <button className={button} onClick={leave}>登出</button>
    </AccountBar>
  );

  if (!ready) return <>{accountTools}<p className="p-5 text-sm" role="status">正在等待雲端課表。你也可以登出後使用訪客模式。</p></>;
  return <NewApp storageNamespace="yzu-cloud-preferences" scheduleController={{ state, setState }} accountTools={accountTools} />;
}

function SignedInSchedule({ auth, db, user }) {
  const [permissions, setPermissions] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    touchUserDirectory(db, user);
    loadPermissions(db, user).then((result) => { if (active) setPermissions(result); });
    readIsAdmin(user).then((admin) => { if (active) setIsAdmin(admin); });
    return () => { active = false; };
  }, [db, user]);

  const adminLink = isAdmin ? <a className={button} href="/admin">權限管理</a> : null;
  const leave = () => signOut(auth).catch(() => {});

  if (!permissions) {
    return <AccountBar><span>{user.email || 'Google 帳號'}</span><span role="status">正在確認帳號權限…</span></AccountBar>;
  }
  if (!permissions.schedule) {
    return (
      <>
        <AccountBar>
          <span>{user.email || 'Google 帳號'}</span>
          {adminLink}
          <button className={button} onClick={leave}>登出</button>
        </AccountBar>
        <p className="p-5 text-sm" role="status">管理員目前沒有開放此帳號使用課表功能。登出後仍可用訪客模式。</p>
      </>
    );
  }
  if (!permissions.sync) {
    // 同步被關閉：課表只存在此瀏覽器（與訪客模式相同），rules 也會拒絕雲端讀寫。
    return (
      <NewApp accountTools={(
        <AccountBar>
          <span>{user.email || 'Google 帳號'}</span>
          <span role="status">此帳號未開放雲端同步，課表只存在此瀏覽器。</span>
          {adminLink}
          <button className={button} onClick={leave}>登出</button>
        </AccountBar>
      )} />
    );
  }
  return <SyncedSchedule auth={auth} db={db} user={user} adminLink={adminLink} />;
}

let redirectCompletion;

export default function CloudScheduleApp() {
  const services = getScheduleFirebase();
  const [user, setUser] = useState(undefined);
  const [loginError, setLoginError] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (!services) return undefined;
    let active = true;
    redirectCompletion ??= getRedirectResult(services.auth);
    redirectCompletion.catch(() => { if (active) setLoginError(true); });
    const stop = onAuthStateChanged(services.auth, setUser, () => {
      setLoginError(true);
      setUser(null);
    });
    return () => { active = false; stop(); };
  }, [services]);

  if (!services) return <NewApp />;

  const enter = async () => {
    setSigningIn(true);
    setLoginError(false);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(services.auth, provider);
    } catch (error) {
      if (error?.code === 'auth/popup-blocked') {
        try { await signInWithRedirect(services.auth, provider); } catch { setLoginError(true); }
      } else if (error?.code !== 'auth/popup-closed-by-user') {
        setLoginError(true);
      }
    } finally {
      setSigningIn(false);
    }
  };

  if (user) return <SignedInSchedule key={user.uid} {...services} user={user} />;
  return (
    <NewApp accountTools={(
      <AccountBar>
        {loginError && <span role="alert">Google 登入失敗。你仍可使用訪客模式。</span>}
        <span>登入後可跨裝置同步課表</span>
        <button className={button} disabled={user === undefined || signingIn} onClick={enter}>
          {signingIn ? '登入中…' : '使用 Google 登入'}
        </button>
      </AccountBar>
    )} />
  );
}
