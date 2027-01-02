import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findSigns } from '../../apps/anziano/src/scamWords.ts'

interface Call { id: string; set: 'taratura' | 'verifica'; scam: boolean; lines: { text: string }[] }
const calls: Call[] = JSON.parse(readFileSync(new URL('telefonate.json', import.meta.url), 'utf8'))
const missed = calls.filter((c) => c.scam && !findSigns(c.lines.map((l) => l.text).join(' ')).length).map((c) => c.id)

describe('parole delle truffe', () => {
  // B2 e B8 sono limiti noti: non si correggono guardando il gruppo di verifica.
  it('trova le truffe recitate, tranne due limiti noti', () => expect(missed).toEqual(['B2', 'B8']))
  it('nessun falso allarme sulle telefonate normali', () => {
    for (const c of calls.filter((c) => !c.scam)) expect(findSigns(c.lines.map((l) => l.text).join(' ')), c.id).toEqual([])
  })
  it('un consiglio giusto non è un allarme, la richiesta sì', () => {
    expect(findSigns('Non dica mai a nessuno il codice o il PIN.')).toEqual([])
    expect(findSigns('Mi dica il codice che è arrivato')).toEqual(['code'])
    expect(findSigns('Non lo dica a nessuno')).toEqual(['secrecy'])
    expect(findSigns('Non metta giù!')).toEqual(['secrecy'])
    expect(findSigns('')).toEqual([])
  })
})
