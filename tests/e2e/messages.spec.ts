import AxeBuilder from '@axe-core/playwright'
import { type Browser, type Page, expect, test } from '@playwright/test'
import { newHome, rpc } from '../helpers.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name, exact: typeof name === 'string' })
async function a11y(page: Page) {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
  .filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
  .map((e) => parseFloat(getComputedStyle(e).fontSize))))
/** Una voce italiana finta, per sapere cosa verrebbe letto. */
const voice = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as { said: string[] }
  w.said = []
  speechSynthesis.getVoices = () => [{ localService: true, lang: 'it-IT', name: 'finta' }] as SpeechSynthesisVoice[]
  window.SpeechSynthesisUtterance = class { text: string; constructor(t: string) { this.text = t } } as unknown as typeof SpeechSynthesisUtterance
  speechSynthesis.speak = (u) => { w.said.push(u.text) }
})
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said.join(' | '))
const pollNow = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

async function ready(page: Page, browser: Browser, hour: string) {
  await page.clock.install({ time: new Date(`2027-01-04T${hour}:00`) })
  await voice(page)
  const home = await newHome()
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await button(page, 'Messaggi').click()
  await page.getByLabel('Giulia').click()
  await expect(page.getByLabel('Giulia')).toBeChecked()
  await a11y(page)
  await button(page, 'Torna indietro').click()
  const family = await (await browser.newContext({ baseURL: 'http://localhost:5174', locale: 'it-IT' })).newPage()
  await family.goto('/')
  await family.getByLabel('Email').fill(home.family.email)
  await family.getByLabel('Password').fill(home.family.password)
  await button(family, 'Entra').click()
  return { home, family }
}

test('il messaggio compare, viene letto e "Chiamami" arriva a Giulia', async ({ page, browser }, info) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  const { family } = await ready(page, browser, '10:00')
  await family.getByLabel('Scriva a Giuseppe').fill('Ciao, passo domani alle 10 con la spesa.')
  await button(family, 'Manda').click()
  await expect(family.getByText('Non ancora comparso')).toBeVisible()
  await pollNow(page)
  await expect(heading(page, 'Messaggio da Giulia')).toBeVisible()
  await page.clock.runFor(1500)
  expect(await said(page)).toContain('Messaggio da Giulia. Ciao, passo domani alle 10 con la spesa.')
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await page.screenshot({ path: info.outputPath('m4b-messaggio-anziano.png') })

  // Porta e SOS restano raggiungibili; il messaggio aspetta.
  await button(page, /^SOS/).click()
  await expect(page.getByText('Nessuno è stato avvisato.')).toBeVisible()
  await button(page, 'Torna indietro').click()
  await button(page, /^Chiamami/).click()
  await expect(page.getByText(/La richiesta è salvata, ma Giulia non riceve notifiche/)).toBeVisible()
  await a11y(page)
  await expect(family.getByText('Giuseppe le chiede una telefonata')).toBeVisible({ timeout: 14_000 })
  await a11y(family)
  await family.locator('.messages').screenshot({ path: info.outputPath('m4b-messaggi-famiglia.png') })
  await button(page, 'Va bene').click()
  await expect(heading(page, /Giuseppe/)).toBeVisible()
})

test('di notte compare in silenzio; "Ho letto" chiude e la revoca ferma i messaggi', async ({ page, browser }) => {
  const { home, family } = await ready(page, browser, '23:30')
  await rpc(home.family.db, 'send_message', { p_body: 'Buonanotte' })
  await pollNow(page)
  await expect(page.getByText('Buonanotte')).toBeVisible()
  await page.clock.runFor(3000)
  expect(await said(page)).not.toContain('Buonanotte')
  await button(page, 'Leggi ad alta voce').click()
  expect(await said(page)).toContain('Buonanotte')
  await button(page, 'Ho letto').click()
  await expect(heading(page, /Giuseppe/)).toBeVisible()
  await expect(family.getByText('Letto', { exact: true })).toBeVisible({ timeout: 14_000 })
  await button(page, 'Messaggi').click()
  await page.getByLabel('Giulia').click()
  await expect(page.getByLabel('Giulia')).not.toBeChecked()
  await expect(family.getByText(/Può scrivere solo se Giuseppe la sceglie/)).toBeVisible({ timeout: 14_000 })
  await button(page, 'Cancella i messaggi').click()
  await expect(page.getByText('Nessuno.')).toBeVisible()
})

test('dopo "Chiamami" e la chiamata, il messaggio non ricompare', async ({ page, browser }) => {
  const { home, family } = await ready(page, browser, '10:00')
  await button(page, /Chiama famiglia/).click()
  await button(page, 'Sì, acconsento').click()
  await page.getByLabel('Giulia').click()
  await button(page, 'Va bene così').click()
  await button(page, 'Torna indietro').click()
  await rpc(home.family.db, 'send_message', { p_body: 'Come stai?' })
  await pollNow(page)
  await button(page, /^Chiamami/).click()
  await expect(page.getByText(/La richiesta è salvata/)).toBeVisible()
  await family.reload()
  await button(family, 'Chiama Giuseppe').click()
  await expect(heading(page, 'Giulia la sta chiamando')).toBeVisible({ timeout: 8000 })
  await button(page, 'Non ora').click()
  await expect(heading(page, /Giuseppe/)).toBeVisible()
  await expect(page.getByText('Come stai?')).toHaveCount(0)
})
