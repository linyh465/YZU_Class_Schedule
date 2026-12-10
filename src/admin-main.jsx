import React from 'react'
import ReactDOM from 'react-dom/client'
import AdminApp from './components/AdminApp.jsx'
import './index.css'
import { installErrorReporter } from './lib/errorReporter.js'
import { appRelease, buildLabel } from './lib/appVersion.js'

installErrorReporter({ release: appRelease, build: buildLabel() })

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AdminApp />
  </React.StrictMode>,
)
