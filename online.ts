import type { Plugin } from 'vite'

/** Solo con `--mode online`: scrive `_headers`, le regole di sicurezza che Cloudflare applica alle pagine. */
export function online(mode: string, backend: string): Plugin | false {
  if (mode !== 'online') return false
  if (!backend) throw new Error('Manca VITE_SUPABASE_URL in .env.online')
  const csp = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:",
    `connect-src 'self' ${new URL(backend).origin} ${new URL(backend).origin.replace(/^http/, 'ws')}`, "manifest-src 'self'", "worker-src 'self'",
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ')
  return {
    name: 'online-headers',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: `/*
  Content-Security-Policy: ${csp}
  Permissions-Policy: camera=(self), microphone=(self), geolocation=()
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex, nofollow
` })
    },
  }
}
