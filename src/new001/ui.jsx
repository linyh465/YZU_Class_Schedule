import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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

// ---------- 對話框（手機上變成底部抽屜） ----------
export function Dialog({ label, onClose, children, wide = false, sheet = true }) {
  const ref = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    node?.querySelector('input, select, textarea, button:not([data-close])')?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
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
  }, [onClose]);
  return (
    <div className={`scrim ${sheet ? 'sheet' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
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
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
