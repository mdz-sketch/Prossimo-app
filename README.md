# Prossimo

App di gestione code per negozi, uffici e attività con clienti in attesa.
Il cliente prende il numero dal telefono, segue la sua posizione e riceve
avvisi quando manca poco e quando è il suo turno.

**Demo online:** [prossimo-app-dusky.vercel.app](https://prossimo-app-dusky.vercel.app)

## Funzioni

- Coda digitale con numero persistito sul dispositivo (un reload non fa
  perdere il numero già preso)
- Avvisi "manca poco" e "tocca a te": suono, vibrazione e notifica browser
- **Modalità totem**: un tablet/telefono lasciato in negozio per chi non
  ha lo smartphone. Legge il numero ad alta voce, lo mostra a schermo e,
  facoltativamente, lo stampa su una stampantina termica Bluetooth
- Pannello operatore e pannello admin
- Reparti/code indipendenti per sportello, chiamata prioritaria
- Prenotazioni per fascia oraria e feedback post-servizio (piano Pro+)
- Schermo pubblico per il locale (`/schermo/<slug>`)
- Invito operatori tramite link (`/unisciti/<codice>`)
- Statistiche con grafici (sempre con asse delle ordinate), export
  Excel/PDF, profondità storica in base al piano
- QR code e report PDF

## Piani

| | Gratis | Pro — €14,90/mese | Business — €24,90/mese + crediti |
|---|---|---|---|
| Attività/code | 1, coda singola | reparti multipli | reparti multipli |
| Statistiche | 12 mesi, no export (export +€5/mese) | 24 mesi, export incluso | illimitate, export incluso |
| Prenotazioni, staff multipli, feedback | – | ✅ | ✅ |
| SMS/WhatsApp al cliente | – | – | ✅ (a consumo) |

Dettagli e motivazioni delle scelte di pricing in
[`docs/piani-abbonamento.md`](docs/piani-abbonamento.md).

## Stack

React + Vite, Supabase (database, auth, realtime, RPC atomiche per
l'emissione dei numeri), pagamenti Stripe, deploy su Vercel.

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
