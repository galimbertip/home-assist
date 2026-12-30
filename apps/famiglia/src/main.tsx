import { createRoot } from 'react-dom/client'
import '@home-assist/ui/base.css'
import './app.css'
import { App } from './App.tsx'

createRoot(document.getElementById('root')!).render(<App />)
