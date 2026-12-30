import { connect } from '@home-assist/db'

export const db = connect(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY)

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
