import AxeBuilder from '@axe-core/playwright'
import { type Page, expect, test } from '@playwright/test'
import { newHome, rpc, sql } from '../helpers.ts'

// Registra ogni accensione di camera, se l'indicatore era visibile e se è stata spenta.
declare global { interface Window { cams: { constraints: any; indicator: boolean; tracks: MediaStreamTrack[] }[] } }
async function spyCamera(page: Page) {
  await page.addInitScript(() => {
    window.cams = []
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (c) => {
      const cam = { constraints: c, indicator: !!document.querySelector('.camera-on')?.checkVisibility(), tracks: [] as MediaStreamTrack[] }
      window.cams.push(cam)
      const s = await real(c)
      cam.tracks = s.getTracks()
      return s
    }
  })
}
const cams = (page: Page) => page.evaluate(() => window.cams.map((c) => ({
  indicator: c.indicator, exact: c.constraints.video?.deviceId?.exact as string | undefined, states: c.tracks.map((t) => t.readyState),
})))
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const a11y = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
const minFont = (page: Page) => page.evaluate(() => {
  const sizes: number[] = []
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) if (w.currentNode.textContent!.trim() && !['SCRIPT', 'STYLE'].includes(w.currentNode.parentElement!.tagName))
    sizes.push(parseFloat(getComputedStyle(w.currentNode.parentElement!).fontSize))
  return Math.min(...sizes)
})

async function enter(page: Page) {
  const home = await newHome()
  const code = await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' })
  await spyCamera(page)
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(code)
  await button(page, 'Entra').click()
  await expect(page.getByRole('heading', { name: /Giuseppe/ })).toBeVisible()
  return home
}
async function setup(page: Page, role: 'porta' | 'interna', cameraIndex: number) {
  await button(page, 'Camere e privacy').click()
  await button(page, new RegExp(`^Camera ${role}`)).click()
  await button(page, 'Sì, acconsento').click()
  await button(page, 'Cerca le camere').click()
  await page.getByLabel('Quale camera?').selectOption({ index: cameraIndex })
  await button(page, 'Collega').click()
}
async function toHome(page: Page) {
  await button(page, 'Torna indietro').click()
  await button(page, 'Torna indietro').click()
}

test('porta: un tocco, una foto, camera spenta, nessuna immagine inviata', async ({ page }, info) => {
  const sent: string[] = []
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(`${r.headers()['content-type']} ${r.postData() ?? ''}`) })
  const home = await enter(page)
  await setup(page, 'porta', 1)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await page.getByLabel('Giulia').click()
  await expect(page.getByLabel('Giulia')).toBeChecked()
  await toHome(page)
  const before = (await cams(page)).length

  await button(page, /Chi è alla porta/).click()
  await expect(page.getByText('Camera attiva')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Conosce questa persona?' })).toBeVisible()
  await expect(page.getByText('Camera attiva')).toBeHidden()
  await expect(page.getByRole('img', { name: /Foto/ })).toBeVisible()
  const all = await cams(page)
  expect(all).toHaveLength(before + 1)
  expect(all.every((c) => c.indicator && c.states.length === 1 && c.states[0] === 'ended')).toBe(true)
  expect(all.at(-1)!.exact).toBe(sql(`select media_device_id from public.cameras where household_id = '${home.id}'`))
  await a11y(page)
  await page.screenshot({ path: info.outputPath('porta.png'), fullPage: true })

  await button(page, 'Non sono sicuro').click()
  await expect(page.getByRole('heading', { name: /Per ora non apra/ })).toBeVisible()
  await expect(page.locator('canvas')).toHaveCount(0)
  await expect.poll(async () => (await rpc(home.family.db, 'list_events'))[0]?.outcome).toBe('unsure')
  for (const s of sent) {
    expect(s).toMatch(/^(application\/json|text\/plain|undefined)/)
    expect(s).not.toContain('data:image')
    expect(s.length).toBeLessThan(2000)
  }
  expect((await fetch(`${process.env.VITE_SUPABASE_URL}/storage/v1/bucket`)).ok).toBe(false)
})

test('senza consenso e dopo la revoca la camera non si accende', async ({ page }) => {
  await enter(page)
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByText('Prima serve il suo consenso')).toBeVisible()
  expect(await cams(page)).toHaveLength(0)
  await button(page, 'Torna indietro').click()
  await setup(page, 'porta', 0)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await button(page, 'Ritiro il consenso').click()
  await expect(button(page, 'Sì, acconsento')).toBeVisible()
  const before = (await cams(page)).length
  await toHome(page)
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByText('Prima serve il suo consenso')).toBeVisible()
  expect(await cams(page)).toHaveLength(before)
})

