# Documento di progetto
## Assistenza e protezione per anziani a casa

**Versione:** 0.2 — bozza di progetto  
**Data:** 30 dicembre 2026  
**Stato:** definizione prodotto e scope MVP; nome e brand da definire  
**Mercato iniziale:** Italia, focus Lombardia / Milano  
**Hardware di partenza:** PC, tablet o smartphone già in casa dell’anziano + webcam USB supplementare opzionale  
**Documento companion:** `PIANO_CLAUDE_CODE.md` per milestone, stack e prompt di sviluppo

> **Scopo del documento**  
> Definire il prodotto prima dello sviluppo. Il nome definitivo, il logo e l’identità visiva saranno decisioni separate, da prendere dopo la validazione del prodotto.

---

## 1. Sintesi esecutiva

> **Visione:** permettere a un anziano di vivere a casa propria con autonomia, serenità e sicurezza, senza sentirsi solo e senza essere truffato — e permettere alla famiglia di sapere che sta bene, senza doverlo controllare come un “sorvegliato”.

Il prodotto è un **assistente domestico digitale**, non una telecamera di sorveglianza. Si articola su tre pilastri:

1. **Benessere quotidiano:** promemoria e conferma di farmaci, pasti e routine.
2. **Protezione anti-truffa:** aiuto quando suona alla porta, arriva una chiamata sospetta o un messaggio sospetto.
3. **Connessione famiglia:** videochiamata semplice, messaggi e alert solo quando servono.

**Valori di prodotto:** cura, serenità, tranquillità, autonomia, privacy e fiducia.  
Il termine **Care** può essere usato nel positioning emotivo, ma non vincola il nome definitivo.

---

## 2. Problema e bisogni

### Anziani che vivono soli
- La famiglia può essere lontana o impegnata tutto il giorno.
- Le telefonate quotidiane non mostrano sempre se l’anziano ha mangiato, preso le medicine o ha bisogno di aiuto.
- Le soluzioni esistenti possono essere percepite come invasive, tecniche o stigmatizzanti.

### Truffe e situazioni di rischio
- Alla porta: finto corriere, finto tecnico, finto carabiniere o venditori aggressivi.
- Al telefono: finto call center, finto parente in difficoltà, richieste di denaro o codici bancari.
- Online: SMS, WhatsApp, email e QR code sospetti.

### Bisogni principali
- Sentirsi accompagnato, non spiato.
- Capire rapidamente chi è alla porta o al telefono.
- Ricordare farmaci e routine senza vergognarsi.
- Parlare con la famiglia con un solo tocco.
- Sapere che la camera non riprende sempre e non entra in spazi privati.

---

## 3. Utenti e ruoli

### 3.1 Anziano — utente principale
- Vive a casa propria, sufficientemente autonomo ma potenzialmente fragile.
- Usa un PC, tablet o smartphone già presente in casa.
- Ha bisogno di un’interfaccia semplice, vocale e con pulsanti grandi.
- Non deve percepire il prodotto come un controllo.

### 3.2 Famiglia — utente probabilmente pagante
- Figli, nipoti o altre persone di riferimento.
- Vuole informazioni sintetiche e alert rilevanti, non un flusso video continuo.
- Ipotesi da validare: la famiglia sostiene l’abbonamento.

### 3.3 Badante / assistente domiciliare — ruolo secondario
- Può confermare pasti e medicine, ricevere alert e comunicare con la famiglia.
- Permessi limitati e tracciati.

### 3.4 Utenti futuri
- Medico di base, farmacia, servizi sociali, assicurazioni: fuori scope MVP.

---

## 4. Principi di prodotto

