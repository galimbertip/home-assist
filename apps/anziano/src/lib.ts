import { type CallReplies, call, connect, photoFunction } from '@home-assist/db'

export const db = connect(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY)

export async function sendPhoto(event: string, photo: Blob): Promise<{ id: string; notified: boolean }> {
  const res = await photoFunction(db, import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, { event }, photo)
  return res.json()
}

/** Prima si salva l'avviso, poi si prova a notificarlo: la notifica può fallire senza perderlo. */
export async function sendCallAlert(id: string, recipient: string, r: CallReplies): Promise<boolean> {
  await call(db, 'send_call_alert', { p_id: id, p_recipient: recipient, p_money: r.money, p_secrecy: r.secrecy, p_identity: r.identity, p_hurry: r.hurry })
  try {
    const res = await photoFunction(db, import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, { alert: id })
    return (await res.json()).notified
  } catch { return false }
}

const DEVICE_KEY = 'home-assist.device'
export const localDevice = {
  get: () => localStorage.getItem(DEVICE_KEY),
  set: (id: string) => localStorage.setItem(DEVICE_KEY, id),
}

/** Legge ad alta voce solo con una voce italiana installata sul dispositivo: nessun testo esce di casa. */
export function speak(text: string) {
  const synth = window.speechSynthesis
  const voice = synth?.getVoices().find((v) => v.localService && v.lang.startsWith('it'))
  if (!voice) return
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.voice = voice
  u.lang = voice.lang
  u.rate = 0.9
  synth.speak(u)
}

let audio: AudioContext | undefined
/** I browser permettono suono e voce solo dopo il primo tocco. */
export const soundReady = () => navigator.userActivation?.hasBeenActive ?? true

/** Due note brevi: si sentono anche se manca una voce italiana. */
export function chime() {
  if (!soundReady()) return
  try {
    audio ??= new AudioContext()
    void audio.resume()
    for (const [i, hz] of [660, 880].entries()) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      const at = audio.currentTime + i * 0.35
      osc.frequency.value = hz
      gain.gain.setValueAtTime(0.25, at)
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6)
      osc.connect(gain).connect(audio.destination)
      osc.start(at)
      osc.stop(at + 0.6)
    }
  } catch { /* senza audio resta il testo grande */ }
}
