// Cifra e consegna le foto della porta e manda le notifiche, anche per telefonate sospette e chiamate. Nessuna dipendenza: solo API web standard.
// Chi può fare cosa lo decide il database, con l'identità di chi chiama.
export interface Env {
  url: string; anonKey: string; serviceKey: string
  photoKey: string // 32 byte in base64
  region?: string // dove sta girando; assente in locale
  turnId?: string; turnToken?: string // server di passaggio per le chiamate; assente in locale
  vapidPublic: string; vapidPrivate: string; vapidSubject: string
}

/** Le foto si trattano solo in questa regione UE (Irlanda). */
const REGION = 'eu-west-1'
const MAX_BYTES = 1_000_000
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-region',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const utf8 = new TextEncoder()
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
function toB64(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const toB64Url = (bytes: Uint8Array) => toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64Url = (s: string) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/'))

const aesKey = (env: Env) => crypto.subtle.importKey('raw', fromB64(env.photoKey), 'AES-GCM', false, ['encrypt', 'decrypt'])

/** L'id della richiesta è autenticato: una foto non può essere spostata su un'altra richiesta. */
export async function encrypt(env: Env, id: string, plain: Uint8Array<ArrayBuffer>) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(id) }, await aesKey(env), plain)
  const out = new Uint8Array(12 + body.byteLength)
  out.set(iv)
  out.set(new Uint8Array(body), 12)
  return toB64(out)
}
export async function decrypt(env: Env, id: string, cipher: string) {
  const data = fromB64(cipher)
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: data.subarray(0, 12), additionalData: utf8.encode(id) }, await aesKey(env), data.subarray(12))
}

/** Notifica VUOTA: il servizio push non riceve né foto né nomi. Il testo generico è nell'app. */
export async function pushRequest(env: Env, endpoint: string, now = Date.now()) {
  const point = fromB64Url(env.vapidPublic) // 0x04 | x | y
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.vapidPrivate, x: toB64Url(point.subarray(1, 33)), y: toB64Url(point.subarray(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const part = (o: object) => toB64Url(utf8.encode(JSON.stringify(o)))
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: env.vapidSubject })}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8.encode(unsigned))
  return new Request(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `vapid t=${unsigned}.${toB64Url(new Uint8Array(signature))}, k=${env.vapidPublic}`,
      TTL: '120', Urgency: 'high', Topic: 'request',
    },
  })
}

class Refused extends Error {}

export function makeHandler(env: Env, send: typeof fetch = fetch) {
  async function rpc<T>(fn: string, args: object, authorization?: string): Promise<T> {
    const key = authorization ? env.anonKey : env.serviceKey
    const res = await send(`${env.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: key, Authorization: authorization ?? `Bearer ${env.serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })
    const text = await res.text()
    if (res.ok) return (text ? JSON.parse(text) : undefined) as T
    let code = ''
    try { code = JSON.parse(text).message } catch { /* risposta non JSON */ }
    if (/^[a-z_]+$/.test(code)) throw new Refused(code)
    if (res.status === 401 || res.status === 403) throw new Refused('not_allowed')
    throw new Error(`${fn}: HTTP ${res.status}`)
  }

  async function notify(endpoints: string[]) {
    const results = await Promise.allSettled(endpoints.map(async (endpoint) => {
      const res = await send(await pushRequest(env, endpoint), { signal: AbortSignal.timeout(4000) })
      if (res.status === 404 || res.status === 410) await rpc('forget_push_endpoint', { p_endpoint: endpoint })
      return res.ok
    }))
    return results.some((r) => r.status === 'fulfilled' && r.value)
  }

  /** Credenziali brevi per il server di passaggio, che inoltra dati cifrati senza poterli leggere. */
  async function iceServers(): Promise<object[]> {
    if (!env.turnId || !env.turnToken) return []
    try {
      const res = await send(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.turnId}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { Authorization: `Bearer ${env.turnToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 2400 }), signal: AbortSignal.timeout(4000), // 40 minuti: una chiamata ne dura 30
      })
      if (res.ok) return (await res.json()).iceServers
      console.error('turn', res.status)
    } catch { console.error('turn', 'non raggiungibile') }
    return []
  }

  return async (req: Request): Promise<Response> => {
    const json = (body: object, status = 200) => Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } })
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
    if (env.region && env.region !== REGION) return json({ error: 'wrong_region' }, 503)
    const auth = req.headers.get('Authorization')
    if (!auth) return json({ error: 'not_allowed' }, 401)
    const params = new URL(req.url).searchParams
    try {
      // Prima si prenota la notifica con l'identità di chi la chiede, poi si leggono i destinatari.
      for (const [param, claim, endpoints] of [
        ['alert', 'claim_call_alert_push', 'call_alert_endpoints'], ['message', 'claim_message_push', 'message_endpoints']] as const) {
        const id = params.get(param)
        if (req.method !== 'POST' || !id) continue
        await rpc(claim, { p_id: id }, auth)
        return json({ notified: await notify(await rpc<string[]>(endpoints, { p_id: id })) })
      }
      const call = params.get('call')
      if (req.method === 'POST' && call) {
        const push = await rpc<boolean>('claim_call_push', { p_id: call }, auth)
        const [notified, ice] = await Promise.all([
          push ? rpc<string[]>('call_endpoints', { p_id: call }).then(notify) : undefined, iceServers()])
        return json({ notified, iceServers: ice })
      }
      if (req.method === 'POST') {
        if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BYTES) return json({ error: 'invalid_photo' }, 413)
        const event = params.get('event')
        // Prima il permesso, poi si legge la foto.
        const id = await rpc<string>('request_photo_review', { p_event: event }, auth)
        const photo = new Uint8Array(await req.arrayBuffer())
        if (photo.length > MAX_BYTES || photo[0] !== 0xff || photo[1] !== 0xd8) return json({ error: 'invalid_photo' }, 400)
        const endpoints = await rpc<string[]>('attach_photo', { p_id: id, p_ciphertext: await encrypt(env, id, photo) })
        return json({ id, notified: await notify(endpoints) })
      }
      if (req.method === 'GET') {
        const id = (params.get('request') ?? '').toLowerCase()
        const cipher = await rpc<string>('open_photo', { p_id: id }, auth)
        return new Response(await decrypt(env, id, cipher), {
          headers: { ...CORS, 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        })
      }
      return json({ error: 'not_found' }, 405)
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, 403)
      console.error('door-photo', e instanceof Error ? e.message : 'errore') // mai foto o identificativi
      return json({ error: 'failed' }, 500)
    }
  }
}
