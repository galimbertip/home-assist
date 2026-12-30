import { type ReactNode, useEffect } from 'react'
import { speak } from './lib.ts'

export function Page({ title, logo, back, children }: { title: string; logo?: string; back?: () => void; children?: ReactNode }) {
  return (
    <main className="page">
      {logo && <img className="logo" src={logo} alt="Talia" width={864} height={392} />}
      <h1>{title}</h1>
      {children}
      {back && <button className="big plain" onClick={back}>Torna indietro</button>}
    </main>
  )
}

export function Big({ tone, hint, children, ...rest }: {
  tone: 'teal' | 'blue' | 'mint' | 'amber' | 'sos' | 'plain'; hint?: string; children: ReactNode; onClick: () => void; disabled?: boolean
}) {
  return <button className={`big ${tone}`} {...rest}>{children}{hint && <small>{hint}</small>}</button>
}

export const CameraOn = () => <p className="camera-on" role="status"><span aria-hidden="true" />Camera attiva</p>

export function useSpoken(text: string | undefined) {
  useEffect(() => {
    if (text) speak(text)
    return () => window.speechSynthesis?.cancel()
  }, [text])
}
