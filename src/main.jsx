import React from 'react'
import ReactDOM from 'react-dom/client'
import NewApp from './NewApp.jsx'
import LegacySiteRedirect from './components/LegacySiteRedirect.jsx'
import './index.css'

const Root = import.meta.env.VITE_LEGACY_REDIRECT === 'true' && window.location.hostname === 'linyh465.github.io'
  ? LegacySiteRedirect
  : import.meta.env.VITE_FIREBASE_CONFIG
    ? React.lazy(() => import('./components/CloudScheduleApp.jsx'))
    : NewApp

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