1. **Presenza, non sorveglianza.** Niente streaming 24/7; eventi, foto e live solo quando necessario e con indicatore visibile per l’anziano.
2. **Semplicità radicale.** Una sola azione per schermata, voce in italiano, caratteri grandi e pulsanti accessibili.
3. **Pochi alert, ma utili.** Meglio un alert vero che molti falsi allarmi.
4. **Privacy by design.** Consenso esplicito e revocabile, zone off-limits, cancellazione e minimizzazione dei dati.
5. **AI onesta.** L’AI suggerisce, non decide. Per gli eventi critici serve conferma umana.
6. **Usa ciò che c’è già.** Niente hardware proprietario costoso nella MVP.
7. **Tono calma e rassicurante.** Il linguaggio non deve generare allarme o vergogna.

---

## 5. Funzionalità core

### Pilastro A — Benessere quotidiano
- Routine configurabili dalla famiglia: farmaci, pasti, idratazione e altri promemoria.
- Promemoria vocale all’anziano.
- Conferma con un grande pulsante verde o con la voce.
- Se manca la conferma, la famiglia riceve un promemoria, non un allarme immediato.

### Pilastro B — Protezione anti-truffa

#### “Chi è alla porta?”
1. L’anziano preme un pulsante o un comando vocale.
2. La webcam scatta una foto evento, non un video continuo.
3. L’AI descrive la situazione in parole semplici e confronta il volto con la lista dei volti noti, quando disponibile.
4. L’app risponde a voce: persona conosciuta, persona non riconosciuta o possibilità di errore.
5. La famiglia riceve un alert con foto ed evento.
6. Se la rete o l’AI non rispondono, l’app invita a non aprire finché non arriva una conferma umana.

#### “È una truffa?” — telefono
- Checklist vocale con domande semplici: soldi, segretezza, banca, urgenza.
- Database di numeri segnalati, con fonti e data di aggiornamento.
- Pulsante per bloccare e segnalare.

#### Messaggio sospetto
- Guida semplice per SMS, WhatsApp o email: non cliccare, non pagare, chiamare la famiglia.

### Pilastro C — Connessione famiglia
- Videochiamata in un tap.
- Pulsante “Chiama famiglia”.
- Messaggi vocali con trascrizione in caratteri grandi.
- Dashboard con timeline, stato della giornata e alert.
- Alert con escalation: info → controllo → emergenza.

### SOS
- Pulsante grande sempre accessibile, anche a schermo bloccato.
- Avvisa famiglia e contatti di emergenza configurati.
- Non promettere interventi automatici non supportati dall’infrastruttura.

---

## 6. Flussi principali

### Onboarding
1. La famiglia crea l’account e invita l’anziano con un codice semplice.
2. L’anziano valida il consenso in modo esplicito e revocabile.
3. La famiglia configura routine, contatti e zone della camera.

### Routine quotidiana
1. L’app ricorda a voce “È ora della pillola. L’hai presa?”.
2. L’anziano conferma “Sì, presa” oppure “No, dopo”.
3. L’evento entra nella timeline della famiglia.

### Porta
1. L’anziano avvia “Chi è alla porta?”.
2. La camera si attiva solo per l’evento richiesto.
3. L’app mostra e dice il risultato con un livello di confidenza.
4. La famiglia riceve la notifica.

### Emergenza
1. L’anziano preme SOS.
2. L’app avvisa i contatti configurati.
3. Se previsto, avvia una procedura di escalation.

---

## 7. Hardware e architettura tecnica

### Hardware
- PC, tablet o smartphone già in casa.
- Webcam USB supplementare opzionale, collegata a un hub come tablet Android.
- Posizionamento proposto: soggiorno/cucina e/o porta d’ingresso.
- Bagno e camera da letto esclusi per default.

### Componenti software — proposta da validare

| Componente | Ruolo | Tecnologia indicativa |
|---|---|---|
| App anziano | voce, routine, SOS, porta, anti-truffa | PWA o app mobile |
| App famiglia | dashboard, timeline, alert, live | web app + mobile |
| Backend | utenti, routine, eventi, foto, notifiche | Supabase o Firebase |
| AI vision | presenza, eventi, descrizione foto, volti noti | on-device e/o cloud solo per eventi |
| AI vocale | STT/TTS in italiano | Web Speech API per MVP; servizi cloud in fasi successive |
| Notifiche | push, email, SMS/chiamate per emergenze | fornitore da scegliere |

