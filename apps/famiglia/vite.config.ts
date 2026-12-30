import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { lan } from '../../lan.ts'
import { online } from '../../online.ts'

export default defineConfig(({ mode }) => ({
  plugins: [react(), online(mode, loadEnv(mode, '../..').VITE_SUPABASE_URL, false)],
  envDir: '../..',
  ...lan(5174, mode),
}))
