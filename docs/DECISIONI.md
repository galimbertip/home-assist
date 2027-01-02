# Decisioni tecniche e punti aperti

PRD e piano in questa cartella sono copie non modificate. Qui si annotano le scelte fatte nel codice.

## Confermate per M0
- Stack: Supabase, due app React + Vite (il piano indicava Next.js per la famiglia).
- Due camere con ruoli `door` e `interior`: consenso, permessi, eventi e retention separati.
- Porta avviata a mano dall'anziano. Interna con esito simulato: il codice non accende la camera per il controllo.
- Nessuna foto salvata o inviata (superato in M2a, solo su richiesta). Il servizio Storage è spento.
- ESLint per il lint. TypeScript resta alla 6.0 finché `typescript-eslint` non supporta la 7.
- Retention predefinita 30 giorni, solo riducibile.

## Prese durante lo sviluppo, da rivedere
- **Accesso agli eventi:** la famiglia non vede nulla finché l'anziano non la autorizza, camera per camera. Il badante non vede eventi camera.
- **Revoca:** nasconde subito alla famiglia anche gli eventi passati; non li elimina.
- **Stanze:** la famiglia può escluderle, solo l'anziano può riammetterle. Bagno e camera da letto sono bloccati dal database.
- **Nuovo dispositivo dell'anziano:** azzera consensi, permessi e camere. In M0 l'anziano usa un dispositivo alla volta; il modello dati ne prevede più di uno.
- **"Tutto bene" e promemoria del mockup:** assenti, perché in M0 nessun dato li giustificherebbe.
- **SOS e Chiama famiglia:** solo dimostrativi, lo dicono sul pulsante e nella schermata.

## Nome e logo
- Nome dell'app: T.A.L.I.A., pronunciato e letto dalla voce "Talia". Nel codice resta `home-assist`.
- `packages/ui/src/logo.svg` è ricavato dal PNG fornito. Se arriva il vettoriale originale, sostituirlo.
- L'icona usa solo la "I" con l'arco: il nome intero sarebbe illeggibile.
- La sigla per esteso non compare nelle app: testo da confermare.
- Marchio e dominio non ancora verificati.

## M1, promemoria
Confermate: solo pulsanti, avvisi solo nella dashboard, nessuna foto dei farmaci, app sempre aperta sul tablet.

Prese durante lo sviluppo, da rivedere:
- **Rinvii e limite di tempo:** due rinvii da 15 minuti non stanno in 30 minuti. "No, dopo" sposta quindi il limite, mai oltre un'ora dall'orario previsto. Senza rinvii resta di 30 minuti.
- **Prima il consenso, poi i dati:** la famiglia non può inserire farmaci finché l'anziano non acconsente e non la autorizza.
- **Revoca:** nasconde promemoria e risposte alla famiglia; per eliminarli c'è "Cancella promemoria e risposte".
- **Registro:** la dashboard si aggiorna ogni minuto, ma registra al massimo una lettura ogni 15 minuti per familiare.
- **Porta e SOS** restano raggiungibili mentre un promemoria è a schermo.
- **Ritorno automatico alla home** dopo 2 minuti senza tocchi, per non nascondere i promemoria.

## M2a, foto a un familiare
Confermate: invio solo su richiesta dell'anziano, foto conservata 24 ore, notifiche push del browser, volti noti esclusi.

Prese durante lo sviluppo, da rivedere:
- **Foto cifrata nel database, non nello Storage.** Revoca, scadenza e cancellazione la eliminano nella stessa transazione, senza file orfani. Contropartita: la copia cifrata può restare nei backup del database fino alla loro scadenza.
- **Un solo familiare per volta.** Il consenso vale per una persona precisa; cambiarla elimina le foto inviate alla precedente.
- **Notifica vuota**, senza contenuto da cifrare: non serve una libreria. Il testo generico è nell'app.
- **"La conosco" richiede di aver aperto la foto.** Le risposte valgono entro 2 minuti e conta la prima.
- **Conferma di ricezione:** il familiare sa se la risposta è arrivata al dispositivo, altrimenti è invitato a telefonare.
- Senza consenso all'invio, "Voglio sentire..." resta un invito a telefonare e lo dichiara.

## M3, telefonate sospette
Confermate: numeri inseriti solo dalla famiglia, nessun blocco automatico, avvisi tenuti 30 giorni (o 7), risposte con pulsanti e non a voce. M2b (descrizione della foto con AI) rimandata a dopo il parere del DPO.

Prese durante lo sviluppo, da rivedere:
- **Basta un "Sì" o un "Non lo so"** per consigliare di riagganciare. Con quattro "No" l'app dice che non può esserne certa.
- **Le risposte restano sul dispositivo** finché l'anziano non preme "Avvisa…". Premere vale per quell'avviso e quella persona: non c'è un consenso permanente.
- **Il numero di chi ha chiamato non viene chiesto né inviato.** Quello scritto in "Controlla un numero" arriva al database solo per il confronto e non viene salvato.
- **L'elenco dei numeri è privato di ogni casa.** I numeri possono essere falsificati: l'app avvisa di non segnalare banche o enti.
- Le domande funzionano anche senza rete, se l'app è già aperta o installata.

## M4a, chiamate
Confermate: chiamate prima dei messaggi (M4b), camera del tablet e mai quella della porta, video solo su richiesta, server di passaggio (TURN) di Cloudflare, Supabase Realtime.

