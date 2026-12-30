# Piano di sviluppo per Claude Code
### Da dare a Claude Code insieme al PRD

**Prodotto:** App di assistenza e protezione per anziani a casa — nome definitivo da definire  
**Hardware:** PC/tablet/smartphone esistente + webcam supplementare USB  
**Obiettivo MVP:** 5-10 famiglie pilota, non lancio pubblico

---

## 0. Regole per Claude Code

- Lavora per milestone, una alla volta. Non generare tutto il prodotto in una volta.
- Ogni milestone deve essere testabile con una demo funzionante.
- Rispetta i principi PRD §4: voce prima di tutto per l'anziano, privacy by design, niente streaming 24/7.
- Chiedi conferma prima di aggiungere dipendenze costose o servizi a pagamento.
- Scrivi codice commentato in italiano dove aiuta la manutenzione, commit piccoli e frequenti.

---

## 1. Stack consigliato (da confermare con Claude Code)

**Frontend anziano:** React + Vite (PWA) — funziona su tablet/PC/smartphone, installabile, offline-friendly  
**Frontend famiglia:** Next.js (dashboard web) — stessa codebase backend  
**Backend:** Supabase (Postgres + Auth + Storage + Realtime) oppure Firebase — scegliere uno, non entrambi  
**AI Vision:** 
- On-device: TensorFlow.js / ONNX per rilevamento persona
- Cloud (solo eventi): API vision per descrizione foto + confronto volti noti
- NON inviare video continui, solo foto evento
**Vocale:** Web Speech API (STT/TTS) per MVP, Whisper/TTS cloud in Fase 2  
**Notifiche:** Web Push + email per MVP, SMS/chiamate (Twilio) solo per emergenze in Fase 2  
**Webcam:** MediaDevices API (getUserMedia) — nessuna app nativa necessaria per MVP

**Alternativa se vuoi app native:** Flutter per anziano + famiglia. Decidi prima di iniziare.

---

## 2. Struttura repo suggerita

```
anziani-app/
├── apps/
│   ├── anziano/          # PWA anziano (schermo grande, voce, SOS)
│   └── famiglia/         # Dashboard famiglia (Next.js)
├── packages/
│   ├── ui/               # Componenti condivisi (pulsanti grandi, ecc.)
│   ├── db/               # Schema DB, migrazioni
│   └── ai/               # Prompt AI, pipeline vision, anti-truffa
├── docs/
│   ├── PRD.md            # Questo PRD
│   └── DECISIONI.md      # Decisioni aperte §16
└── README.md
```

---

## 3. Milestone MVP (in ordine)

### M0 — Setup e scheletro (giorno 1-3)
- [ ] Repo, lint, env, DB schema base: users, households, routines, events, known_faces, consents
- [ ] Auth: famiglia crea account, invita anziano (codice semplice, niente password complessa per anziano)
- [ ] Home anziano: 3 pulsanti grandi (SOS, Chi è alla porta?, Chiama famiglia) + orologio/data grandi
- [ ] Home famiglia: dashboard vuota con timeline placeholder

**Prompt per Claude Code:**
> "Crea lo scheletro del progetto secondo la struttura in PIANO_CLAUDE_CODE.md §2. Implementa solo M0: auth base, schema DB, home anziano con 3 pulsanti grandi accessibili (font 28px, alto contrasto), home famiglia placeholder. Non implementare AI o webcam in questa milestone."

### M1 — Routine farmaci/pasti vocali (settimana 1-2)
- [ ] Famiglia configura routine: farmaci (nome, ora, foto), pasti
- [ ] Anziano riceve promemoria vocale (TTS) all'ora giusta
- [ ] Anziano conferma con pulsante verde grande o voce
- [ ] Evento registrato in timeline famiglia: "Medicine prese 08:30"
- [ ] Escalation: nessuna conferma in 30 min → notifica famiglia

**Prompt:**
> "Implementa M1: CRUD routine per la famiglia, scheduler promemoria, TTS italiano per l'anziano, conferma pulsante+voce, timeline eventi. Testa con 1 routine di prova."

### M2 — Webcam evento porta + "Chi è alla porta?" (settimana 2-4) ⭐ Killer feature
- [ ] Anziano preme "Chi è alla porta?" → getUserMedia attiva webcam supplementare
- [ ] Scatta foto (non video continuo), mostra anteprima all'anziano
- [ ] AI descrive foto in 1 frase semplice + confronta con volti noti
- [ ] Risposta vocale: noto → "È Marco, puoi aprire" / sconosciuto → "Non lo riconosco, non aprire, ho avvisato [figlio]"
- [ ] Alert famiglia con foto in < 10 secondi
- [ ] Indicatore camera visibile, consenso, foto cancellate dopo 30 giorni
- [ ] Fail-safe: se rete/AI non risponde → "Non aprire finché non ti dico io"

