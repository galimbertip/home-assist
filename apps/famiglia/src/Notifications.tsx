import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { disablePush, enablePush, pushEnabled, pushSupported } from './push.ts'

export function Notifications({ db, elder }: { db: SupabaseClient; elder: string }) {
  const [on, setOn] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void pushEnabled(db).then(setOn, () => {}) }, [db])
  async function toggle() {
    setError('')
    try {
      if (on) await disablePush(db)
      else await enablePush(db)
      setOn(!on)
    } catch { setError('Notifiche non attivate: controlli il permesso nel browser.') }
  }
  return (
    <section>
      <h2>Notifiche</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {pushSupported() ? <>
        <p className="note">{on ? 'Attive su questo dispositivo.' : `Senza notifiche potrebbe non accorgersi delle richieste di ${elder}.`} Il testo è generico, senza nomi né dettagli.</p>
        <div className="buttons"><button onClick={() => void toggle()}>{on ? 'Disattiva le notifiche qui' : 'Attiva le notifiche su questo dispositivo'}</button></div>
      </> : <p className="note">Qui le notifiche non sono disponibili. Su iPhone aggiunga l’app alla schermata Home e la apra da lì.</p>}
    </section>
  )
}
