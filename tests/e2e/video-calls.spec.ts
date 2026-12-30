import AxeBuilder from '@axe-core/playwright'
import { type Browser, type Page, expect, test } from '@playwright/test'
import { newHome, rpc, sql } from '../helpers.ts'

declare global { interface Window { media: { kind: string; camera?: string; indicator: boolean; stream: MediaStream }[] } }
/** Registra ogni accensione di microfono e camera, e se l'indicatore era già a schermo. */
const spy = (page: Page) => page.addInitScript(() => {
  window.media = []
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (c) => {
    const indicator = [...document.querySelectorAll('.camera-on')].some((e) => e.checkVisibility())
    const stream = await real(c)
    window.media.push({ kind: c?.video ? 'camera' : 'microfono', camera: stream.getVideoTracks()[0]?.getSettings().deviceId, indicator, stream })
    return stream
  }
})
const live = (page: Page) => page.evaluate(() => window.media.filter((m) => m.stream.getTracks().some((t) => t.readyState === 'live')).map((m) => m.kind))
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name })
async function a11y(page: Page) {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
  .filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
  .map((e) => parseFloat(getComputedStyle(e).fontSize))))
const playing = (page: Page, name: string) => expect.poll(() => page.getByLabel(name).evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBeGreaterThan(0)
/** Byte audio davvero ricevuti: la traccia remota porta segnale. */
const hears = (page: Page) => expect.poll(() => page.evaluate(async () => {
  const s = document.querySelector('audio')?.srcObject as MediaStream | null
  if (!s?.getAudioTracks().length) return 0
  const ctx = new AudioContext(), an = ctx.createAnalyser(), data = new Uint8Array(an.fftSize)
  ctx.createMediaStreamSource(s).connect(an)
  let peak = 0
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 50)); an.getByteTimeDomainData(data); peak = Math.max(peak, ...data.map((x) => Math.abs(x - 128))) }
  await ctx.close()
  return peak
}), { timeout: 12_000 }).toBeGreaterThan(3)

async function ready(page: Page, browser: Browser, allow = true) {
  const home = await newHome()
  await spy(page)
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await expect(heading(page, /Giuseppe/)).toBeVisible()
  if (allow) {
    await button(page, /Chiama famiglia/).click()
    await button(page, 'Sì, acconsento').click()
    await page.getByLabel('Giulia').click()
    await expect(page.getByLabel('Giulia')).toBeChecked()
    await a11y(page)
    await button(page, 'Va bene così').click()
    await button(page, 'Torna indietro').click()
  }
  const family = await (await browser.newContext({ baseURL: 'http://localhost:5174', locale: 'it-IT' })).newPage()
  await spy(family)
  await family.goto('/')
  await family.getByLabel('Email').fill(home.family.email)
  await family.getByLabel('Password').fill(home.family.password)
  await button(family, 'Entra').click()
  await expect(heading(family, 'Chiamate')).toBeVisible()
  return { home, family }
}

