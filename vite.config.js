import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseWhatsNew } from './scripts/whatsNew.js'

// 網頁顯示的版本號（例如 v1.7.0）取自 package.json；commit 優先用部署環境提供的值，否則讀本機 git。
process.env.VITE_APP_RELEASE ||= JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
if (!process.env.VITE_APP_COMMIT) {
  try { process.env.VITE_APP_COMMIT = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim() } catch { process.env.VITE_APP_COMMIT = '' }
}

// 1.9.0「本版新功能」：CHANGELOG 裡給使用者看的小節，建置時整理成 JSON（只有最新幾版，幾 KB）。
try {
  process.env.VITE_WHATS_NEW = JSON.stringify(parseWhatsNew(readFileSync(new URL('./CHANGELOG.md', import.meta.url), 'utf8')))
} catch {
  process.env.VITE_WHATS_NEW = '[]'
}

// Builds both index.html (main branch) and new.html (new branch) under /YZU_Class_Schedule/
export default defineConfig({
  base: process.env.VITE_SITE_BASE || '/YZU_Class_Schedule/',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: import.meta.dirname + '/index.html',
        new: import.meta.dirname + '/new.html',
        test: import.meta.dirname + '/test.html',
        guide: import.meta.dirname + '/guide.html',
        admin: import.meta.dirname + '/admin.html',
        new001: import.meta.dirname + '/new001.html',
        classic: import.meta.dirname + '/classic.html',
      },
      output: {
        // R48：把 Firebase 與 React 拆成獨立的 vendor 檔，單一檔案不超過 500 KB，部署後沒變的 vendor 也能沿用快取。
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@firebase/firestore') || id.includes('firebase/firestore')) return 'vendor-firestore';
          if (id.includes('@firebase/auth') || id.includes('firebase/auth')) return 'vendor-auth';
          if (id.includes('@firebase') || id.includes('/firebase/')) return 'vendor-firebase';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
})
