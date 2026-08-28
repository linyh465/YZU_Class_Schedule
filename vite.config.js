import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// New branch config: builds only new.html with /new/ base path
export default defineConfig({
  base: '/YZU_Class_Schedule/new/',
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: {
        main: import.meta.dirname + '/new.html',
      },
    },
  },
})
