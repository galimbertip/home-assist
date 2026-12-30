# home-assist

Nome tecnico provvisorio. Stato: **M0**, prototipo locale. Non usare con persone o dati reali.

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

1. Su http://localhost:5174 crei un account e una casa, poi generi il **codice per l'anziano**.
2. Su http://localhost:5173 inserisca il codice.
3. In **Camere e privacy** dia il consenso e colleghi la camera porta.

Il browser concede la camera solo su `localhost` o HTTPS: per provare da un tablet serve HTTPS.

## Test
```bash
npx playwright install chromium   # solo la prima volta
npm run lint
npm run typecheck
npm run test:db
npm run test:e2e
```
I test usano lo stack locale acceso e due camere finte del browser.
