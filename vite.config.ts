import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the build works at /portrait-crop/ or any other address.
  base: './',
  build: { rolldownOptions: { input: ['index.html', 'multiple.html'] } },
  worker: { format: 'es' },
});
