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

## Aperte
- Camera interna: pacchetto base o Plus; su richiesta, a eventi o periodica.
- Chi esprime il consenso se la capacità dell'anziano è ridotta (DPO).
- Informativa per visitatori, vicini e badanti ripresi (DPO).
- Regole del live video (PRD §16).
- SOS a schermo bloccato: una PWA non lo garantisce, incide sulla piattaforma.
- Piano M2, frase "È Marco, puoi aprire": in contrasto con PRD §10.
- La famiglia genera il codice dell'anziano: potrebbe usarlo per dare il consenso al suo posto. Serve una procedura di verifica prima del pilota.

## Prima del pilota
- Cifratura a riposo e regione UE del fornitore; in locale il database non è cifrato.
- Limiti di accesso di produzione e protezione dai bot: quelli locali sono alzati per i test.
- Conferma email, recupero password e cancellazione dell'account familiare.
- Revisione legale/DPO e DPIA quando richiesta.
