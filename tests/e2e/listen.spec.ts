import AxeBuilder from '@axe-core/playwright'
import { type Page, expect, test } from '@playwright/test'
import { newHome, rpc } from '../helpers.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name, exact: typeof name === 'string' })
async function a11y(page: Page) {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
    .filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
    .map((e) => parseFloat(getComputedStyle(e).fontSize))))).toBeGreaterThanOrEqual(28)
}
type Fake = { made: any[]; say: (t: string, final?: boolean) => void; live: () => number }
const fake = <T,>(page: Page, fn: (f: Fake) => T) => page.evaluate(`(${fn})(window.fake)`) as Promise<T>

/** Un riconoscitore finto: nei test non c'è un motore italiano sul dispositivo. */
async function engine(page: Page, state: 'available' | 'downloadable' | 'unavailable' | 'cloud-only') {
  await page.addInitScript((state) => {
    const made: any[] = []
    class SR extends EventTarget {
      running = false
      constructor() { super(); made.push(this) }
      static available = async () => (state === 'downloadable' && (window as any).installed ? 'available' : state)
      static install = async () => ((window as any).installed = true)
      start() { this.running = true }
      abort() { this.running = false; setTimeout(() => (this as any).onend?.()) }
    }
    if (state === 'cloud-only') delete (SR as any).available
    else Object.defineProperty(SR.prototype, 'processLocally', { value: false, writable: true })
    Object.assign(window, { SpeechRecognition: SR, webkitSpeechRecognition: SR, fake: {
      made, live: () => made.filter((m) => m.running).length,
      say: (t: string, final = true) => made.at(-1).onresult({ resultIndex: 0, results: [{ isFinal: final, 0: { transcript: t } }] }),
    } })
  }, state)
}
async function open(page: Page) {
  const home = await newHome()
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await button(page, /È una truffa/).click()
  await button(page, /Ascolta con me/).click()
  return home
}

test('ascolta solo sul dispositivo, avvisa e si spegne; il testo non esce e non resta', async ({ page }, info) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await engine(page, 'available')
  await open(page)
  await expect(page.getByText(/solo con una telefonata recitata/)).toBeVisible()
  await a11y(page)
  expect(await fake(page, (f) => f.made.length)).toBe(0)
  const sent: string[] = []
  page.on('request', (r) => sent.push(r.url() + (r.postData() ?? '')))
  await button(page, /^Comincia/).click()
  await expect(page.getByText('Microfono attivo')).toBeVisible()
  expect(await fake(page, (f) => [f.live(), f.made[0].processLocally, f.made[0].lang])).toEqual([1, true, 'it-IT'])
  await a11y(page)
  await page.screenshot({ path: info.outputPath('m4c-ascolto.png') })
  await fake(page, (f) => f.say('Buongiorno, sono il maresciallo. Suo figlio ha avuto un incidente.'))
  await expect(page.getByText('Microfono attivo')).toBeVisible()
  await fake(page, (f) => f.say('Serve una cauzione di ottomila euro', false))
  await expect(heading(page, 'Riagganci')).toBeVisible()
  await expect(page.getByText('le chiedono soldi o oggetti di valore')).toBeVisible()
  expect(await fake(page, (f) => f.live())).toBe(0)
  await a11y(page)
  await page.screenshot({ path: info.outputPath('m4c-riagganci.png') })
  await page.waitForTimeout(500) // non deve ripartire da solo
  expect(await fake(page, (f) => [f.made.length, f.live()])).toEqual([1, 0])
  expect(sent.join()).not.toMatch(/maresciallo|cauzione/)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.body.textContent)).not.toMatch(/maresciallo|cauzione/)
})

test('riparte dopo un silenzio; si spegne con il pulsante, con l’uscita e se arriva una chiamata', async ({ page }) => {
  await engine(page, 'available')
  const home = await open(page)
  await button(page, /^Comincia/).click()
  await page.waitForTimeout(1100)
  await fake(page, (f) => { const m = f.made[0]; m.running = false; m.onend() })
  await expect.poll(() => fake(page, (f) => [f.made.length, f.live()])).toEqual([2, 1])
  await button(page, 'Smetti di ascoltare').click()
  await expect(page.getByText(/Non posso dirle se la telefonata era sicura/)).toBeVisible()
  expect(await fake(page, (f) => f.live())).toBe(0)
  await button(page, 'Torna indietro').click()
  await button(page, 'Torna indietro').click()

  await button(page, /Chiama famiglia/).click()
  await button(page, 'Sì, acconsento').click()
  await page.getByLabel('Giulia').click()
  await button(page, 'Va bene così').click()
  await button(page, 'Torna indietro').click()
  await button(page, /È una truffa/).click()
  await button(page, /Ascolta con me/).click()
  await button(page, /^Comincia/).click()
  await expect.poll(() => fake(page, (f) => f.live())).toBe(1)
  const { data } = await home.family.db.rpc('call_board')
  await rpc(home.family.db, 'start_call', { p_callee: data.people[0].user_id })
  await expect(heading(page, 'Giulia la sta chiamando')).toBeVisible({ timeout: 12_000 })
  expect(await fake(page, (f) => f.live())).toBe(0)
})

test('microfono negato o motore guasto: lo dice, non insiste', async ({ page }) => {
  await engine(page, 'available')
  await open(page)
  await button(page, /^Comincia/).click()
  await fake(page, (f) => f.made.at(-1).onerror({ error: 'not-allowed' }))
  await expect(page.getByText(/Il microfono non è permesso/)).toBeVisible()
  await button(page, /^Comincia/).click()
  for (const n of [2, 3, 4]) {
    await expect.poll(() => fake(page, (f) => f.made.length)).toBe(n)
    await fake(page, (f) => { const m = f.made.at(-1); m.running = false; m.onend() })
  }
  await expect(page.getByText(/Non riesco ad ascoltare/)).toBeVisible()
})

test('senza italiano sul dispositivo non ascolta, e porta alle quattro domande', async ({ page, browser }) => {
  for (const state of ['unavailable', 'cloud-only'] as const) {
    const p = state === 'unavailable' ? page : await (await browser.newContext({ baseURL: 'http://localhost:5173', locale: 'it-IT' })).newPage()
    await engine(p, state)
    await open(p)
    await expect(p.getByText(/non può ascoltare senza mandare la voce/)).toBeVisible()
    await expect(button(p, /^Comincia/)).toHaveCount(0)
    await a11y(p)
    await button(p, /Quattro domande/).click()
    await expect(p.getByText('Domanda 1 di 4')).toBeVisible()
  }
})

test('se l’italiano si può scaricare, lo chiede prima', async ({ page }) => {
  await engine(page, 'downloadable')
  await open(page)
  await expect(button(page, /^Comincia/)).toHaveCount(0)
  await button(page, 'Scarica l’italiano').click()
  await expect(button(page, /^Comincia/)).toBeVisible()
})
