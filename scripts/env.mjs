// Scrive .env.local con URL e chiave PUBBLICA dello stack locale.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const out = execFileSync('npx', ['supabase', 'status', '-o', 'json', '--workdir', 'packages/db'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))
const vapid = readFileSync('packages/db/supabase/functions/.env', 'utf8').match(/^VAPID_PUBLIC=(.+)$/m)[1]
writeFileSync('.env.local', `VITE_SUPABASE_URL=${s.API_URL}\nVITE_SUPABASE_KEY=${s.PUBLISHABLE_KEY}\nVITE_VAPID_PUBLIC=${vapid}\n`)
console.log('.env.local scritto')
