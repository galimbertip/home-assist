import { makeHandler } from './handler.ts'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void }

function need(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Manca la variabile ${name}`)
  return value
}
Deno.serve(makeHandler({
  url: need('SUPABASE_URL'), anonKey: need('SUPABASE_ANON_KEY'), serviceKey: need('SUPABASE_SERVICE_ROLE_KEY'),
  photoKey: need('PHOTO_KEY'),
  vapidPublic: need('VAPID_PUBLIC'), vapidPrivate: need('VAPID_PRIVATE'), vapidSubject: need('VAPID_SUBJECT'),
}))
