// Riceve il payload di un Database Webhook su UPDATE di "businesses" o di
// "reparti" e invia le notifiche push vere (Web Push standard: funzionano
// anche ad app chiusa, se installata come PWA) e/o SMS/WhatsApp (Twilio,
// se configurati) quando:
// 1) la coda supera la soglia impostata dal titolare (soglia_coda,
//    solo a livello di attivita': i reparti non hanno una soglia propria);
// 2) un cliente arriva a 3 numeri o meno dal proprio turno ("manca poco",
//    una volta sola: la sottoscrizione resta viva, solo segnata);
// 3) e' esattamente il turno del cliente (ticket_number == current, o
//    chiamata_prioritaria per una chiamata fuori ordine): qui la
//    sottoscrizione ha finito il suo lavoro e viene eliminata.
//
// Reparti (code multiple all'interno della stessa attivita', vedi
// 20260908030000_reparti.sql): ciascun reparto ha la propria numerazione
// indipendente (reparti.current/last_issued), quindi il payload del
// webhook per un aggiornamento di "reparti" ha una forma diversa da
// quello di "businesses" (niente soglia_coda/sms_abilitato/nome -- questi
// restano scelte a livello di attivita', non ancora per singolo reparto).
// Si riconosce dalla presenza di business_id nel record (le righe di
// "businesses" non hanno questo campo).
//
// Configurazione richiesta una tantum, da Supabase -> Edge Functions ->
// send-push -> Secrets:
// - VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (generate insieme al codice
//   frontend: la chiave pubblica e' anche in src/lib/push.js. Non
//   rigenerarle dopo il primo deploy, invaliderebbe tutte le
//   sottoscrizioni gia' salvate).
// - TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER (solo se si
//   vuole anche l'SMS: senza queste l'invio SMS viene saltato in
//   silenzio, il push continua a funzionare comunque). L'SMS al cliente
//   va comunque abilitato per-attivita' dal titolare (businesses.
//   sms_abilitato), quindi non parte mai per un'attivita' che non l'ha
//   attivato esplicitamente. Non ancora disponibile per i reparti (stesso
//   ambito v1 della migration reparti).
// - META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_PHONE_NUMBER_ID (solo se si
//   vuole anche WhatsApp): WhatsApp Cloud API di Meta chiamata
//   direttamente (Graph API), non tramite Twilio -- nessun costo di
//   infrastruttura, il numero di test che Meta assegna in "API Setup" e'
//   gratuito. Restano comunque le regole della piattaforma WhatsApp,
//   Meta o Twilio che sia: un messaggio avviato dall'attivita' (non in
//   risposta a un messaggio del cliente, come "e' il tuo turno") richiede
//   un template approvato da Meta -- solo le risposte entro 24h da un
//   messaggio del cliente possono usare testo libero. Stesso
//   comportamento "salta in silenzio se mancante" dell'SMS, gia'
//   abilitato per-attivita' da businesses.whatsapp_abilitato.
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono gia' disponibili di
// default in ogni Edge Function Supabase, non serve impostarle a mano.
// - WEBHOOK_SECRET (obbligatorio): un segreto a scelta, generato da te
//   (es. `openssl rand -hex 32`). Senza, la function rifiuta ogni
//   richiesta (fail-closed, vedi sotto) -- il push/SMS smette di
//   funzionare finche' non e' impostato, invece di restare apribile da
//   chiunque conosca l'URL.
//
// I webhook che chiamano questa function vanno configurati a parte dalla
// dashboard (Database -> Webhooks): tabelle "businesses" e "reparti",
// evento UPDATE, stessa destinazione (l'URL di questa function una volta
// deployata) per entrambi -- oppure, se il progetto usa il trigger SQL di
// 20260814010000_trigger_push_via_sql.sql, la migration
// 20260916000000_push_reparti_e_chiamata_prioritaria.sql aggiunge gia' lo
// stesso trigger anche su "reparti", nessuna azione extra richiesta.
//
// SICUREZZA: questa function viene chiamata via HTTP pubblico (e' l'URL
// che il Database Webhook di Supabase deve poter raggiungere), quindi
// chiunque lo conosca potrebbe altrimenti spedire un payload finto come
// se fosse un vero UPDATE di "businesses"/"reparti" -- push, SMS e
// WhatsApp veri ai clienti, cancellazione di sottoscrizioni, costo SMS
// reale. Per ogni webhook configurato in dashboard (Database -> Webhooks
// -> businesses/reparti -> HTTP Headers) va aggiunto un header
// "x-webhook-secret" con lo stesso valore di WEBHOOK_SECRET impostato
// qui sotto come secret della function: senza quell'header che combacia,
// la richiesta viene rifiutata con 401 prima di leggere il payload.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
webpush.setVapidDetails("mailto:info@prossimo.app", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const TWILIO_ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID");
const TWILIO_AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN");
const TWILIO_FROM_NUMBER = Deno.env.get("TWILIO_FROM_NUMBER");
const META_WHATSAPP_ACCESS_TOKEN = Deno.env.get("META_WHATSAPP_ACCESS_TOKEN");
const META_WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("META_WHATSAPP_PHONE_NUMBER_ID");
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET");

// Confronto a tempo costante: un normale "===" su stringhe esce prima al
// primo carattere diverso, e la differenza di tempo (minima, ma misurabile
// da remoto con abbastanza tentativi) permetterebbe in teoria di indovinare
// il segreto carattere per carattere. Qui si confronta sempre l'intera
// lunghezza del segreto atteso, qualunque sia l'header ricevuto.
function segretoValido(headerRicevuto: string | null) {
  if (!WEBHOOK_SECRET || !headerRicevuto) return false;
  if (headerRicevuto.length !== WEBHOOK_SECRET.length) return false;
  let diff = 0;
  for (let i = 0; i < WEBHOOK_SECRET.length; i++) {
    diff |= headerRicevuto.charCodeAt(i) ^ WEBHOOK_SECRET.charCodeAt(i);
  }
  return diff === 0;
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const SOGLIA_AVVISO_CLIENTE = 3;

async function invia(sub: { id: string; endpoint: string; p256dh: string; auth: string }, payload: unknown) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload)
    );
  } catch (err) {
    // Sottoscrizione scaduta/revocata: la rimuoviamo, altrimenti
    // riproveremmo invano ad ogni futuro avanzamento della coda.
    const statusCode = (err as { statusCode?: number })?.statusCode;
    if (statusCode === 410 || statusCode === 404) {
      await supabase.from("push_subscriptions").delete().eq("id", sub.id);
    } else {
      console.error("Invio push fallito:", err);
    }
  }
}