### Flusso dati “porta”
Webcam → hub → foto evento → AI locale/cloud → risposta vocale all’anziano + alert famiglia.

**Fail-safe:** se la rete o l’AI non rispondono, l’app non deve dare una risposta certa; deve invitare a non aprire e avvisare la famiglia.

### Modello dati indicativo
- utenti, ruoli e consensi
- nuclei familiari e dispositivi
- routine e conferme
- eventi e foto
- alert ed escalation
- numeri e truffe segnalate
- messaggi vocali e trascrizioni

---

## 8. UX/UI per l’anziano

- Caratteri molto grandi, alto contrasto e pulsanti ampi.
- Una sola azione per schermata.
- Voce prima di tutto: comandi e risposte in italiano.
- Colori semaforici: verde = ok, giallo = attenzione, rosso = pericolo.
- SOS e “Chi è alla porta?” accessibili anche a schermo bloccato.
- Nessun menu annidato, nessuna password complessa per l’anziano.
- Tono semplice, breve e rassicurante.

Per la famiglia: dashboard web/mobile, notifiche intelligenti e nessun spam.

---

## 9. Privacy, sicurezza e GDPR

Questo prodotto tratta dati sensibili, incluse immagini di una persona vulnerabile in casa.

**Requisiti obbligatori per la MVP:**
1. Consenso esplicito e revocabile dell’anziano, non solo della famiglia.
2. Indicatore visibile quando la camera è attiva.
3. Zone off-limits configurabili; bagno e camera da letto esclusi per default.
4. Niente registrazione video continua; solo foto di eventi, con conservazione configurabile.
5. Crittografia in transito e a riposo, permessi per ruolo e log degli accessi.
6. Cancellazione completa dei dati su richiesta.
7. Informativa privacy in italiano semplice.

Prima del lancio: valutazione legale/DPO, DPIA quando richiesta e verifica della classificazione del prodotto.

---

## 10. Limiti dell’AI e responsabilità

- La webcam non può provare con certezza che una persona “ha mangiato” o “ha preso le medicine”: serve conferma vocale o un dispositivo dedicato.
- Rilevamento di cadute e riconoscimento facciale possono sbagliare.
- Per eventi critici, l’AI deve segnalare una possibile situazione e richiedere verifica umana.
- Non promettere diagnosi, sicurezza garantita o prevenzione assoluta delle truffe.
- Il database anti-truffa va aggiornato e moderato continuativamente.

---

## 11. Scope MVP — MoSCoW

### Must have
1. Onboarding, ruoli e consensi.
2. Routine farmaci/pasti con promemoria vocale e conferma.
3. “Chi è alla porta?” con foto evento e lista volti noti.
4. Checklist anti-truffa telefono e database numeri segnalati.
5. SOS e check-in con escalation.
6. Dashboard famiglia con timeline e alert critici.
7. Videochiamata in un tap.
8. Privacy: consenso, indicatore camera, zone off-limits e cancellazione.

### Should have — subito dopo la MVP
- Rilevamento di possibile caduta o immobilità prolungata.
- Messaggi vocali con trascrizione.
- Avvisi truffe in zona e segnalazione numeri.
- Ruolo badante.

### Could have
- Pillbox smart, sensori porta/movimento, assistenti vocali.
- Analisi avanzata di SMS/WhatsApp.
- Integrazione con farmacia o medico di base.

### Esclusi dalla MVP
- Streaming 24/7 o registrazione continua.
- Diagnosi mediche o wearable sanitari.
- Hardware proprietario sviluppato da zero.
- Filtraggio nativo delle chiamate su iOS.

---

## 12. Roadmap

