import { Calls } from '@home-assist/db/calls'
import { type CallReplies, call, connect, photoFunction } from '@home-assist/db'

export { chime, soundReady } from '@home-assist/db/chime'

export const db = connect(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY)
export const calls = new Calls(db, async (id) =>
  (await photoFunction(db, import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, { call: id })).json())

export async function sendPhoto(event: string, photo: Blob): Promise<{ id: string; notified: boolean }> {
  const res = await photoFunction(db, import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, { event }, photo)
  return res.json()
}

/** Prima si salva l'avviso, poi si prova a notificarlo: la notifica può fallire senza perderlo. */
export async function sendCallAlert(id: string, recipient: string, r: CallReplies): Promise<boolean> {
  await call(db, 'send_call_alert', { p_id: id, p_recipient: recipient, p_money: r.money, p_secrecy: r.secrecy, p_identity: r.identity, p_hurry: r.hurry })
  return push({ alert: id })
}
/** "Chiamami" è già salvato: qui si prova solo ad avvisare il familiare. */
export const sendCallMe = (id: string) => push({ message: id })
async function push(query: Record<string, string>): Promise<boolean> {
  try {
    const res = await photoFunction(db, import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, query)
    return (await res.json()).notified
  } catch { return false }
}

const DEVICE_KEY = 'home-assist.device'
export const localDevice = {
  get: () => localStorage.getItem(DEVICE_KEY),
  set: (id: string) => localStorage.setItem(DEVICE_KEY, id),
}

const italian = () => window.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith('it'))
export const canSpeak = () => !!italian()

/** Legge ad alta voce solo con una voce italiana installata sul dispositivo: nessun testo esce di casa. */
export function speak(text: string) {
  const synth = window.speechSynthesis
  const voice = italian()
  if (!voice) return
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.voice = voice
  u.lang = voice.lang
  u.rate = 0.9
  synth.speak(u)
}
