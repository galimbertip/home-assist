// Crea le due utenze di prova, SOLO sul database locale. Si può rilanciare per avere un nuovo codice.
import { createClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Le utenze di prova si creano solo in locale')
const login = { email: 'famiglia@example.test', password: 'prova-talia-locale' }
const db = createClient(url, process.env.VITE_SUPABASE_KEY, { auth: { persistSession: false } })
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data }

if ((await db.auth.signInWithPassword(login)).error) ok(await db.auth.signUp(login))
if (!ok(await db.from('households').select('id')).length)
  ok(await db.rpc('create_household', { p_name: 'Casa di prova', p_elder_name: 'Giuseppe', p_display_name: 'Giulia' }))
const code = ok(await db.rpc('create_invite', { p_role: 'elder' }))

console.log(`
FAMIGLIA (Giulia)    http://localhost:5174
  Email     ${login.email}
  Password  ${login.password}

ANZIANO (Giuseppe)   http://localhost:5173
  Codice    ${code}   (vale 30 minuti, una volta sola)
`)
