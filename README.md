# Prossimo

App di gestione code per negozi, uffici e attività con clienti in attesa.
Il cliente prende il numero dal telefono, segue la sua posizione e riceve
avvisi quando manca poco e quando è il suo turno.

## Funzioni

- Coda digitale con numero persistito sul dispositivo
- Avvisi "manca poco" e "tocca a te": suono, vibrazione e notifica browser
- Pannello operatore e pannello admin
- Schermo pubblico per il locale (`/schermo/<slug>`)
- Invito operatori tramite link (`/unisciti/<codice>`)
- Statistiche giornaliere con grafici
- QR code e report PDF

## Stack

React + Vite, Supabase (database, auth, realtime), deploy su Vercel.

## Sviluppo

```bash
npm ci
npm run dev
npm run lint
npm run build
```

Le migrazioni database sono in `supabase/migrations/` e vanno eseguite su
Supabase prima di unire modifiche che le richiedono. Le regole operative del
progetto sono in `CLAUDE.md`.
