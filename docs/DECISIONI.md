# Decisioni tecniche e punti aperti

PRD e piano in questa cartella sono copie non modificate. Qui si annotano le scelte fatte nel codice.

## Confermate per M0
- Stack: Supabase, due app React + Vite (il piano indicava Next.js per la famiglia).
- Due camere con ruoli `door` e `interior`: consenso, permessi, eventi e retention separati.
- Porta avviata a mano dall'anziano. Interna con esito simulato: il codice non accende la camera per il controllo.
- Nessuna foto salvata o inviata. Il servizio Storage è spento.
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

## Aperte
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
- Notifiche push ed email alla famiglia: oggi chi non apre la dashboard non viene avvisato.
- Cifratura a riposo e regione UE del fornitore; in locale il database non è cifrato.
- Limiti di accesso di produzione e protezione dai bot: quelli locali sono alzati per i test.
- Conferma email, recupero password e cancellazione dell'account familiare.
- Revisione legale/DPO e DPIA quando richiesta.
