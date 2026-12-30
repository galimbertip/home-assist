// Versione di prova online. Richiede SUPABASE_ACCESS_TOKEN.
//   node scripts/online.mjs <ref>            database, funzione e accessi, poi scrive .env.online
//   node scripts/online.mjs <ref> --cancella elimina il progetto Supabase con tutti i dati
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { join } from 'node:path'

const [ref, flag] = process.argv.slice(2)
if (!/^[a-z]{20}$/.test(ref ?? '')) throw new Error('Indichi il ref del progetto Supabase (20 lettere)')
const REGION = 'eu-central-1'
const cli = (...args) => execFileSync('npx', ['supabase', ...args, '--workdir', 'packages/db', '--yes'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, DO_NOT_TRACK: '1' } })
async function api(path, method = 'GET', body) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, {
    method, headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
  const text = await res.text()
  return text ? JSON.parse(text) : undefined
}
const sql = (query) => api('/database/query', 'POST', { query })

const project = await api('')
if (!project.name.startsWith('talia-prova')) throw new Error(`"${project.name}" non è un ambiente di prova: mi fermo`)
if (flag === '--cancella') {
  await api('', 'DELETE')
  console.log('Progetto Supabase eliminato. Elimini anche le due app da Cloudflare (vedi README).')
  process.exit()
}
if (project.region !== REGION) throw new Error(`Il progetto è in ${project.region}, non a Francoforte`)

// Migrazioni: ognuna nella stessa transazione della sua registrazione.
await sql(`create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`)
const done = new Set((await sql('select version from supabase_migrations.schema_migrations')).map((r) => r.version))
const dir = 'packages/db/supabase/migrations'
for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  const [, version, name] = file.match(/^(\d+)_(\w+)\.sql$/)
  if (done.has(version)) continue
  await sql(`begin;\n${readFileSync(join(dir, file), 'utf8')}\n;insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${name}');\ncommit;`)
  console.log('Migrazione', file)
}
if ((await sql('select open from private.registration'))[0].open) throw new Error('Le registrazioni risultano aperte: mi fermo')

await api('/config/auth', 'PATCH', {
  disable_signup: false, external_anonymous_users_enabled: true, mailer_autoconfirm: false, password_min_length: 10,
  rate_limit_anonymous_users: 30, rate_limit_token_refresh: 150, rate_limit_verify: 30,
})

// Chiavi: si creano una volta sola. PHOTO_KEY non viene mai mostrata né salvata qui.
let vapid = existsSync('.env.online') && readFileSync('.env.online', 'utf8').match(/^VITE_VAPID_PUBLIC=(.+)$/m)?.[1]
const names = new Set((await api('/secrets')).map((s) => s.name))
if (!names.has('PHOTO_KEY') || !vapid) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y, d } = privateKey.export({ format: 'jwk' })
  vapid = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url')
  const secrets = { VAPID_PUBLIC: vapid, VAPID_PRIVATE: d, VAPID_SUBJECT: 'https://github.com/galimbertip/home-assist' }
  if (!names.has('PHOTO_KEY')) secrets.PHOTO_KEY = randomBytes(32).toString('base64')
  await api('/secrets', 'POST', Object.entries(secrets).map(([name, value]) => ({ name, value })))
  console.log('Chiavi online create')
}
cli('functions', 'deploy', 'door-photo', `--remote=${ref}`, '--use-api', '--no-verify-jwt')

const keys = await api('/api-keys')
const key = (keys.find((k) => k.type === 'publishable') ?? keys.find((k) => k.name === 'anon')).api_key
writeFileSync('.env.online', `VITE_SUPABASE_URL=https://${ref}.supabase.co\nVITE_SUPABASE_KEY=${key}\nVITE_VAPID_PUBLIC=${vapid}\nVITE_TRIAL=1\n`)
console.log('Pronto. Ora: npm run build:online')
