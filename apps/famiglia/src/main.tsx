import { createRoot } from 'react-dom/client'
import '@home-assist/ui/base.css'
import './app.css'
import { App } from './App.tsx'

if (import.meta.env.VITE_TRIAL) document.querySelector<HTMLElement>('.trial')!.hidden = false
createRoot(document.getElementById('root')!).render(<App />)
