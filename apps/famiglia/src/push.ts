import type { SupabaseClient } from '@supabase/supabase-js'
import { call } from '@home-assist/db'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()

/** Vero solo se questo browser è iscritto; riallinea il database, che può aver dimenticato l'indirizzo. */
export async function pushEnabled(db: SupabaseClient) {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const sub = await current()
  if (sub) await call(db, 'save_push_subscription', { p_endpoint: sub.endpoint })
  return !!sub
}

export async function enablePush(db: SupabaseClient) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied')
  await navigator.serviceWorker.register('/sw.js')
  const reg = await navigator.serviceWorker.ready
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: import.meta.env.VITE_VAPID_PUBLIC })
  await call(db, 'save_push_subscription', { p_endpoint: sub.endpoint })
}

/** All'uscita: questo dispositivo non deve più ricevere richieste dell'account. */
export async function disablePush(db: SupabaseClient) {
  if (!pushSupported()) return
  try {
    const sub = await current()
    if (!sub) return
    await call(db, 'delete_push_subscription', { p_endpoint: sub.endpoint })
    await sub.unsubscribe()
  } catch { /* l'uscita non deve bloccarsi */ }
}
