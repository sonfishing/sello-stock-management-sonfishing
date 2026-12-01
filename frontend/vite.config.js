import { resolve } from "path"
import { defineConfig } from "vite"
import vue from "@vitejs/plugin-vue"

export default defineConfig({
  plugins: [vue()],
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        zerostock: resolve(__dirname, '0stock.html'),
        sscodestock: resolve(__dirname, 'ss_code_stock.html'),
        cstodolist: resolve(__dirname, 'cs_todolist.html'),
        kanban: resolve(__dirname, 'kanban.html'),
        todolist: resolve(__dirname, 'todolist.html'),
        kakao_alert: resolve(__dirname, 'kakao_alert.html'),
        kakao_hook: resolve(__dirname, 'kakao_hook.html'),
        eflex_convert: resolve(__dirname, 'eFlex_convert.html'),
        eflex_import: resolve(__dirname, 'eflex_import.html')
      }
    }
  }
})