// 各頁面的共同啟動程式。mode：'main'（依 VITE_MAIN_UI 決定首頁介面）、'classic'（舊版）、'new001'（新版）。
import React from 'react'
import ReactDOM from 'react-dom/client'
import NewApp from './NewApp.jsx'
import LegacySiteRedirect from './components/LegacySiteRedirect.jsx'
import { installErrorReporter } from './lib/errorReporter.js'
import { appRelease, buildLabel } from './lib/appVersion.js'
import './index.css'

const ClassicCloud = React.lazy(() => import('./components/CloudScheduleApp.jsx'))
const New001 = React.lazy(() => import('./new001/Root.jsx'))

/** 首頁要用哪一版：預設新版（new001）；建置時以 VITE_MAIN_UI=classic 才改回舊版。舊版固定留在 /classic。 */
export function mainUi(env = import.meta.env) {
  return env.VITE_MAIN_UI === 'classic' ? 'classic' : 'new001'
}

function pick(mode) {
  if (import.meta.env.VITE_LEGACY_REDIRECT === 'true' && window.location.hostname === 'linyh465.github.io') return LegacySiteRedirect
  const ui = mode === 'main' ? mainUi() : mode
  if (ui === 'new001') return New001
  return import.meta.env.VITE_FIREBASE_CONFIG ? ClassicCloud : NewApp
}

export function boot(mode) {
  // 1.9.0：前端錯誤監控（只在雲端正式站啟用，只送錯誤訊息與程式位置）。
  installErrorReporter({ release: appRelease, build: buildLabel() })
  const Root = pick(mode)
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <React.Suspense fallback={<p className="p-5 text-sm">載入排課系統中…</p>}><Root /></React.Suspense>
    </React.StrictMode>,
  )

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
        scope: import.meta.env.BASE_URL,
      }).catch((error) => {
        console.error('PWA service worker registration failed:', error)
      })
    })
  }
}