### Fase 0 — Validazione, 4–6 settimane
- 15 interviste con anziani, familiari e badanti.
- Test dei mockup “Chi è alla porta?”, home anziano e dashboard famiglia.
- Verifica dell’accettazione della webcam e del modello di prezzo.
- Output: scope MVP confermato e decisioni aperte aggiornate.

### Fase 1 — MVP e pilota, 2–3 mesi
- Sviluppo dei Must have.
- Test con 5–10 famiglie reali.
- Misurazione di falsi allarmi, tempi di risposta e adozione.

### Fase 2 — Consolidamento, circa 3 mesi
- Funzionalità Should have, miglioramento di AI, privacy e processo anti-truffa.

### Fase 3 — Scala
- Partnership B2B2C, kit webcam ed eventuali hardware dedicati.

---

## 13. Metriche e validazione

- Percentuale di routine confermate senza intervento della famiglia.
- Tempo di risposta a “Chi è alla porta?”.
- Alert critici veri versus falsi.
- Adozione dell’app dopo 30 giorni.
- Percentuale di rifiuto della webcam o disattivazione.
- Truffe segnalate o evitate.
- Percezione di serenità della famiglia.

### Test critico
Se l’anziano rifiuta la webcam oppure la famiglia riceve troppi falsi allarmi, il prodotto va ridisegnato prima di scalare l’AI.

### Soglie indicative da validare
- risposta porta entro 10 secondi;
- meno di 1 falso allarme critico al giorno per famiglia;
- adottabilità dopo 30 giorni.

---

## 14. Modello economico — ipotesi da validare

- abbonamento famiglia;
- kit webcam opzionale;
- freemium con funzioni base gratuite e AI avanzata a pagamento;
- partnership B2B2C in una fase successiva.

I prezzi non sono decisi. Vanno testati con famiglie reali prima di fissare il modello.

---

## 15. Rischi principali

| Rischio | Mitigazione |
|---|---|
| Rifiuto della webcam | framing “presenza”, consenso, off-limits e alternativa senza camera |
| Falsi allarmi AI | soglie configurabili, eventi limitati e conferma umana |
| Privacy/GDPR | DPIA, DPO, minimizzazione e legale prima del lancio |
| Errori AI | confidenza, verifica umana e fail-safe |
| Costi AI cloud | elaborazione on-device dove possibile e invio solo di eventi |
| Conflitto famiglia-anziano | dashboard trasparente e controlli condivisi |
| Responsabilità legale | posizionamento non medico, disclaimer e non promettere sicurezza assoluta |

---

## 16. Decisioni aperte

1. **Nome e brand:** da definire in una fase successiva; nessun nome è bloccato in questo documento.
2. Utente pagante e modello economico.
3. Posizionamento della webcam e zone off-limits.
4. Priorità tra controllo porta e controllo telefono.
5. Piattaforma principale per l’anziano.
6. Regole per il live video della famiglia.
7. Classificazione legale del prodotto.

---

## 17. Prossimi passi

1. Validare il problema con 15 interviste.
2. Creare 3 mockup: home anziano, “Chi è alla porta?” e dashboard famiglia.
3. Testare i mockup con anziani e familiari.
4. Confermare scope MVP, hardware e stack tecnico.
5. Definire nome, brand e identità visiva solo dopo la validazione del prodotto.

---

## Appendice — User stories

- Come anziano, voglio sapere chi è alla porta senza aprire a uno sconosciuto.
- Come anziano, voglio ricevere promemoria vocali per i farmaci.
- Come anziano, voglio parlare con la famiglia con un solo tocco.
- Come anziano, voglio sapere che la camera non registra sempre e non entra nei spazi privati.
- Come familiare, voglio sapere se la giornata sta andando bene, senza falsi allarmi continui.
- Come familiare, voglio essere avvisato subito per SOS, porta o possibili emergenze.

---

*Documento vivo: ogni intervista e ogni decisione deve aggiornarlo. Il nome definitivo sarà aggiunto solo quando sarà validato.*
