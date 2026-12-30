// Crea una volta sola le chiavi LOCALI della funzione server. Il file non va mai nel repo.
import { existsSync, writeFileSync } from 'node:fs'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
const file = 'packages/db/supabase/functions/.env'
if (!existsSync(file)) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y, d } = privateKey.export({ format: 'jwk' })
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url')
  writeFileSync(file, [
    `PHOTO_KEY=${randomBytes(32).toString('base64')}`, `VAPID_PUBLIC=${pub}`, `VAPID_PRIVATE=${d}`,
    'VAPID_SUBJECT=mailto:admin@example.com', ''].join('\n'), { mode: 0o600 })
  console.log('Chiavi locali create')
}