// Chiamata REST diretta all'API di Twilio (nessun SDK: piu' semplice da
// far girare su Deno). Se le secrets non sono configurate, salta senza
// errori -- il resto della function (push) deve continuare a funzionare
// anche per chi non ha mai configurato l'SMS.
async function inviaSms(telefono: string, corpo: string) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) return;
  try {
    const auth = btoa(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`);
    const body = new URLSearchParams({ To: telefono, From: TWILIO_FROM_NUMBER, Body: corpo });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      }
    );
    if (!res.ok) {
      console.error("Invio SMS fallito:", await res.text());
    }
  } catch (err) {
    console.error("Invio SMS fallito:", err);
  }
}

// WhatsApp Cloud API di Meta, chiamata direttamente via Graph API (non
// tramite Twilio): "to" vuole solo cifre (senza "+" ne' "whatsapp:").
async function inviaWhatsapp(telefono: string, corpo: string) {
  if (!META_WHATSAPP_ACCESS_TOKEN || !META_WHATSAPP_PHONE_NUMBER_ID) return;
  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${META_WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${META_WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: telefono.replace("+", ""),
          type: "text",
          text: { body: corpo },
        }),
      }
    );
    if (!res.ok) {
      console.error("Invio WhatsApp fallito:", await res.text());
    }
  } catch (err) {
    console.error("Invio WhatsApp fallito:", err);
  }
}

// Twilio (SMS e WhatsApp) richiede il formato internazionale E.164
// ("+39..."): il campo telefono lato cliente (src/App.jsx) e' un
// semplice <input type="tel"> senza normalizzazione, quindi arrivano
// spesso numeri italiani senza prefisso (es. "3288736867") -- inviarli
// cosi' a Twilio viene rifiutato in silenzio (l'errore lo si vede solo
// nei log della funzione, non in questa dashboard). +39 come default e'
// ragionevole per un pubblico italiano; chi lo scrive gia' col prefisso
// (qualsiasi prefisso, non solo +39) non viene toccato.
function normalizzaE164(telefono: string) {
  const pulito = telefono.trim().replace(/[\s()-]/g, "");
  if (pulito.startsWith("+")) return pulito;
  if (pulito.startsWith("00")) return `+${pulito.slice(2)}`;
  return `+39${pulito}`;
}

// Dispatcher: sms_notifiche.canale decide se il messaggio va per SMS o
// WhatsApp, il resto della logica (soglie, testo, cancellazione riga) e'
// identico per i due canali.
async function inviaMessaggioTesto(riga: { telefono: string; canale: string }, corpo: string) {
  const telefono = normalizzaE164(riga.telefono);
  if (riga.canale === "whatsapp") {
    await inviaWhatsapp(telefono, corpo);
  } else {
    await inviaSms(telefono, corpo);
  }
}

// --- Aggiornamento di un reparto: solo "manca poco" / "e' il tuo turno"
// al cliente, filtrati per reparto_id (numerazione indipendente per
// reparto, vedi sopra). Niente soglia coda/SMS: fuori dall'ambito v1.
async function gestisciAggiornamentoReparto(record: Record<string, unknown>) {
  const repartoId = record.id as string;
  const businessId = record.business_id as string;
  const current = (record.current as number) ?? 0;

  const { data: business } = await supabase
    .from("businesses")
    .select("name")
    .eq("id", businessId)
    .single();
  const nome = business?.name ?? "";

  const { data: subsVicino } = await supabase
    .from("push_subscriptions")
    .select("*")
    .eq("reparto_id", repartoId)
    .not("ticket_number", "is", null)
    .gt("ticket_number", current)
    .lte("ticket_number", current + SOGLIA_AVVISO_CLIENTE)
    .eq("avviso_vicino_inviato", false);

  for (const sub of subsVicino ?? []) {
    const posizione = sub.ticket_number - current - 1;
    await invia(sub, {
      title: `${nome}: manca poco!`,
      body: posizione <= 0
        ? "Tocca a te tra pochissimo, preparati."
        : `Mancano solo ${posizione} numeri prima del tuo turno.`,
      url: "/",
    });
    await supabase.from("push_subscriptions").update({ avviso_vicino_inviato: true }).eq("id", sub.id);
  }

  const { data: subsTurno } = await supabase
    .from("push_subscriptions")
    .select("*")
    .eq("reparto_id", repartoId)
    .eq("ticket_number", current);

  for (const sub of subsTurno ?? []) {
    await invia(sub, {
      title: `${nome}: tocca a te!`,
      body: "È il tuo turno, vai alla cassa.",
      url: "/",
    });
    await supabase.from("push_subscriptions").delete().eq("id", sub.id);
  }
}

Deno.serve(async (req) => {
  // Solo il Database Webhook di Supabase, configurato con l'header
  // "x-webhook-secret" (vedi commento in cima al file), puo' chiamare
  // questa function: altrimenti chiunque conosca l'URL potrebbe fingersi
  // il webhook e far partire push/SMS/WhatsApp veri o cancellare
  // sottoscrizioni. Rifiutata PRIMA di leggere il body, cosi' un payload
  // malformato o enorme da un chiamante non autorizzato non viene nemmeno
  // parsato.
  if (!segretoValido(req.headers.get("x-webhook-secret"))) {
    return new Response("unauthorized", { status: 401 });
  }

  const { record, old_record } = await req.json();
  if (!record || !old_record) return new Response("ok", { status: 200 });

  // Le righe di "reparti" hanno business_id, quelle di "businesses" no:
  // basta per distinguere quale tabella ha generato l'update.
  if (record.business_id != null) {
    await gestisciAggiornamentoReparto(record);
    return new Response("ok", { status: 200 });
  }

  const businessId = record.id;
  const current = record.current ?? 0;
  const lastIssued = record.last_issued ?? 0;
  const oldCurrent = old_record.current ?? 0;
  const oldLastIssued = old_record.last_issued ?? 0;

  // --- 1) Avviso coda lunga per titolare/staff (solo soglia sul numero in
  // coda: la soglia sull'attesa stimata resta per ora solo lato client,
  // richiederebbe qui una query aggiuntiva sullo storico dei ticket). ------
  if (record.soglia_coda != null) {
    const inCodaPrima = Math.max(oldLastIssued - oldCurrent, 0);
    const inCodaOra = Math.max(lastIssued - current, 0);
    const superataPrima = inCodaPrima > record.soglia_coda;
    const superataOra = inCodaOra > record.soglia_coda;

    if (superataOra && !superataPrima) {
      const { data: subs } = await supabase
        .from("push_subscriptions")
        .select("*")
        .eq("business_id", businessId)
        .not("user_id", "is", null);

      for (const sub of subs ?? []) {
        await invia(sub, {
          title: `${record.name}: coda lunga`,
          body: `${inCodaOra} persone in coda (soglia: ${record.soglia_coda})`,
          url: "/",
        });
      }
    }
  }

  // --- 2) Push al cliente: mancano pochi numeri (una volta sola, non si
  // elimina la sottoscrizione: serve ancora per il punto 3 qui sotto).
  // reparto_id nullo: solo i clienti senza reparto (coda unica), quelli
  // di un reparto sono gestiti da gestisciAggiornamentoReparto sopra. ------
  const { data: subsVicino } = await supabase
    .from("push_subscriptions")
    .select("*")
    .eq("business_id", businessId)
    .is("reparto_id", null)
    .not("ticket_number", "is", null)
    .gt("ticket_number", current)
    .lte("ticket_number", current + SOGLIA_AVVISO_CLIENTE)
    .eq("avviso_vicino_inviato", false);

  for (const sub of subsVicino ?? []) {
    const posizione = sub.ticket_number - current - 1;
    await invia(sub, {
      title: `${record.name}: manca poco!`,
      body: posizione <= 0
        ? "Tocca a te tra pochissimo, preparati."
        : `Mancano solo ${posizione} numeri prima del tuo turno.`,
      url: "/",
    });
    await supabase.from("push_subscriptions").update({ avviso_vicino_inviato: true }).eq("id", sub.id);
  }

  // --- 3) Push al cliente: e' il suo turno ---------------------------------
  const { data: subsTurno } = await supabase
    .from("push_subscriptions")
    .select("*")
    .eq("business_id", businessId)
    .is("reparto_id", null)
    .eq("ticket_number", current);

  for (const sub of subsTurno ?? []) {
    await invia(sub, {
      title: `${record.name}: tocca a te!`,
      body: "È il tuo turno, vai alla cassa.",
      url: "/",
    });
    // Qui la sottoscrizione ha finito il suo lavoro: si elimina.
    await supabase.from("push_subscriptions").delete().eq("id", sub.id);
  }

  // --- 3b) Push al cliente: chiamata prioritaria (fuori ordine). Non
  // sposta "current" (vedi 20260908020000_chiamata_prioritaria.sql), quindi
  // senza questo blocco il punto 3 sopra non lo intercetta mai: il
  // controllo su "distinct from old" evita di reinviare ad ogni update
  // (es. quando annulla_prioritario la azzera di nuovo a null). ------------
  if (record.chiamata_prioritaria != null && record.chiamata_prioritaria !== old_record.chiamata_prioritaria) {
    const { data: subsPrioritari } = await supabase
      .from("push_subscriptions")
      .select("*")
      .eq("business_id", businessId)
      .is("reparto_id", null)
      .eq("ticket_number", record.chiamata_prioritaria);

    for (const sub of subsPrioritari ?? []) {
      await invia(sub, {
        title: `${record.name}: tocca a te!`,
        body: "Sei stato chiamato con priorita', vai alla cassa.",
        url: "/",
      });
      await supabase.from("push_subscriptions").delete().eq("id", sub.id);
    }
  }

  // --- 4) SMS/WhatsApp al cliente: mancano pochi numeri (stessa logica del
  // push, tabella separata perche' sms_notifiche non richiede permessi/
  // gesture del browser, solo un numero di telefono). "canale" per riga
  // decide se va per SMS o WhatsApp (vedi inviaMessaggioTesto sopra). -------
  if (record.sms_abilitato || record.whatsapp_abilitato) {
    const { data: smsVicino } = await supabase
      .from("sms_notifiche")
      .select("*")
      .eq("business_id", businessId)
      .gt("ticket_number", current)
      .lte("ticket_number", current + SOGLIA_AVVISO_CLIENTE)
      .eq("avviso_vicino_inviato", false);

    for (const sms of smsVicino ?? []) {
      const posizione = sms.ticket_number - current - 1;
      await inviaMessaggioTesto(
        sms,
        `${record.name}: ${posizione <= 0 ? "tocca a te tra pochissimo, preparati." : `mancano solo ${posizione} numeri prima del tuo turno.`}`
      );
      await supabase.from("sms_notifiche").update({ avviso_vicino_inviato: true }).eq("id", sms.id);
    }

    // --- 5) SMS/WhatsApp al cliente: e' il suo turno -------------------------
    const { data: smsTurno } = await supabase
      .from("sms_notifiche")
      .select("*")
      .eq("business_id", businessId)
      .eq("ticket_number", current);

    for (const sms of smsTurno ?? []) {
      await inviaMessaggioTesto(sms, `${record.name}: e' il tuo turno, vai alla cassa.`);
      await supabase.from("sms_notifiche").delete().eq("id", sms.id);
    }

    // --- 5b) SMS/WhatsApp al cliente: chiamata prioritaria (fuori ordine),
    // stesso motivo del punto 3b sopra. ---------------------------------------
    if (record.chiamata_prioritaria != null && record.chiamata_prioritaria !== old_record.chiamata_prioritaria) {
      const { data: smsPrioritari } = await supabase
        .from("sms_notifiche")
        .select("*")
        .eq("business_id", businessId)
        .eq("ticket_number", record.chiamata_prioritaria);

      for (const sms of smsPrioritari ?? []) {
        await inviaMessaggioTesto(sms, `${record.name}: sei stato chiamato con priorita', vai alla cassa.`);
        await supabase.from("sms_notifiche").delete().eq("id", sms.id);
      }
    }
  }

  return new Response("ok", { status: 200 });
});
