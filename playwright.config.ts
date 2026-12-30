import { defineConfig } from '@playwright/test'
import { loadEnv } from 'vite'

Object.assign(process.env, loadEnv('', '.', 'VITE_'))
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'it-IT',
    actionTimeout: 6_000,
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=device-count=2'] },
  },
  webServer: [
    { command: 'npm run dev:anziano', url: 'http://localhost:5173', reuseExistingServer: true },
    { command: 'npm run dev:famiglia', url: 'http://localhost:5174', reuseExistingServer: true },
  ],
})