test('camera porta scollegata: messaggio prudente, nessun ripiego', async ({ page }) => {
  const home = await enter(page)
  await setup(page, 'porta', 0)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  sql(`update public.cameras set media_device_id = 'scollegata' where household_id = '${home.id}'`)
  await toHome(page)
  const before = (await cams(page)).length
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByRole('heading', { name: /Per ora non apra/ })).toBeVisible()
  const all = await cams(page)
  expect(all).toHaveLength(before + 1)
  expect(all.at(-1)).toMatchObject({ exact: 'scollegata', states: [] })
  await expect.poll(() => sql(`select outcome from public.events where household_id = '${home.id}'`)).toBe('camera_unavailable')
})

test('errore durante lo scatto: la camera si spegne comunque', async ({ page }) => {
  await enter(page)
  await setup(page, 'porta', 0)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await toHome(page)
  await page.evaluate(() => { CanvasRenderingContext2D.prototype.drawImage = () => { throw new Error('guasto') } })
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByRole('heading', { name: /Per ora non apra/ })).toBeVisible()
  expect((await cams(page)).at(-1)!.states).toEqual(['ended'])
})

test('rete assente: consiglio prudente, camera spenta', async ({ page, context }) => {
  await enter(page)
  await context.setOffline(true)
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByRole('heading', { name: /Per ora non apra/ })).toBeVisible({ timeout: 20_000 })
  expect(await cams(page)).toHaveLength(0)
})

test('camera interna: esito simulato e dichiarato, camera mai accesa', async ({ page }) => {
  const home = await enter(page)
  await button(page, /Camera interna: spenta/).click()
  await expect(page.getByText('non è attiva nella sua casa')).toBeVisible()
  await button(page, 'Torna indietro').click()
  await rpc(home.family.db, 'set_interior_module', { p_enabled: true })
  await page.reload()
  await setup(page, 'interna', 1)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await toHome(page)
  const before = (await cams(page)).length
  await button(page, /Camera interna: spenta/).click()
  await button(page, 'Nessun movimento').click()
  await expect(page.getByText('Risultato di prova: la camera non si è accesa.')).toBeVisible()
  await a11y(page)
  expect(await cams(page)).toHaveLength(before)
  expect(sql(`select camera_role, outcome, simulated from public.events where household_id = '${home.id}'`)).toBe('interior|no_movement|t')
})

test('la stessa webcam non si può collegare a entrambi i ruoli', async ({ page }) => {
  await enter(page)
  await setup(page, 'porta', 0)
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await toHome(page)
  await setup(page, 'interna', 0)
  await expect(page.getByText('Questa camera ha già l’altro ruolo')).toBeVisible()
})

test('home anziano: accessibile, testi da 28px, tastiera, SOS dichiarato di prova', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await a11y(page)
  await enter(page)
  for (const size of [{ width: 390, height: 844 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(size)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`home-${size.width}.png`), fullPage: true })
  }
  expect(await minFont(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await button(page, /^SOS/).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Nessuno è stato avvisato.')).toBeVisible()
  await expect(page.getByText(/112/)).toBeVisible()
  expect(await minFont(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await button(page, 'Torna indietro').click()
  await button(page, 'Camere e privacy').click()
  await button(page, /^Camera porta/).click()
  await button(page, 'Sì, acconsento').click()
  await expect(page.getByText('Lei ha dato il consenso')).toBeVisible()
  expect(await minFont(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
})

test('nome, logo e icone sono presenti nelle due app', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  for (const [url, title] of [['http://localhost:5173', 'T.A.L.I.A.'], ['http://localhost:5174', 'T.A.L.I.A. · Famiglia']]) {
    await page.goto(url)
    await expect(page).toHaveTitle(title)
    const logo = page.getByRole('img', { name: 'Talia' })
    await expect(logo).toBeVisible()
    expect(await logo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    await a11y(page)
    await page.screenshot({ path: info.outputPath(`logo-${url.at(-1)}.png`) })
  }
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  expect(manifest.short_name).toBe('Talia')
  for (const i of manifest.icons) expect((await request.get(i.src)).headers()['content-type']).toBe(i.type)
})

test('famiglia: crea la casa, invita l’anziano, attiva il modulo', async ({ page }, info) => {
  await page.goto('http://localhost:5174')
  await button(page, /Lo crei/).click()
  await page.getByLabel('Email').fill(`ui-${Date.now()}@example.test`)
  await page.getByLabel('Password').fill('solo-per-i-test')
  await button(page, 'Registrati').click()
  await page.getByLabel('Nome della casa').fill('Casa di Milano')
  await page.getByLabel('Nome dell’anziano').fill('Giuseppe')
  await page.getByLabel('Il suo nome').first().fill('Giulia')
  await button(page, 'Crea la casa').click()
  await button(page, 'Codice per l’anziano').click()
  await expect(page.locator('output')).toHaveText(/^\d{8}$/)
  await page.getByLabel(/Modulo camera interna/).click()
  await expect(page.getByLabel(/Modulo camera interna/)).toBeChecked()
  await expect(page.getByLabel(/Bagno/)).toBeDisabled()
  await a11y(page)
  await page.screenshot({ path: info.outputPath('famiglia.png'), fullPage: true })
})
