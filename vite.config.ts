import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // GitHub Pages serves this repository at https://rita112025-cpu.github.io/VOID-PROTOCOL/,
  // so built asset paths must start with the repository name (case-sensitive).
  // Side effect: `npm run dev` and `npm run preview` also serve under /VOID-PROTOCOL/.
  base: '/VOID-PROTOCOL/',
  plugins: [react(), tailwindcss()],
});
