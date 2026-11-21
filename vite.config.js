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
      },
    },
  },
})
