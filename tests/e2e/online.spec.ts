import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { type Page, expect, test } from '@playwright/test'
import { build } from 'vite'
import { newHome, rpc } from '../helpers.ts'

// Compila le app come per la versione online e le serve con le regole di `_headers`.
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }
const servers: Server[] = []
const url: Record<string, string> = {}
let dir: string
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'talia-'))
  process.env.VITE_TRIAL = '1'
  for (const app of ['anziano', 'famiglia']) {
    const out = join(dir, app)
    await build({ root: `apps/${app}`, configFile: `apps/${app}/vite.config.ts`, mode: 'online', logLevel: 'error', build: { outDir: out, emptyOutDir: true } })
    const headers = readFileSync(join(out, '_headers'), 'utf8').split('\n').filter((l) => l.startsWith('  '))
      .map((l) => [l.slice(2, l.indexOf(':')), l.slice(l.indexOf(':') + 2)])
    const server = createServer((req, res) => {
      const file = new URL(req.url!, 'http://x').pathname.replace(/\/$/, '/index.html')
      try {
        const body = readFileSync(join(out, file))
        for (const [k, v] of headers) res.setHeader(k, v)
        res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream').end(body)
      } catch { res.writeHead(404).end() }
    })
    await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok) })
    servers.push(server)
    url[app] = `http://localhost:${(server.address() as AddressInfo).port}`
  }
})
test.afterAll(() => {
  servers.forEach((s) => { s.close(); s.closeAllConnections() })
  rmSync(dir, { recursive: true })
})

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
function problems(page: Page) {
  const found: string[] = []
  page.on('console', (m) => { if (/Content.Security.Policy|Permissions.policy/i.test(m.text())) found.push(m.text()) })
  page.on('pageerror', (e) => found.push(e.message))
  return found
}

test('versione online: avviso, registrazione nascosta e regole del browser rispettate', async ({ page, browser }) => {
  test.setTimeout(60_000)
  const home = await newHome()
  const family = await (await browser.newContext({ locale: 'it-IT' })).newPage()
  const bad = [problems(page), problems(family)]
  await family.goto(url.famiglia)
  await expect(family.getByText('Versione di prova.')).toBeVisible()
  await expect(button(family, /Lo crei/)).toHaveCount(0)
  await family.getByLabel('Email').fill(home.family.email)
  await family.getByLabel('Password').fill(home.family.password)
  await button(family, 'Entra').click()
  await expect(family.getByRole('heading', { name: 'Casa di prova' })).toBeVisible()

  await page.goto(url.anziano)
  await expect(page.getByText('Versione di prova.')).toBeVisible()
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await button(page, 'Camere e privacy').click()
  await button(page, /^Camera porta/).click()
  await button(page, 'Sì, acconsento').click()
  await button(page, 'Cerca le camere').click()
  await page.getByLabel('Quale camera?').selectOption({ index: 1 }) // l'altra resta libera per la chiamata
  await button(page, 'Collega').click()
  await button(page, 'Sì, a Giulia').click()
  await button(page, 'Torna indietro').click()
  await button(page, 'Torna indietro').click()
  await button(page, /Chi è alla porta/).click()
  await button(page, /Chiedi a Giulia/).click()
  await button(family, 'Mostra la foto').click({ timeout: 12_000 })
  const img = family.getByRole('img', { name: /Foto della porta/ })
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await button(family, 'Non aprire').click()
  await expect(page.getByRole('heading', { name: 'Giulia dice di non aprire.' })).toBeVisible({ timeout: 8000 })
  await button(page, 'Torna indietro').click()

  await button(page, /Chiama famiglia/).click()
  await button(page, 'Sì, acconsento').click()
  await page.getByLabel('Giulia').click()
  await button(page, 'Va bene così').click()
  await button(page, 'Chiama Giulia').click()
  await button(family, 'Rispondi').click({ timeout: 8000 })
  await button(page, /Mostrami/).click({ timeout: 12_000 })
  await expect.poll(() => family.getByLabel('Video di Giuseppe').evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBeGreaterThan(0)
  await button(page, 'Chiudi la chiamata').click()
  expect(bad).toEqual([[], []])
})

test('il prototipo di ascolto è nella versione di prova, mai in una versione pubblica', async () => {
  const code = (out: string) => readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('')
  expect(code(join(dir, 'anziano'))).toContain('Ascolta con me')
  process.env.VITE_TRIAL = ''
  try {
    const out = join(dir, 'pubblica')
    await build({ root: 'apps/anziano', configFile: 'apps/anziano/vite.config.ts', mode: 'online', logLevel: 'error', build: { outDir: out, emptyOutDir: true } })
    expect(code(out)).toContain('Una telefonata')
    expect(code(out)).not.toMatch(/Ascolta con me|processLocally|SpeechRecognition/)
  } finally { process.env.VITE_TRIAL = '1' }
})
