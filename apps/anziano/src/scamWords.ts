/**
 * Cerca nel testo di una telefonata le richieste tipiche delle truffe.
 * Il testo resta in memoria: qui non si salva e non si invia nulla.
 */
export type Sign = 'secrecy' | 'code' | 'money' | 'remote'

export const SIGN_TEXT: Record<Sign, string> = {
  secrecy: 'le chiedono di non parlarne o di non riagganciare',
  code: 'le chiedono un codice o i dati della carta',
  money: 'le chiedono soldi o oggetti di valore',
  remote: 'vogliono entrare nel suo computer o telefono',
}

const plain = (text: string) => ` ${text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ')} `
const near = (n: number) => `(?: \\w+){0,${n}} `

/** Basta una di queste frasi. */
const STRONG: [Sign, RegExp][] = [
  // "Non dica a nessuno il codice" è invece un consiglio giusto.
  ['secrecy', new RegExp(` non (?:lo |ne |glielo )?(?:dica|dire|dirlo|dirglielo|dir|parli|parlare|parlarne|parlatene)${near(2)}(?:nessuno|papa|mamma|figli[oa]|marito|moglie|famiglia)(?!${near(5)}(?:codic|pin|password))`)],
  ['secrecy', / non (?:riagganci|riattacchi|metta giu|chiuda (?:il telefono|la chiamata|la telefonata)) /],
  ['code', new RegExp(`(?<! non| mai| non mi| non ci) (?:legga|leggermi|detti|dettare|dettarmi|dica|dirmi|dia|darmi|mandi|mandarmi|comunicarmi)${near(5)}(?:codic[ei]|pin|password|cifre|carta di credito|dati della carta)`)],
  ['money', / cauzione /],
  ['money', / (?:cart[ae] regalo|gift card) /],
  ['money', new RegExp(` (?:spost|trasfer)\\w+${near(4)}(?:soldi|risparmi|denaro)`)],
  ['remote', / (?:any ?desk|team ?viewer) /],
  // Il nome del programma spesso viene capito male: conta anche la richiesta.
  ['remote', / (?:mi collego io|(?:installare|installi|scaricare|scarichi) un programma) /],
]
/** Queste parole da sole sono normali: conta una richiesta di denaro insieme ad almeno due degli altri gruppi. */
const MONEY = / (?:soldi|contanti|denaro|euro|oro|gioielli|bonifico|iban|risparmi|banconote|risarcimento|prelev\w+|pagare|paga|paghi) /
const CONTEXT = [
  / (?:carabinier\w+|maresciallo|polizia|questura|guardia di finanza|avvocato|giudice|procura|banca|poste|antifrode|notaio) /,
  / (?:incidente|arrest\w+|fermat[oa]|carcere|caserma|ospedale|indagine|sospett\w+|bloccat[oa]|fals[ei]|investito) /,
  / (?:subito|urgente|urgenza|immediatamente|entro un ora|adesso) /,
  new RegExp(` (?:passa|viene|arriva|mando|mandiamo|manda)${near(6)}(?:prender\\w*|ritirar\\w*|consegn\\w*)| (?:consegn|dia|dare)\\w*${near(2)}all? agente `),
]

export function findSigns(text: string): Sign[] {
  const t = plain(text)
  const found = new Set(STRONG.filter(([, re]) => re.test(t)).map(([sign]) => sign))
  if (MONEY.test(t) && CONTEXT.filter((re) => re.test(t)).length >= 2) found.add('money')
  return [...found]
}
