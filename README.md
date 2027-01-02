# T.A.L.I.A.

`home-assist` è il nome tecnico di repo, database e pacchetti. Stato: **M4b**, più il prototipo "Ascolta con me", prototipo locale. Non usare con persone o dati reali.

- `apps/anziano`: PWA per l'anziano (porta 5173)
- `apps/famiglia`: dashboard famiglia (porta 5174)
- `packages/db`: schema Supabase e accesso ai dati
- `packages/ui`: stili comuni
- `docs/DECISIONI.md`: scelte fatte e punti aperti

## Avvio
Servono Node 22+ e Docker.

```bash
npm install
npm run db:start
npm run env
npm run dev:famiglia
npm run dev:anziano   # in un altro terminale
```

Per provare subito, `npm run demo` crea una casa con l'account del familiare e il codice dell'anziano, e li mostra a schermo. L'anziano non ha email né password: entra solo con il codice. Un nuovo codice, quando viene usato, sostituisce il dispositivo precedente e azzera i consensi.

Oppure a mano:

1. Su http://localhost:5174 crei un account e una casa, poi generi il **codice per l'anziano**.
2. Su http://localhost:5173 inserisca il codice.
3. In **Camere e privacy** dia il consenso e colleghi la camera porta.

4. In **Promemoria** dia il consenso e autorizzi il familiare: ora può creare un promemoria dalla dashboard.

5. In **Camere e privacy > Camera porta** scelga a chi poter mandare la foto. Da lì in poi, dopo lo scatto compare **Chiedi a…**.

6. **È una truffa?** guida l'anziano con quattro domande durante una telefonata sospetta. Alla famiglia arriva qualcosa solo se preme **Avvisa…**. Dalla dashboard la famiglia tiene un proprio elenco di numeri segnalati.
7. **Chiama famiglia**: l'anziano dà il consenso, sceglie le persone e chiama. Dalla dashboard la famiglia chiama con **Chiama…**. Il video parte solo se ognuno accende la propria camera.
8. **Messaggi**: l'anziano sceglie chi può scrivergli. Il messaggio compare in grande e viene letto ad alta voce; può rispondere **Ho letto** o **Chiamami**.
9. **Ascolta con me** (prototipo, solo in locale e nella versione di prova): in "È una truffa?", con una telefonata **recitata** in vivavoce. Serve un browser che riconosca l'italiano sul dispositivo; altrimenti l'app lo dice e non ascolta. Misure in `studi/ascolto`.

Le chiamate vanno da un dispositivo all'altro. Fuori casa può servire il server di passaggio (TURN): si attiva con `TURN_KEY_ID` e `TURN_KEY_API_TOKEN` tra i segreti della funzione server. Senza, l'app prova solo il collegamento diretto.

Per ricevere i promemoria il tablet deve restare acceso, in carica e con l'app aperta. Dopo ogni apertura tocchi lo schermo una volta: il browser permette suono e voce solo dopo un tocco.

Chi aggiorna da una versione precedente riavvii lo stack, applichi le migrazioni e rigeneri `.env.local`, senza perdere i dati:

```bash
npm run db:stop && npm run db:start && npm run db:migrate && npm run env
```

Le chiavi locali per cifrare le foto e firmare le notifiche nascono al primo avvio in `packages/db/supabase/functions/.env`. Non vanno mai nel repo; senza `PHOTO_KEY` le foto salvate non sono più leggibili.

## Prova su tablet e telefono
Camera e notifiche funzionano solo su `localhost` o in HTTPS. Per usare altri dispositivi della stessa rete serve un certificato di cui si fidano, per esempio con [mkcert](https://github.com/FiloSottile/mkcert). Al posto di `192.168.1.10` metta l'indirizzo del suo computer.

```bash
mkdir -p certs
mkcert -install
mkcert -cert-file certs/cert.pem -key-file certs/key.pem 192.168.1.10 localhost
npm run lan:anziano
npm run lan:famiglia   # in un altro terminale
```

1. Installi sul tablet e sul telefono il certificato radice indicato da `mkcert -CAROOT` (`rootCA.pem`). **Non condivida mai `rootCA-key.pem`** e tolga il certificato dai dispositivi a fine prova.
2. Sul tablet apra `https://192.168.1.10:5173`, sul telefono `https://192.168.1.10:5174`.
3. Su iPhone aggiunga l'app famiglia alla schermata Home e la apra da lì, poi attivi le notifiche.

Usi questa modalità solo su una rete di casa fidata e con immagini di prova.

## Versione di prova online
Solo per persone invitate e con dati di prova: niente anziani o visitatori reali. Database e funzione stanno su Supabase in Irlanda, le pagine su Cloudflare, dietro Cloudflare Access.

1. Il progetto Supabase deve essere in `eu-west-1` e vuoto, o già configurato da questo script. Con un token in `SUPABASE_ACCESS_TOKEN`:
   ```bash
   node scripts/online.mjs <ref-del-progetto>
   npm run build:online
   ```
   Se indica impostazioni da cambiare in **Authentication**, le sistemi dal pannello Supabase e lo rilanci.

   Lo script si può rilanciare: applica solo le migrazioni mancanti e non cambia la chiave delle foto.
2. **Attivi Cloudflare Access prima di pubblicare**, poi carichi `apps/anziano/dist` e `apps/famiglia/dist` come due Worker di soli file.
3. Crei gli account da **Authentication > Users**. Le registrazioni sono chiuse: crea una casa solo un account inserito in `private.approved_accounts`.

Per cancellare tutto, foto e account compresi:
```bash
node scripts/online.mjs <ref-del-progetto> --cancella=<nome-del-progetto>
```
Poi elimini i due Worker e la regola di accesso dal pannello Cloudflare.

## Test
```bash
npx playwright install chromium   # solo la prima volta
npm run lint
npm run typecheck
npm run test:db
npm run test:e2e
```
I test usano lo stack locale acceso e due camere finte del browser.
