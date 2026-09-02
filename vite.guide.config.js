import { defineConfig } from 'vite';

// Builds the maintenance guide independently. This is useful for validating
// the documentation site without changing the application's multi-page build.
export default defineConfig({
  base: '/YZU_Class_Schedule/',
  build: {
    outDir: 'dist-guide',
    rollupOptions: {
      input: {
        guide: import.meta.dirname + '/guide.html',
      },
    },
  },
});