test('Giulia chiama: niente si accende prima di "Rispondi", il video parte solo con "Mostrami"', async ({ page, browser }, info) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  const { family } = await ready(page, browser)
  await button(family, 'Chiama Giuseppe').click()
  await expect(heading(page, 'Giulia la sta chiamando')).toBeVisible({ timeout: 6000 })
  expect(await page.evaluate(() => window.media.length)).toBe(0)
  await a11y(page)
  await page.screenshot({ path: info.outputPath('m4a-squillo-anziano.png') })

  await button(page, /Rispondi/).click()
  await expect(heading(page, 'Parla con Giulia')).toBeVisible({ timeout: 10_000 })
  await expect(heading(family, 'In chiamata con Giuseppe')).toBeVisible()
  expect([await live(page), await live(family)]).toEqual([['microfono'], ['microfono']])
  await Promise.all([hears(page), hears(family)])

  await button(page, /Mostrami/).click()
  await expect(page.getByText('Camera attiva')).toBeVisible()
  await playing(family, 'Video di Giuseppe')
  await button(family, 'Accendi la camera').click()
  await playing(page, 'Video di Giulia')
  expect(await page.evaluate(() => window.media.map((m) => [m.kind, m.indicator]))).toEqual([['microfono', false], ['camera', true]])
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await Promise.all([a11y(page), a11y(family)])
  await page.screenshot({ path: info.outputPath('m4a-chiamata-anziano.png') })
  await family.screenshot({ path: info.outputPath('m4a-chiamata-famiglia.png') })

  // "Chiudi" resta sempre visibile senza scorrere, anche con il tablet in orizzontale.
  for (const [p, name] of [[page, 'Chiudi la chiamata'], [family, 'Chiudi']] as const) await expect(button(p, name)).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1180, height: 820 })
  await family.setViewportSize({ width: 390, height: 700 })
  for (const [p, name] of [[page, 'Chiudi la chiamata'], [family, 'Chiudi']] as const) await expect(button(p, name)).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('m4a-orizzontale.png') })
  await family.screenshot({ path: info.outputPath('m4a-telefono.png') })

  await button(page, 'Spegni la camera').click()
  await expect(family.getByLabel('Video di Giuseppe')).toHaveCount(0)
  expect(await live(page)).toEqual(['microfono'])
  await button(page, 'Chiudi la chiamata').click()
  await expect(heading(page, 'Chiamata chiusa')).toBeVisible()
  await expect(family.getByText('Chiamata chiusa.')).toBeVisible()
  expect([await live(page), await live(family)]).toEqual([[], []])
})

test('l’anziano chiama: avviso se Giulia non ha notifiche, poi "non risponde"', async ({ page, browser }) => {
  const { home, family } = await ready(page, browser)
  await button(page, /Chiama famiglia/).click()
  await button(page, 'Chiama Giulia').click()
  await expect(page.getByText(/Giulia non riceve notifiche/)).toBeVisible()
  await expect(heading(family, 'Giuseppe la sta chiamando')).toBeVisible({ timeout: 6000 })
  await a11y(family)
  sql(`update public.calls set created_at = now() - interval '46 seconds' where household_id = '${home.id}'`)
  await expect(heading(page, 'Giulia non risponde')).toBeVisible({ timeout: 8000 })
  await expect(page.getByText('Chiami Giulia con il telefono.')).toBeVisible()
  expect(await live(page)).toEqual([])
  await a11y(page)
})

test('"Non ora" rifiuta senza accendere nulla', async ({ page, browser }) => {
  const { family } = await ready(page, browser)
  await button(family, 'Chiama Giuseppe').click()
  await button(page, 'Non ora').click({ timeout: 8000 })
  await expect(heading(page, /Giuseppe/)).toBeVisible()
  await expect(family.getByText('Giuseppe non può rispondere adesso.')).toBeVisible()
  expect(await page.evaluate(() => window.media.length)).toBe(0)
  expect(await live(family)).toEqual([])
})

test('senza consenso Giulia non può chiamare; la revoca chiude la chiamata in corso', async ({ page, browser }) => {
  const { home, family } = await ready(page, browser, false)
  await expect(family.getByText(/Può chiamare solo se Giuseppe dà il consenso/)).toBeVisible()
  await expect(button(family, 'Chiama Giuseppe')).toHaveCount(0)
  await button(page, /Chiama famiglia/).click()
  await button(page, 'Sì, acconsento').click()
  await page.getByLabel('Giulia').click()
  await button(page, 'Va bene così').click()
  await button(page, 'Chiama Giulia').click()
  await button(family, 'Rispondi').click({ timeout: 8000 })
  await expect(heading(page, 'Parla con Giulia')).toBeVisible({ timeout: 10_000 })
  // La revoca può arrivare da un'altra finestra dello stesso anziano: qui la simula il database.
  sql(`update public.calls set state = 'ended', ended_at = now(), ended_reason = 'revoked' where household_id = '${home.id}' and state <> 'ended'`)
  await expect(page.getByText(/Il consenso è stato ritirato/)).toBeVisible({ timeout: 8000 })
  await expect(family.getByText('Giuseppe ha ritirato il consenso alle chiamate.')).toBeVisible({ timeout: 8000 })
  expect([await live(page), await live(family)]).toEqual([[], []])
})