Prese durante lo sviluppo, da rivedere:
- **Consenso separato, più la scelta delle persone.** Valgono in entrambe le direzioni e si azzerano con un nuovo dispositivo dell'anziano.
- **Nel database restano solo persone, data, durata ed esito.** I dati tecnici per collegarsi passano da Realtime senza essere salvati.
- **Anche la camera interna è esclusa dalle chiamate.** Se l'app non riconosce con certezza le camere assegnate, la chiamata resta solo audio.
- **Durata massima 30 minuti**, squillo 45 secondi, una chiamata alla volta per casa.
- **Uno squillo non copre mai l'indicatore della camera porta:** aspetta che si spenga.
- **I promemoria aspettano la fine della chiamata**, ma il loro limite di tempo continua a scorrere.
- La revoca chiude la chiamata dal lato dell'anziano: il suo dispositivo spegne microfono e camera.

## M4b, messaggi
Confermata: messaggi scritti e letti dal tablet, al posto dei vocali con trascrizione, che manderebbe l'audio a un servizio esterno.

Prese durante lo sviluppo, da rivedere:
- **Scegliere la persona è il consenso**, separato da quello delle chiamate. Toglierla elimina i suoi messaggi non letti.
- **Lettura automatica ad alta voce:** chi è in casa può sentire. Dalle 22 alle 7 il messaggio compare senza suono.
- **Il familiare vede** se il messaggio è comparso e se è stato letto; l'anziano ne è informato prima di scegliere.
- **Ordine sullo schermo:** chiamata, promemoria, messaggio. Porta, "È una truffa?" e SOS restano raggiungibili.
- Al massimo 300 caratteri, 5 messaggi non letti e 30 al giorno per persona. Conservati 30 giorni (o 7).
- Il testo è protetto dai permessi del database, ma non cifrato dall'app come le foto.

## Prototipo "Ascolta con me"
Confermato: telefonate recitate in vivavoce, in locale e nella versione di prova riservata agli invitati. Misure e limiti in `studi/ascolto/README.md`.

Prese durante lo sviluppo, da rivedere:
- **Mai audio fuori dal dispositivo.** Se il browser non garantisce il riconoscimento locale dell'italiano, l'app non ascolta.
- **Nessuna registrazione, testo o avviso alla famiglia.** Le ultime parole restano in memoria finché il microfono è acceso.
- **Si accende solo a mano** e si spegne da solo: a un allarme, a una chiamata, se l'app va in secondo piano, dopo 30 minuti.
- **Il silenzio non rassicura:** lo schermo lo ripete mentre ascolta.
- **Fuori da una versione pubblica:** senza `VITE_TRIAL=1` il codice viene escluso dalla compilazione, e un test lo controlla.
- I promemoria e i messaggi aspettano la fine dell'ascolto.

## Versione di prova online
Confermate: Supabase Free in Irlanda (UE; il piano indicava Francoforte), Cloudflare per le pagine, 2-3 persone invitate, solo dati di prova.

- **Cloudflare Access protegge le pagine, non il database**, che è raggiungibile da Internet. Per questo le registrazioni sono chiuse nel database: crea una casa solo un account approvato.
- La funzione delle foto rifiuta ogni regione diversa da quella scelta.
- Le notifiche passano da Google, Apple o Mozilla, vuote. Cloudflare vede le email dei tester.
- Il piano Free si ferma dopo una settimana senza uso e non ha backup.

## Aperte
- Ascolto delle telefonate: prova su un tablet vero con persone che recitano, poi parere legale (art. 617 c.p. e dati di chi chiama) prima di qualunque uso reale.
- Moduli facoltativi: assenza di movimento con un sensore radar o con la camera interna; camera al cancello. Serve decidere l'hub in casa. I segni vitali richiedono prima un parere sui dispositivi medici.
- Chi entra nell'account di un familiare potrebbe scrivere messaggi ingannevoli: valutare la verifica in due passaggi.
- Collegamento diretto: ogni partecipante può risalire all'indirizzo di rete dell'altro. Il server di passaggio usa una rete mondiale, non solo UE (DPO).
- Chi riceve il video può registrarlo con altri mezzi: va detto nell'informativa.
- Squillo sul telefono del familiare: una pagina web può solo mandare una notifica. Per uno squillo vero serve un'app nativa.
- Dopo 2 minuti senza tocchi si torna alla home, anche durante le domande: da osservare con anziani veri al telefono.
- Testo delle quattro domande: da provare con anziani e, se possibile, con la Polizia Postale o un'associazione di consumatori.
- Risposte solo mentre l'anziano è sulla schermata di attesa: se esce, non la vede.
- Durata del limite per farmaci con orario critico: va validata con un medico.
- Classificazione del prodotto (dispositivo medico o no) alla luce dei promemoria sui farmaci.
- Camera interna: pacchetto base o Plus; su richiesta, a eventi o periodica.
- Chi esprime il consenso se la capacità dell'anziano è ridotta (DPO).
- Informativa per visitatori, vicini e badanti ripresi (DPO).
- Regole del live video (PRD §16).
- SOS a schermo bloccato: una PWA non lo garantisce, incide sulla piattaforma.
- Piano M2, frase "È Marco, puoi aprire": in contrasto con PRD §10.
- La famiglia genera il codice dell'anziano: potrebbe usarlo per dare il consenso al suo posto. Serve una procedura di verifica prima del pilota.

## Prima del pilota
- Conservazione e rotazione di `PHOTO_KEY` in un gestore di segreti; durata dei backup del database.
- `VAPID_SUBJECT` con un contatto reale.
- Tempo di arrivo delle notifiche su telefoni veri.
- Informativa: chi riceve la foto può farne una copia.
- Notifiche per i promemoria non confermati: oggi chi non apre la dashboard non viene avvisato.
- Cifratura a riposo e regione UE del fornitore; in locale il database non è cifrato.
- Limiti di accesso di produzione e protezione dai bot: quelli locali sono alzati per i test.
- Conferma email, recupero password e cancellazione dell'account familiare.
- Revisione legale/DPO e DPIA quando richiesta.
