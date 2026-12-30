import { makeHandler } from './handler.ts'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void }

/** I progetti Supabase nuovi espongono le chiavi come JSON {nome: chiave}. */
function apiKey(legacy: string, current: string) {
  const json = Deno.env.get(current)
  const first = json && Object.values(JSON.parse(json) as Record<string, string>)[0]
  return first || need(legacy)
}
function need(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Manca la variabile ${name}`)
  return value
}
Deno.serve(makeHandler({
  url: need('SUPABASE_URL'), region: Deno.env.get('SB_REGION'),
  anonKey: apiKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS'),
  serviceKey: apiKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS'),
  turnId: Deno.env.get('TURN_KEY_ID'), turnToken: Deno.env.get('TURN_KEY_API_TOKEN'),
  photoKey: need('PHOTO_KEY'),
  vapidPublic: need('VAPID_PUBLIC'), vapidPrivate: need('VAPID_PRIVATE'), vapidSubject: need('VAPID_SUBJECT'),
}))