test('se l’altro sparisce, microfono e camera si spengono e l’app lo dice', async ({ page, browser }) => {
  const { family } = await ready(page, browser)
  await button(family, 'Chiama Giuseppe').click()
  await button(page, /Rispondi/).click({ timeout: 8000 })
  await expect(heading(page, 'Parla con Giulia')).toBeVisible({ timeout: 10_000 })
  await button(page, /Mostrami/).click()
  await expect.poll(() => live(page)).toEqual(['microfono', 'camera'])
  await family.close()
  await expect(heading(page, /La chiamata si è interrotta|Chiamata chiusa/)).toBeVisible({ timeout: 22_000 })
  expect(await live(page)).toEqual([])
})

test('la camera porta non viene mai usata per la chiamata', async ({ page, browser }) => {
  const { family } = await ready(page, browser)
  await button(page, 'Camere e privacy').click()
  await button(page, /^Camera porta/).click()
  await button(page, 'Sì, acconsento').click()
  await button(page, 'Cerca le camere').click()
  // La seconda camera finta di Chromium non è trasmissibile: la si assegna alla porta.
  await page.getByLabel('Quale camera?').selectOption({ index: 1 })
  const door = await page.getByLabel('Quale camera?').inputValue()
  await button(page, 'Collega').click()
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  await page.evaluate(() => { window.media = [] })
  const show = async () => {
    await button(family, 'Chiama Giuseppe').click()
    await button(page, /Rispondi/).click({ timeout: 8000 })
    await button(page, /Mostrami/).click({ timeout: 12_000 })
  }
  await show()
  await playing(family, 'Video di Giuseppe')
  const used = await page.evaluate(() => window.media.find((m) => m.kind === 'camera')!.camera)
  expect(used).toBeTruthy()
  expect(used).not.toBe(door)
  await button(page, 'Chiudi la chiamata').click()
  await button(page, 'Va bene').click()
  await button(family, 'Va bene').click()
  // Se resta solo la camera porta, si continua in audio.
  await page.evaluate((id) => {
    window.media = []
    const real = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
    navigator.mediaDevices.enumerateDevices = async () => (await real()).filter((d) => d.kind !== 'videoinput' || d.deviceId === id)
  }, door)
  await show()
  await expect(page.getByText(/Non c’è una camera adatta/)).toBeVisible()
  expect(await live(page)).toEqual(['microfono'])
})

test('un promemoria che scatta in chiamata compare subito dopo', async ({ page, browser }) => {
  const { home, family } = await ready(page, browser)
  await button(page, 'Promemoria').click()
  await button(page, 'Sì, acconsento').click()
  await expect(page.getByText(/Per quanto tempo tenere le risposte/)).toBeVisible()
  await button(page, 'Torna indietro').click()
  await button(family, 'Chiama Giuseppe').click()
  await button(page, /Rispondi/).click({ timeout: 8000 })
  await expect(heading(page, 'Parla con Giulia')).toBeVisible({ timeout: 10_000 })
  sql(`with r as (insert into public.reminders (household_id, kind, name, times, weekdays) values ('${home.id}', 'medicine', 'Pastiglia', '{08:00}', '{1,2,3,4,5,6,7}') returning id)
    insert into public.reminder_occurrences (reminder_id, household_id, kind, name, due_at, prompt_at, deadline, expires_at)
    select id, '${home.id}', 'medicine', 'Pastiglia', now(), now(), now() + interval '30 minutes', now() + interval '30 days' from r`)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(1500)
  await expect(heading(page, 'È ora della medicina')).toHaveCount(0)
  await button(page, 'Chiudi la chiamata').click()
  await button(page, 'Va bene').click()
  await expect(heading(page, 'È ora della medicina')).toBeVisible()
})
