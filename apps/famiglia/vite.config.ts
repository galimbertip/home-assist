import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { lan } from '../../lan.ts'

export default defineConfig(({ mode }) => ({ plugins: [react()], envDir: '../..', ...lan(5174, mode) }))
