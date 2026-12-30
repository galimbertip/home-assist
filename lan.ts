import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'vite'

const file = (name: string) => fileURLToPath(new URL(`./certs/${name}`, import.meta.url))

/** Con `--mode lan` l'app è raggiungibile in HTTPS da altri dispositivi di casa; il backend passa da qui. */
export function lan(port: number, mode: string): UserConfig {
  const server = { port, strictPort: true }
  if (mode !== 'lan') return { server }
  if (!existsSync(file('cert.pem'))) throw new Error('Manca certs/cert.pem: vedi README, "Prova su tablet e telefono"')
  return {
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('/supabase') },
    server: {
      ...server,
      host: true,
      https: { cert: readFileSync(file('cert.pem')), key: readFileSync(file('key.pem')) },
      proxy: { '/supabase': { target: 'http://127.0.0.1:54321', rewrite: (p) => p.replace(/^\/supabase/, '') } },
    },
  }
}