**Prompt:**
> "Implementa M2. Attenzione a privacy: solo foto su richiesta, indicatore visibile, nessuna registrazione continua. L'AI deve rispondere in italiano semplice, mai con certezza assoluta per volti sconosciuti."

### M3 — Anti-truffa telefono base (settimana 4-5)
- [ ] Pulsante "È una truffa?" durante/ dopo chiamata
- [ ] Checklist vocale: 4 domande (soldi? segretezza? banca? fretta?)
- [ ] Database numeri segnalati (seed con numeri truffa noti in Italia, es. finti call center)
- [ ] Avviso vocale + segnalazione famiglia
- [ ] Pulsante "Blocca e segnala"

### M4 — Videochiamata 1-tap + messaggi vocali (settimana 5-6)
- [ ] Famiglia → anziano: chiamata WebRTC, anziano vede solo "Rispondi"
- [ ] Anziano → famiglia: pulsante "Chiama [nome]"
- [ ] Messaggio vocale famiglia → anziano con trascrizione grande

### M5 — Alert intelligenti, check-in, SOS (settimana 6-8)
- [ ] Check-in: nessuna interazione 4h → richiesta vocale → escalation
- [ ] SOS: pulsante sempre visibile → alert critico famiglia + contatti emergenza
- [ ] Livelli alert 1/2/3 (PRD §5 C4), niente spam
- [ ] Dashboard famiglia completa: stato 🟢🟡🔴, timeline, foto eventi

### M6 — Hardening pilota (settimana 8-12)
- [ ] Test con 5 famiglie reali, log falsi allarmi
- [ ] Privacy audit: consensi, cancellazione, log accessi, DPIA checklist
- [ ] Performance: risposta porta < 5 sec, funziona con Wi-Fi lento
- [ ] Onboarding guidato famiglia (10 minuti, senza tecnico)

---

## 4. Script interviste Fase 0 (prima di M2)

Fai 15 interviste (30 min). Domande chiave:

**Anziani:**
1. Vivi da solo? Chi ti aiuta?
2. Ti è mai successo che qualcuno suonasse e non sapevi chi era? Cosa hai fatto?
3. Ti hanno mai chiamato per truffarti? Come te ne sei accorto?
4. Accetteresti una webcam in soggiorno se serve a sapere chi è alla porta? Cosa ti spaventa?
5. Preferiresti un tablet sempre acceso o il tuo telefono?

**Figli:**
1. Come sai se tuo padre/madre ha mangiato e preso le medicine?
2. Qual è la tua paura più grande? (caduta, truffa, solitudine, altro)
3. Pagheresti 29€/mese per sapere che sta bene e per avvisi truffe? Perché sì/no?
4. Vorresti vedere in live quando vuoi, o solo su richiesta di tuo padre?
5. Cosa ti farebbe smettere di usare l'app dopo 1 mese?

**Output:** aggiorna PRD §16 e §14 con risposte reali. Se >50% rifiuta la camera → MVP senza camera (solo routine + anti-truffa telefono/porta vocale).

---

## 5. Mockup da fare prima del codice (1 giorno)

3 schermate ad alta fedeltà (Figma o HTML):
1. **Home anziano:** sfondo chiaro, 3 pulsanti enormi, ora grande, "Tutto bene" verde
2. **Chi è alla porta?:** foto webcam grande, testo enorme "Non lo riconosco. Non aprire.", pulsante "Avvisa [figlio]"
3. **Dashboard famiglia:** stato giornata, timeline, 1 foto evento porta, pulsanti "Chiama" / "Vedi live"

Testa i mockup con 3 anziani reali: capiscono in 5 secondi cosa fare?

---

## 6. Checklist privacy per Claude Code (non negoziabile)

- [ ] Consenso anziano separato, revocabile, loggato
- [ ] Camera mai attiva senza indicatore visibile
- [ ] Nessun video salvato, solo foto evento, retention 30 giorni
- [ ] Zone off-limits configurabili, bagno/camera esclusi di default
- [ ] Criptazione TLS + storage criptato, ruoli e permessi
- [ ] Cancellazione account/dati in 1 click
- [ ] Log accessi foto (chi ha visto cosa, quando)
- [ ] Informativa privacy e termini in italiano semplice

---

## 7. Cosa NON far fare a Claude Code nella MVP

- Non generare streaming 24/7 o registrazione continua
- Non generare diagnosi mediche o rilevamento malattie
- Non promettere "sicurezza garantita" in testi/UI
- Non usare volti reali di persone senza consenso per training
- Non integrare pagamenti finché il pilota non funziona

---

*Fine piano. Inizia da M0, valida con famiglie reali a ogni milestone.*
