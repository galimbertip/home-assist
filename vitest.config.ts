import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { include: ['tests/{db,listen}/**/*.test.ts'], env: loadEnv('', '.', 'VITE_'), testTimeout: 20_000 } })
