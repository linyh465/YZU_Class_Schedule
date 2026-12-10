import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { appVersionUrl, currentAppBuildNumber, isNewerDeployment, normalizeDeploymentVersion } from '../lib/appVersion.js';
import { reportError } from '../lib/errorReporter.js';
import { X } from 'lucide-react';
import { useI18n } from './i18n.js';

// ---------- 晝夜主題 ----------
const THEME_KEY = 'yzu_new001_theme';

export function useTheme() {
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; }
  });
  const [systemNight, setSystemNight] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return undefined;
    const onChange = (event) => setSystemNight(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  const choose = useCallback((next) => {
    setMode(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* 偏好只存在本機 */ }
  }, []);
  const theme = mode === 'system' ? (systemNight ? 'night' : 'day') : mode;
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'night' ? '#0C1016' : '#F4F0E8');
  }, [theme]);
  return { mode, theme, choose, toggle: () => choose(theme === 'night' ? 'day' : 'night') };
}

// ---------- R20：新版本提示 ----------
/** 每 5 分鐘與切回頁面時檢查 version.json；有新版時回傳版本資訊與 apply()（啟用新的 service worker 後重新整理）。 */
export function useAppUpdate() {
  const [latest, setLatest] = useState(null);
  useEffect(() => {
    if (!import.meta.env?.PROD) return undefined;
    const check = async () => {
      if (!navigator.onLine) return;
      try {
        const response = await fetch(appVersionUrl(), { cache: 'no-store' });
        if (!response.ok) return;
        const deployment = normalizeDeploymentVersion(await response.json());
        if (isNewerDeployment(currentAppBuildNumber, deployment)) {
          setLatest(deployment);
          navigator.serviceWorker?.getRegistration?.().then((registration) => registration?.update()).catch(() => {});
        }
      } catch { /* 離線或暫時失敗：下次再檢查 */ }
    };
    check();
    const timer = setInterval(check, 5 * 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  const apply = useCallback(async () => {
    try {
      const registration = await navigator.serviceWorker?.getRegistration?.();
      await registration?.update();
      registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    } catch { /* 仍然重新整理 */ }
    window.location.reload();
  }, []);
  return { latest, apply };
}

// ---------- 提示訊息 ----------
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastHost({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setItems((list) => [...list.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((list) => list.filter((item) => item.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="n1-toasts" role="status" aria-live="polite">
        {items.map((item) => <div key={item.id} className={`n1-toast ${item.kind === 'error' ? 'error' : ''}`}>{item.text}</div>)}
      </div>
    </ToastContext.Provider>
  );
}

// ---------- 錯誤邊界（R38）：一個對話框出錯只影響它自己，不會讓整頁空白 ----------
function ErrorFallback({ onClose, onRetry }) {
  const { t } = useI18n();
  return (
    <div style={{ padding: '8px 0' }} role="alert">
      <h2 style={{ margin: '0 0 6px' }}>{t('errorBoundaryTitle')}</h2>
      <p className="note">{t('errorBoundaryNote')}</p>
      <div className="actions">
        {onClose && <button type="button" className="btn" onClick={onClose}>{t('close')}</button>}
        <button type="button" className="btn primary" onClick={onRetry}>{t('errorBoundaryRetry')}</button>
      </div>
    </div>
  );
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('UI error', error);
    reportError(error, 'react');
  }

  render() {
    if (this.state.error) return <ErrorFallback onClose={this.props.onClose} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

// ---------- 對話框（手機上變成底部抽屜） ----------
export function Dialog({ label, onClose, children, wide = false, sheet = true }) {
  const ref = useRef(null);
  // 一律掛到 .n1 根節點：彈窗若留在側欄（sticky／平板時有 transform）裡，會被右側課表蓋住或被困在側欄內。
  const [host] = useState(() => (typeof document === 'undefined' ? null : document.querySelector('.n1')));
  // 呼叫端多半傳 inline 的 onClose；放進 ref，避免父元件每次重繪都重跑效果、把焦點搶回第一個輸入框。
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    node?.querySelector('input, select, textarea, button:not([data-close])')?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'Tab' && node) {
        const focusables = [...node.querySelectorAll('button, [href], input, select, textarea')].filter((el) => !el.disabled);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables.at(-1);
        if (event.shiftKey && document.activeElement === first) { last.focus(); event.preventDefault(); }
        if (!event.shiftKey && document.activeElement === last) { first.focus(); event.preventDefault(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);
  const node = (
    <div className={`scrim ${sheet ? 'sheet' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        <ErrorBoundary onClose={onClose}>{children}</ErrorBoundary>
      </div>
    </div>
  );
  return host ? createPortal(node, host) : node;
}

export function DialogHead({ kicker, title, sub, onClose, lead = null }) {
  const { t } = useI18n();
  return (
    <div className="dialog-head">
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', minWidth: 0 }}>
        {lead}
        <div style={{ minWidth: 0 }}>
          {kicker && <div className="kicker gold">{kicker}</div>}
          <h2>{title}</h2>
          {sub && <div className="muted" style={{ marginTop: 4 }}>{sub}</div>}
        </div>
      </div>
      <button type="button" className="btn icon ghost" aria-label={t('close')} data-close onClick={onClose}><X size={16} /></button>
    </div>
  );
}

export function initialOf(user, profile, fallback = '訪') {
  const name = profile?.displayName || user?.displayName || user?.email || fallback;
  return [...String(name).trim()][0] || fallback;
}

export function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // 大檔（詳細 PDF）在手機上要較久才開始寫入，晚一點再釋放。
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
