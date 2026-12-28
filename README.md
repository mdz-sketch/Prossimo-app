# Prossimo

App di gestione code per piccole attività (farmacie, parrucchieri, CAF,
officine, poliambulatori, uffici...): il cliente prende il numero dal
telefono o da un totem lasciato in negozio, senza installare nulla, e
l'operatore richiama i numeri da un pannello dedicato.

**Demo online:** [prossimo-app-dusky.vercel.app](https://prossimo-app-dusky.vercel.app)

## Funzionalità principali

- **Numero via QR code**, senza app da installare: il cliente scansiona
  e prende il numero dal browser.
- **Modalità totem**: un tablet/telefono lasciato in negozio per chi non
  ha lo smartphone. Legge il numero ad alta voce, lo mostra a schermo e,
  facoltativamente, lo stampa su una stampantina termica Bluetooth (ESC/POS).
- **Pannello operatore**: Avanti / Richiama / Assente, chiamata prioritaria,
  reparti/code indipendenti per sportello.
- **Notifiche multi-canale** quando è il turno del cliente: suono
  sintetizzato (Web Audio API), vibrazione, notifica push — tutte
  "best effort", indipendenti tra loro.
- **Stato persistito lato cliente** (`localStorage`): un reload o una
  scheda scaricata in background non fa perdere il numero già preso.
- **Prenotazioni** per fascia oraria (piano Pro+).
- **Feedback post-servizio** con redirect automatico a Google Recensioni
  per chi lascia 4-5 stelle (piano Pro+).
- **Statistiche** con grafici a barre (sempre con asse delle ordinate),
  export Excel/PDF, profondità storica in base al piano.
- **Ruoli**: proprietario, staff invitato via codice, admin con accesso
  diretto a tutte le attività.

## Piani

| | Gratis | Pro — €14,90/mese | Business — €24,90/mese + crediti |
|---|---|---|---|
| Attività/code | 1, coda singola | reparti multipli | reparti multipli |
| Statistiche | 12 mesi, no export (export +€5/mese) | 24 mesi, export incluso | illimitate, export incluso |
| Prenotazioni, staff multipli, feedback | – | ✅ | ✅ |
| SMS/WhatsApp al cliente | – | – | ✅ (a consumo) |

Dettagli e motivazioni delle scelte di pricing in
[`docs/piani-abbonamento.md`](docs/piani-abbonamento.md).

## Stack tecnico

React 19 + Vite, Supabase (Postgres + Auth + Realtime + RPC atomiche per
l'emissione dei numeri), pagamenti Stripe, deploy su Vercel.

## Sviluppo locale

```bash
npm install
cp .env.example .env.local   # valorizza VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
npm run dev
```

Altri comandi utili:

```bash
npm run build    # build di produzione
npm run lint     # ESLint
npm run preview  # serve la build di produzione in locale
```

Le migrazioni del database vivono in `supabase/migrations/` e vanno
applicate manualmente sul progetto Supabase (nessun accesso automatico
da qui a `*.supabase.co`).
