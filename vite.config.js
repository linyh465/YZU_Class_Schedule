import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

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
