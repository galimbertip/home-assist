import { useCallback, useEffect, useRef, useState } from 'react'
import { type DueReminder, type ReminderBoard, call } from '@home-assist/db'
import { db } from './lib.ts'

const POLL_MS = 20_000
const IDLE_MS = 120_000

/** Chiede al database cosa è in scadenza: l'orologio che conta è il suo, non quello del tablet. */
export function useReminders(enabled: boolean) {
  const [due, setDue] = useState<DueReminder[]>([])
  const [board, setBoard] = useState<ReminderBoard>()
  const [offline, setOffline] = useState(false)
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++latest.current
    try {
      const [d, b] = await Promise.all([call<DueReminder[]>(db, 'due_reminders'), call<ReminderBoard>(db, 'reminder_board')])
      if (mine !== latest.current) return // superata da una richiesta o risposta più recente
      setDue(d)
      setBoard(b)
      setOffline(false)
    } catch {
      if (mine === latest.current) setOffline(true)
    }
  }, [])
  /** Toglie subito un promemoria gestito, senza aspettare la rete. */
  const dismiss = useCallback((id: string) => {
    latest.current++
    setDue((list) => list.filter((d) => d.id !== id))
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (!enabled) return
    void refresh()
    const t = setInterval(() => void refresh(), POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [enabled, refresh])
  return { due, board, offline, refresh, dismiss }
}

/** Dopo due minuti senza tocchi esegue `action`. Il conto riparte anche quando cambia `step`. */
export function useIdle(active: boolean, action: () => void, step = '') {
  const latest = useRef(action)
  useEffect(() => { latest.current = action }, [action])
  useEffect(() => {
    if (!active) return
    let t: ReturnType<typeof setTimeout>
    const restart = () => { clearTimeout(t); t = setTimeout(() => latest.current(), IDLE_MS) }
    restart()
    const events = ['pointerdown', 'keydown', 'input'] as const
    events.forEach((e) => window.addEventListener(e, restart))
    return () => { clearTimeout(t); events.forEach((e) => window.removeEventListener(e, restart)) }
  }, [active, step])
}

/** Tiene acceso lo schermo finché l'app è in primo piano. Il sistema può comunque rifiutare. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return
    let lock: WakeLockSentinel | undefined
    let ended = false
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const l = await navigator.wakeLock.request('screen')
        if (ended) await l.release()
        else lock = l
      } catch { /* batteria scarica o permesso negato */ }
    }
    void acquire()
    const again = () => void acquire()
    document.addEventListener('visibilitychange', again)
    return () => { ended = true; document.removeEventListener('visibilitychange', again); void lock?.release() }
  }, [active])
}
