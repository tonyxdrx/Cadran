import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      outDir: 'sortie/construit',
      rollupOptions: { input: { principal: 'src/principal/index.ts', terminaux: 'src/terminaux/entree.ts' }, output: { format: 'es', entryFileNames: '[name].js' } },
    },
  },
  preload: {
    build: { outDir: 'sortie/construit', emptyOutDir: false, rollupOptions: { input: { pont: 'src/ecran/pont.ts' }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: 'src/ecran',
    plugins: [react()],
    build: { outDir: 'sortie/construit/ecran', rollupOptions: { input: 'src/ecran/index.html' } },
  },
})
