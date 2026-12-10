import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  esbuild: { jsx: 'automatic' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: fileURLToPath(new URL('./frontend/main.tsx', import.meta.url)),
      formats: ['es'],
      fileName: () => 'ui/shell.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
