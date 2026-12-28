import { useState, useRef, useEffect } from "react";
import { QrCode, ArrowRight, RotateCcw, SkipForward, X, Bell, Clock, CheckCircle2, Building2, Link2, Check, Plus, Search, BarChart3, MapPin, Tag, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Printer, AlertTriangle, Download, Users, Mail, ShieldCheck, Monitor, Type, MessageSquare, CalendarClock, LayoutGrid, Trash2, Star, CreditCard, Palette, Sun } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "./lib/supabaseClient";
import Login from "./components/Login";
import ImpostaNuovaPassword from "./components/ImpostaNuovaPassword";
import {
  prendiNumero as prendiNumeroSupabase,
  avanti as avantiSupabase,
  richiama as richiamaSupabase,
  nonPresente as nonPresenteSupabase,
  statisticheServiti,
  statisticheComplete,
  andamentoPeriodo,
  etichettaPeriodo,
  offsetMinimoPeriodo,
  cercaAttivita,
  mieAttivita,
  unisciAttivita,
  eliminaAttivita,
  ascoltaAggiornamenti,
  numeroBaseOggi,
  staffDiAttivita,
  rimuoviStaff,
  statistichePerOperatore,
  listaUtentiAdmin,
  modificaEmailUtenteAdmin,
  eliminaUtenteAdmin,
  schermoPubblico,
  iscrizioneSms,
  creaPrenotazione,
  statoPrenotazione,
  annullaPrenotazione,
  chiamaPrioritario,
  completaPrioritario,
  annullaPrioritario,
  repartiDiAttivita,
  creaReparto,
  rinominaReparto,
  eliminaReparto,
  prendiNumeroReparto,
  avanzaReparto,
  richiamaReparto,
  nonPresenteReparto,
  ascoltaAggiornamentiReparto,
  lasciaFeedback,
  feedbackPerAttivita,
} from "./lib/queries";
import { esportaCsv, esportaPdf, apriQrPdf, condividiQrPdf } from "./lib/export";
import { sottoscriviPush } from "./lib/push";

// Modalita' totem (?totem=1 su /coda/<slug>): un tablet/telefono che resta
// fisicamente in negozio, usato da clienti diversi uno dopo l'altro. Dopo
// ogni numero assegnato il pulsante resta disabilitato per questi secondi,
// cosi' non si possono prendere piu' numeri di fila in pochi istanti.
const TOTEM_COOLDOWN_SECONDS = 5;

// --- Stampantina opzionale per il totem (ESC/POS via Web Bluetooth) -----
// Le stampantine economiche "senza marca" (es. modelli tipo PT-210) quasi
// mai hanno un firmware proprio: dentro c'e' quasi sempre uno dei pochi
// moduli BLE-seriali generici in circolazione, ognuno con il suo
// servizio/caratteristica di scrittura. Non potendo sapere quale modulo
// monta il pezzo specifico, si prova questa lista in ordine finche' una
// combinazione si collega: GOOJPRT/MTP (stampantine economiche 58mm),
// HM-10 (modulo BLE-seriale cinese molto diffuso, usato anche da cloni di
// stampantine), Nordic UART Service (usato da altri cloni basati su chip
// Nordic). Se nessuna delle tre funziona con un modello specifico, la
// connessione fallisce e il totem continua comunque a funzionare con voce
// e schermo (la stampa e' sempre facoltativa, mai bloccante).
const STAMPANTE_CANDIDATI = [
  { service: "000018f0-0000-1000-8000-00805f9b34fb", char: "00002af1-0000-1000-8000-00805f9b34fb" }, // GOOJPRT/MTP
  { service: "0000ffe0-0000-1000-8000-00805f9b34fb", char: "0000ffe1-0000-1000-8000-00805f9b34fb" }, // HM-10
  { service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", char: "6e400002-b5a3-f393-e0a9-e50e24dcca9e" }, // Nordic UART
];

// Molte stampantine economiche stampano solo caratteri ASCII: i caratteri
// accentati vengono convertiti nell'equivalente senza accento invece di
// uscire come simboli indecifrabili.
function testoStampabile(testo) {
  return (testo || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "");
}

function byteScontrinoTotem(nomeAttivita, nomeReparto, numero) {
  const righe = [];
  righe.push([0x1b, 0x40]); // inizializza la stampante
  righe.push([0x1b, 0x61, 0x01]); // centra il testo
  if (nomeAttivita) {
    righe.push(Array.from(testoStampabile(nomeAttivita)).map((c) => c.charCodeAt(0)));
    righe.push([0x0a]);
  }
  if (nomeReparto) {
    righe.push(Array.from(testoStampabile(nomeReparto)).map((c) => c.charCodeAt(0)));
    righe.push([0x0a]);
  }
  righe.push([0x0a]);
  righe.push([0x1d, 0x21, 0x33]); // font gigante (triplo larghezza/altezza)
  righe.push(Array.from(String(numero)).map((c) => c.charCodeAt(0)));
  righe.push([0x0a]);
  righe.push([0x1d, 0x21, 0x00]); // torna al font normale
  righe.push([0x0a, 0x0a, 0x0a, 0x0a]); // margine per strappare lo scontrino
  return new Uint8Array(righe.flat());
}

// Molte stampantine economiche accettano un solo blocco piccolo per volta
// (MTU basso): si scrive a pacchetti invece che tutto insieme.
async function scriviAStampantina(characteristic, bytes) {
  const BLOCCO = 20;
  for (let i = 0; i < bytes.length; i += BLOCCO) {
    await characteristic.writeValue(bytes.slice(i, i + BLOCCO));
  }
}

function Flap({ char }) {
  const [display, setDisplay] = useState(char);
  const [flipped, setFlipped] = useState(false);
  const prev = useRef(char);

  useEffect(() => {
    if (prev.current === char) return;
    prev.current = char;
    setFlipped(true);
    const t = setTimeout(() => {
      setDisplay(char);
      setFlipped(false);
    }, 260);
    return () => clearTimeout(t);
  }, [char]);

  return (
    <div className="flap-shell">
      <div className={"flap-card" + (flipped ? " is-flipping" : "")}>
        <span className="flap-face">{display}</span>
      </div>
      <div className="flap-hinge" />
    </div>
  );
}

function FlapNumber({ value, size = "lg" }) {
  const digits = String(value ?? 0).padStart(2, "0").split("");
  return (
    <div className={"flap-row " + size}>
      {digits.map((d, i) => (
        <Flap key={i} char={d} />
      ))}
    </div>
  );
}

// Passo "pulito" (1/2/5/10/15/20/25/50/100...) per le etichette dell'asse
// delle ordinate, scelto in base al massimo reale dei dati: cosi' le
// etichette sono sempre numeri tondi (0, 5, 10, 15...) invece di valori
// qualsiasi. Un passo extra sopra il dato piu' alto fa da margine, cosi'
// la barra piu' alta non tocca il bordo del grafico.
const PASSI_ASSE_CANDIDATI = [1, 2, 5, 10, 15, 20, 25, 50, 100, 200, 500, 1000];
const calcolaAsseY = (massimo) => {
  if (massimo === 0) return { maxTick: 5, tacche: [5, 0] };
  const passo = PASSI_ASSE_CANDIDATI.find((p) => massimo / p <= 3) || 1000;
  const maxTick = (Math.floor(massimo / passo) + 1) * passo;
  const tacche = [];
  for (let val = maxTick; val >= 0; val -= passo) tacche.push(val);
  return { maxTick, tacche };
};

function MiniBarChart({ labels, series, chiusi }) {
  const massimoReale = Math.max(...series.flatMap((s) => s.data), 0);
  const { maxTick, tacche } = calcolaAsseY(massimoReale);

  // Tooltip al tocco/click sulla colonna (non sulla singola barra sottile,
  // troppo piccola da centrare col dito): un indice attivo alla volta,
  // chiuso toccando di nuovo la stessa colonna o fuori dal grafico.
  const [tooltipIndex, setTooltipIndex] = useState(null);
  const chartRef = useRef(null);

  // Cambio periodo (altre labels): chiude il tooltip aggiornando lo stato
  // durante il render invece che in un effetto, cosi' non resta un indice
  // ormai riferito al giorno sbagliato. Pattern consigliato da React per
  // "adjusting state when a prop changes".
  const [prevLabels, setPrevLabels] = useState(labels);
  if (labels !== prevLabels) {
    setPrevLabels(labels);
    setTooltipIndex(null);
  }

  useEffect(() => {
    if (tooltipIndex === null) return;
    const chiudiSeFuori = (e) => {
      if (chartRef.current && !chartRef.current.contains(e.target)) setTooltipIndex(null);
    };
    document.addEventListener("click", chiudiSeFuori);
    return () => document.removeEventListener("click", chiudiSeFuori);
  }, [tooltipIndex]);

  return (
    <div ref={chartRef}>
      <div className="bar-chart">
        <div className="bar-chart-y-axis">
          {tacche.map((val) => (
            <span key={val}>{val}</span>
          ))}
        </div>
        <div className="bar-chart-plot">
          <div className="bar-chart-gridlines">
            {tacche.map((val) => (
              <div className="bar-chart-gridline" key={val} />
            ))}
          </div>
          <div className="bar-chart-bars">
            {labels.map((label, i) => (
              <button
                type="button"
                className="bar-col"
                key={i}
                style={chiusi?.[i] ? { opacity: 0.35 } : undefined}
                onClick={() => setTooltipIndex((idx) => (idx === i ? null : i))}
                aria-label={`${label}: ${chiusi?.[i] ? "chiuso" : series.map((s) => `${s.name} ${s.data[i]}`).join(", ")}`}
              >
                {tooltipIndex === i && (
                  <div className="bar-tooltip">
                    <div className="bar-tooltip-label">{label}</div>
                    {chiusi?.[i] ? (
                      <div className="bar-tooltip-row">Chiuso</div>
                    ) : (
                      series.map((s) => (
                        <div className="bar-tooltip-row" key={s.name}>
                          <span className="bar-tooltip-dot" style={{ background: s.color }} />
                          {s.name}: {s.data[i]}
                        </div>
                      ))
                    )}
                  </div>
                )}
                <div className="bar-group">
                  {series.map((s) => (
                    <div
                      key={s.name}
                      className="bar"
                      style={{
                        height: s.data[i] > 0 ? `${Math.max((s.data[i] / maxTick) * 100, 4)}%` : "0%",
                        background: s.color,
                      }}
                    />
                  ))}
                </div>
                <span className="bar-lbl">{label}{chiusi?.[i] ? " ✕" : ""}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="bar-chart-legend">
        {series.map((s) => (
          <span className="legend-item" key={s.name}>
            <span className="legend-dot" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

// Confronto con lo stesso periodo precedente (es. oggi vs ieri, questo mese
// vs il mese scorso). "invertito" = true per le metriche dove salire e'
// un peggioramento (non presentati, attesa media), cosi' il colore riflette
// se il numero e' andato meglio o peggio, non solo se e' salito o sceso.
function Trend({ attuale, precedente, invertito = false }) {
  if (attuale === 0 && precedente === 0) return null;
  const diff = attuale - precedente;
  if (diff === 0) {
    return <div style={{ fontSize: 10, color: "var(--c-muted)", marginTop: 3 }}>= periodo prec.</div>;
  }
  const migliorato = invertito ? diff < 0 : diff > 0;
  const percentuale = precedente > 0 ? Math.round((Math.abs(diff) / precedente) * 100) : null;
  return (
    <div style={{ fontSize: 10, color: migliorato ? "#5FA97A" : "#B7472A", marginTop: 3 }}>
      {diff > 0 ? "▲" : "▼"} {percentuale !== null ? `${percentuale}%` : Math.abs(diff)} vs prec.
    </div>
  );
}

const ORE_GIORNO = ["9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"];

const slugify = (s) =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

// Percentuale di non presentati sul totale di clienti gestiti (serviti +
// non presentati) — chi e' ancora in coda non conta, non ha ancora avuto
// la sua occasione di presentarsi o no.
const percentualeNonPresenti = (serviti, nonPresentati) => {
  const totale = serviti + nonPresentati;
  return totale > 0 ? Math.round((nonPresentati / totale) * 100) : 0;
};

const formatOra = (h) => `${String(h).padStart(2, "0")}:00`;
const formatOrarioSlot = (data) =>
  `${String(data.getHours()).padStart(2, "0")}:${String(data.getMinutes()).padStart(2, "0")}`;

// Fasce orarie prenotabili oggi, dall'orario attuale (con un margine di
// almeno uno slot pieno, non ha senso proporre una fascia che sta gia'
// per iniziare) fino alla chiusura, ogni "slot_prenotazione_minuti".
const generaSlotDisponibili = (business, adesso) => {
  const minuti = business.slot_prenotazione_minuti || 30;
  const margineMs = minuti * 60000;
  const inizioGiorno = new Date(adesso);
  inizioGiorno.setHours(0, 0, 0, 0);
  const fine = new Date(inizioGiorno.getTime() + (business.ora_chiusura ?? 20) * 3600000);

  const primo = new Date(Math.ceil((adesso.getTime() + margineMs) / margineMs) * margineMs);

  const slots = [];
  for (let t = primo; t < fine; t = new Date(t.getTime() + margineMs)) {
    slots.push(t);
  }
  return slots;
};

// Chiave localStorage per il numero preso da un cliente su una data
// attivita' su QUESTO dispositivo -- permette di ritrovarlo dopo un
// reload o una scheda del browser scaricata in background, invece di
// perderlo (e doverne prendere un altro, perdendo il proprio posto).
const chiaveTicket = (businessId) => `prossimo_ticket_${businessId}`;

// Il numero salvato va ripristinato solo se e' ancora "in vita" per la
// coda attuale -- in attesa, o esattamente il proprio turno (>= current,
// stessa soglia di giaServito altrove). Se invece current l'ha gia'
// superato, appartiene a una visita precedente gia' conclusa: chi torna
// piu' tardi nella stessa giornata (o un altro giorno) deve poterne
// prendere uno nuovo subito, non restare bloccato a vedere il "grazie"
// di un turno passato -- si scarta e si lascia via libera a un numero
// nuovo, come se non ci fosse nulla di salvato.
const ticketSalvatoValido = (businessId, currentAttuale) => {
  const salvato = localStorage.getItem(chiaveTicket(businessId));
  if (!salvato) return null;
  const numero = parseInt(salvato, 10);
  if (numero >= currentAttuale) return numero;
  localStorage.removeItem(chiaveTicket(businessId));
  return null;
};

// Stessa logica di persistenza di chiaveTicket, ma per una prenotazione
// ancora "in attesa" (senza ancora un numero vero): senza questo, un
// reload o una scheda scaricata in background farebbe perdere il
// collegamento con la prenotazione gia' fatta.
const chiavePrenotazione = (businessId) => `prossimo_prenotazione_${businessId}`;

// Un'attivita' con reparti (code multiple) ricorda quale reparto il
// cliente aveva scelto su questo dispositivo, e il numero preso in quel
// reparto -- stessa idea di chiaveTicket/ticketSalvatoValido, ma
// scoperta per reparto invece che per l'intera attivita'.
const chiaveRepartoAttivo = (businessId) => `prossimo_reparto_${businessId}`;
const chiaveTicketReparto = (repartoId) => `prossimo_ticket_reparto_${repartoId}`;
const ticketSalvatoValidoReparto = (repartoId, currentAttuale) => {
  const salvato = localStorage.getItem(chiaveTicketReparto(repartoId));
  if (!salvato) return null;
  const numero = parseInt(salvato, 10);
  if (numero >= currentAttuale) return numero;
  localStorage.removeItem(chiaveTicketReparto(repartoId));
  return null;
};

// "Ding-dong" sintetizzato via Web Audio API quando arriva il turno del
// cliente: niente file audio da scaricare. Riusa l'AudioContext passato
// (creato/sbloccato altrove da un vero tocco dell'utente, es. il tasto
// "Avvisami quando manca poco") perche' molti browser mobili non fanno
// partire l'audio da un contesto creato senza un gesto dell'utente.
const suonaNotaWebAudio = (audioCtx, freq, inizio, durata, volume) => {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, audioCtx.currentTime + inizio);
  gain.gain.linearRampToValueAtTime(volume, audioCtx.currentTime + inizio + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + inizio + durata);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(audioCtx.currentTime + inizio);
  osc.stop(audioCtx.currentTime + inizio + durata);
};

const suonaCampanello = (ctx) => {
  try {
    const AudioCtx = ctx ? null : (window.AudioContext || window.webkitAudioContext);
    const audioCtx = ctx || (AudioCtx && new AudioCtx());
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    suonaNotaWebAudio(audioCtx, 880, 0, 0.4, 0.3); // "ding"
    suonaNotaWebAudio(audioCtx, 660, 0.35, 0.5, 0.3); // "dong"
  } catch {
    // Web Audio non disponibile o bloccato dal browser: niente suono,
    // vibrazione e notifica funzionano comunque indipendentemente.
  }
};

// Notifica del browser (leggera: funziona solo finche' la scheda e'
// aperta, anche in background -- diversa dal push vero via service
// worker in src/lib/push.js). "new Notification(...)" diretto e'
// vietato dal browser quando c'e' un service worker attivo (questa app
// ne registra sempre uno per il push, vedi main.jsx): su Chrome
// Android lancia "Failed to construct 'Notification': Illegal
// constructor", che senza un error boundary manda l'intera app in
// schermata bianca. Va usato invece registration.showNotification(),
// la via corretta quando un service worker e' presente -- con un
// fallback al costruttore diretto solo per i (rari) browser senza
// supporto ai service worker.
const notificaBrowser = (titolo, opzioni) => {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready
      .then((registration) => registration.showNotification(titolo, opzioni))
      .catch(() => {
        // Best effort, come suono/vibrazione: se fallisce non blocca nient'altro.
      });
    return;
  }
  try {
    new Notification(titolo, opzioni);
  } catch {
    // Idem: nessun blocco per il resto dell'app.
  }
};

// Rintocco per lo schermo pubblico in negozio: deve farsi notare in una
// stanza intera, non solo da chi tiene il telefono in mano -- volume piu'
// alto e tre note (invece di due) invece del "ding-dong" personale sopra,
// per distinguersi bene dal rumore ambiente.
const suonaRintoccoSchermo = (ctx) => {
  try {
    const AudioCtx = ctx ? null : (window.AudioContext || window.webkitAudioContext);
    const audioCtx = ctx || (AudioCtx && new AudioCtx());
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    suonaNotaWebAudio(audioCtx, 784, 0, 0.35, 0.55);
    suonaNotaWebAudio(audioCtx, 988, 0.28, 0.35, 0.55);
    suonaNotaWebAudio(audioCtx, 1175, 0.56, 0.55, 0.55);
  } catch {
    // Web Audio non disponibile o bloccato dal browser: niente suono, il
    // resto della schermata (numeri, QR) funziona comunque.
  }
};

const formatData = (iso) =>
  new Date(iso).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" });

// Giorni della settimana in ordine "italiano" (lunedi' prima), ciascuno
// abbinato al numero restituito da Date.getDay() (0 = domenica).
const GIORNI_SETTIMANA = [
  { label: "Lun", labelEsteso: "lunedi'", jsDay: 1 },
  { label: "Mar", labelEsteso: "martedi'", jsDay: 2 },
  { label: "Mer", labelEsteso: "mercoledi'", jsDay: 3 },
  { label: "Gio", labelEsteso: "giovedi'", jsDay: 4 },
  { label: "Ven", labelEsteso: "venerdi'", jsDay: 5 },
  { label: "Sab", labelEsteso: "sabato", jsDay: 6 },
  { label: "Dom", labelEsteso: "domenica", jsDay: 0 },
];
const TUTTI_I_GIORNI = GIORNI_SETTIMANA.map((g) => g.jsDay);

const formatGiorniApertura = (giorni) => {
  const set = giorni ?? TUTTI_I_GIORNI;
  if (set.length >= 7) return "Tutti i giorni";
  if (set.length === 0) return "Nessun giorno impostato";
  return GIORNI_SETTIMANA.filter((g) => set.includes(g.jsDay)).map((g) => g.label).join(", ");
};

// Se l'attivita' e' aperta ora (in base a ora_apertura/ora_chiusura e ai
// giorni configurati) e, se e' chiusa, quando riapre: puo' essere piu'
// tardi oggi stesso, domani, o un giorno successivo se l'attivita' resta
// chiusa per piu' di un giorno di fila (es. weekend). Confronto solo
// sull'ora (nessun supporto per orari che attraversano la mezzanotte).
const statoApertura = (business, adesso) => {
  const apertura = business?.ora_apertura ?? 9;
  const chiusura = business?.ora_chiusura ?? 20;
  const giorniApertura = business?.giorni_apertura ?? TUTTI_I_GIORNI;
  const oggiGiorno = adesso.getDay();
  const oraAttuale = adesso.getHours();
  const apertaOggi = giorniApertura.includes(oggiGiorno);

  if (apertaOggi && oraAttuale >= apertura && oraAttuale < chiusura) {
    return { aperta: true, apertura, chiusura, prossimaAperturaLabel: "" };
  }

  if (apertaOggi && oraAttuale < apertura) {
    return { aperta: false, apertura, chiusura, prossimaAperturaLabel: `Riapriamo oggi alle ${formatOra(apertura)}` };
  }

  for (let i = 1; i <= 7; i++) {
    const giornoProva = (oggiGiorno + i) % 7;
    if (giorniApertura.includes(giornoProva)) {
      const giorno = GIORNI_SETTIMANA.find((g) => g.jsDay === giornoProva);
      const quando = i === 1 ? "domani" : giorno.labelEsteso;
      return { aperta: false, apertura, chiusura, prossimaAperturaLabel: `Riapriamo ${quando} alle ${formatOra(apertura)}` };
    }
  }

  return { aperta: false, apertura, chiusura, prossimaAperturaLabel: "Nessun giorno di apertura impostato" };
};

export default function App() {
  const [view, setView] = useState(() => {
    const pathParts = window.location.pathname.split("/").filter(Boolean);
    if (pathParts[0] === "schermo" && pathParts[1]) return "schermo";
    return "operatore";
  });
  // Vero solo se questa pagina e' stata aperta scansionando il QR code
  // (/coda/<slug>): a un cliente cosi' non va MAI proposto di installare
  // l'app, nemmeno su Android -- deve restare un flusso senza installazione.
  const [arrivatoDaScansione] = useState(() => {
    const pathParts = window.location.pathname.split("/").filter(Boolean);
    return pathParts[0] === "coda";
  });
const [currentUser, setCurrentUser] = useState(null);
  const isLoggedIn = currentUser !== null;
  // app_metadata (a differenza di user_metadata) non e' modificabile
  // dall'utente stesso: puo' essere impostato solo via SQL/dashboard con
  // permessi elevati, quindi e' l'unico posto sicuro da cui leggere il ruolo.
  const isAdmin = currentUser?.app_metadata?.role === "admin";
  const [recuperoPassword, setRecuperoPassword] = useState(false);

  // Banner "Installa l'app": Chrome/Edge su Android emettono l'evento
  // "beforeinstallprompt" quando il sito e' installabile, ma di default
  // lo mostrano solo in un menu poco visibile -- lo intercettiamo per
  // proporre noi un pulsante esplicito. Su iOS Safari questo evento non
  // esiste affatto: li' l'unico modo resta "Condividi -> Aggiungi a Home".
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installNascosto, setInstallNascosto] = useState(
    () => localStorage.getItem("prossimo_install_nascosto") === "1"
  );

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const installaApp = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const nascondiInstallBanner = () => {
    setInstallNascosto(true);
    localStorage.setItem("prossimo_install_nascosto", "1");
  };

  // Ripristina la sessione gia' attiva (es. dopo un refresh della pagina):
  // Supabase mantiene il token in localStorage, ma senza questo lo stato
  // dell'app perdeva comunque il login ad ogni ricaricamento.
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setCurrentUser(session.user);
        if (session.user.app_metadata?.role === "admin") setView("admin");
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecuperoPassword(true);
      }
      if (event === "SIGNED_OUT") {
        setCurrentUser(null);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);
const handleCondividiInvito = async (business) => {
    const url = `${window.location.origin}/unisciti/${business.invite_code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: business.name, text: `Unisciti come operatore per ${business.name}`, url });
      } catch {
        // utente ha annullato la condivisione, nessun errore da mostrare
      }
    } else {
      navigator.clipboard.writeText(url);
      alert("Link invito copiato negli appunti!");
    }
  };
const handleElimina = async (business) => {
    const conferma = window.confirm(`Sei sicuro di voler eliminare "${business.name}"? Questa azione non può essere annullata.`);
    if (!conferma) return;
    try {
      await eliminaAttivita(business.id);
      setMieAttivitaList((prev) => prev.filter((b) => b.id !== business.id));
      setBusinesses((prev) => prev.filter((b) => b.id !== business.id));
      if (activeBusiness?.id === business.id) setActiveBusiness(null);
    } catch (err) {
      alert("Errore nell'eliminazione: " + err.message);
    }
  };
const handleModificaEmailUtente = async (utente) => {
    const nuovaEmail = window.prompt(`Nuova email per ${utente.email}:`, utente.email);
    if (!nuovaEmail || nuovaEmail.trim() === "" || nuovaEmail.trim() === utente.email) return;
    try {
      await modificaEmailUtenteAdmin(utente.id, nuovaEmail.trim());
      setUtenti((prev) => prev.map((u) => (u.id === utente.id ? { ...u, email: nuovaEmail.trim() } : u)));
    } catch (err) {
      alert("Errore nella modifica: " + err.message);
    }
  };
const handleEliminaUtente = async (utente) => {
    const conferma = window.confirm(`Sei sicuro di voler eliminare l'utente "${utente.email}"? Questa azione non può essere annullata.`);
    if (!conferma) return;
    try {
      await eliminaUtenteAdmin(utente.id);
      setUtenti((prev) => prev.filter((u) => u.id !== utente.id));
    } catch (err) {
      alert("Errore nell'eliminazione: " + err.message);
    }
  };
const handleLogout = async () => {
    await supabase.auth.signOut();
    setCurrentUser(null);
    setView("operatore");
    setActiveBusiness(null);
    localStorage.removeItem("prossimo_active_business_id");
  };

  // Se nel browser era rimasta selezionata (via localStorage) l'attivita'
  // di un altro utente, il login non deve ereditarla: si riparte da
  // "Le mie attivita'" pulite per l'account appena entrato.
  const handleLoginSuccess = (user) => {
    setCurrentUser(user);
    if (activeBusiness && activeBusiness.owner_id !== user.id) {
      setActiveBusiness(null);
      localStorage.removeItem("prossimo_active_business_id");
    }
    // Un admin non gestisce di norma attivita' proprie: portarlo dritto
    // sulla lista di tutte le attivita', non sulla schermata "Le tue
    // attivita'" pensata per gli operatori.
    if (user?.app_metadata?.role === "admin") setView("admin");
  };

  // Attivita' attualmente "attiva" per le viste Cliente/Operatore.
  // Viene impostata registrando una nuova attivita' o scegliendo
  // "Gestisci" da un'attivita' esistente nel pannello Admin.
  const [activeBusiness, setActiveBusiness] = useState(null);
  // Code multiple (reparti/servizi distinti) all'interno della stessa
  // attivita', es. "Cassa" e "Ritiro ordini": repartiBusiness e' la lista
  // (vuota per un'attivita' che non li usa -- comportamento invariato),
  // activeReparto e' quello scelto/in gestione al momento (cliente o
  // operatore, mai entrambi nella stessa sessione del browser).
  const [repartiBusiness, setRepartiBusiness] = useState([]);
  const [activeReparto, setActiveReparto] = useState(null);
  useEffect(() => {
    const businessId = activeBusiness?.id;
    (businessId ? repartiDiAttivita(businessId) : Promise.resolve([]))
      .then(setRepartiBusiness)
      .catch(console.error);
  }, [activeBusiness?.id]);
  // Aggiornato ogni minuto: fa ricalcolare se l'attivita' e' aperta o
  // chiusa anche se il cliente resta con la pagina ferma sullo schermo.
  const [oraCorrente, setOraCorrente] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setOraCorrente(new Date()), 60000);
    return () => clearInterval(t);
  }, []);
  const statoOrari = activeBusiness ? statoApertura(activeBusiness, oraCorrente) : null;
  // Gating per piano (vedi docs/piani-abbonamento.md): reparti,
  // chiamata prioritaria, prenotazioni, staff multipli e feedback
  // richiedono Pro o superiore; SMS/WhatsApp richiedono Business. I
  // dati restano sempre salvati (mai cancellati per downgrade), qui si
  // blocca solo l'uso -- vedi anche i controlli lato DB (trigger
  // blocca_seconda_attivita_gratis) per la parte che non puo' dipendere
  // solo dal client.
  const pianoConsentePro = (activeBusiness?.piano || "gratis") !== "gratis";
  const pianoConsenteBusiness = (activeBusiness?.piano || "gratis") === "business";
  // Profondita' statistiche per piano: Gratis 12 mesi, Pro 24, Business
  // illimitato (null). L'export (Excel/PDF) richiede Pro/Business, oppure
  // l'add-on separato su Gratis (export_abilitato).
  const profonditaStatisticheMesi =
    activeBusiness?.piano === "business" ? null : activeBusiness?.piano === "pro" ? 24 : 12;
  const puoEsportareStatistiche = pianoConsentePro || !!activeBusiness?.export_abilitato;
  const [mieAttivitaList, setMieAttivitaList] = useState([]);
  const attivitaPossedute = mieAttivitaList.filter((b) => b.ruolo === "proprietario");
  // Piano Gratis: una sola attivita' posseduta. Per crearne altre serve
  // che almeno una di quelle gia' possedute sia su un piano a pagamento
  // (vedi trigger blocca_seconda_attivita_gratis lato DB -- questo e'
  // solo per nascondere il pulsante, il vincolo vero e' server-side).
  const puoCrearNuovaAttivita =
    attivitaPossedute.length === 0 || attivitaPossedute.some((b) => (b.piano || "gratis") !== "gratis");
  const [codiceInvito, setCodiceInvito] = useState(() => { const parts = window.location.pathname.split("/").filter(Boolean); return parts[0] === "unisciti" && parts[1] ? parts[1] : ""; });
  const [erroreInvito, setErroreInvito] = useState("");
  const [invitoInCorso, setInvitoInCorso] = useState(false);
  const [attivitaDaInvitare, setAttivitaDaInvitare] = useState(null);
  const [staffList, setStaffList] = useState([]);

  const apriPannelloStaff = (b) => {
    const apri = attivitaDaInvitare !== b.id;
    setAttivitaDaInvitare(apri ? b.id : null);
    if (apri) staffDiAttivita(b.id).then(setStaffList).catch(console.error);
  };

  const handleRimuoviStaff = async (businessId, userId) => {
    const conferma = window.confirm("Rimuovere questo operatore dallo staff dell'attivita'?");
    if (!conferma) return;
    try {
      await rimuoviStaff(businessId, userId);
      setStaffList((prev) => prev.filter((s) => s.user_id !== userId));
    } catch (e) {
      alert("Errore nella rimozione: " + e.message);
    }
  };

  const ricaricaMieAttivita = () => {
    if (currentUser) mieAttivita(currentUser.id).then(setMieAttivitaList).catch(console.error);
  };

  useEffect(() => {
    if (view === "operatore" && isLoggedIn && !activeBusiness) {
      ricaricaMieAttivita();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, isLoggedIn, activeBusiness, currentUser]);

  const handleUnisciAttivita = async (e) => {
    e.preventDefault();
    if (!codiceInvito.trim()) return;
    setErroreInvito("");
    setInvitoInCorso(true);
    try {
      await unisciAttivita(codiceInvito);
      setCodiceInvito("");
      ricaricaMieAttivita();
    } catch (e2) {
      setErroreInvito(e2.message);
    } finally {
      setInvitoInCorso(false);
    }
  };

  // Testo grande per il cliente: molte code fisiche (farmacie, uffici) hanno
  // un pubblico che fatica a leggere testo piccolo. Preferenza per-dispositivo,
  // persistita cosi' resta impostata anche dopo un reload.
  const [testoGrande, setTestoGrande] = useState(
    () => localStorage.getItem("prossimo_testo_grande") === "1"
  );
  const attivaTestoGrande = () => {
    setTestoGrande((v) => {
      const nuovo = !v;
      localStorage.setItem("prossimo_testo_grande", nuovo ? "1" : "0");
      return nuovo;
    });
  };

  // Schema colori: scelta per-dispositivo (come il testo grande), non per
  // attivita' — ognuno vede l'app nel tema che preferisce sul proprio schermo.
  const [temaTeal, setTemaTeal] = useState(
    () => localStorage.getItem("prossimo_tema") === "teal"
  );
  const cambiaTema = () => {
    setTemaTeal((v) => {
      const nuovo = !v;
      localStorage.setItem("prossimo_tema", nuovo ? "teal" : "scuro");
      return nuovo;
    });
  };

  // Modalita' chiara/scura, indipendente dallo schema colori sopra (come su
  // un telefono): scelta anche questa per-dispositivo.
  const [modoChiaro, setModoChiaro] = useState(
    () => localStorage.getItem("prossimo_modo") === "chiaro"
  );
  const cambiaModo = () => {
    setModoChiaro((v) => {
      const nuovo = !v;
      localStorage.setItem("prossimo_modo", nuovo ? "chiaro" : "scuro");
      return nuovo;
    });
  };

  // Modalita' totem: letta una sola volta dall'URL all'avvio, il dispositivo
  // e' condiviso tra clienti diversi quindi non deve mai ricordare "il mio
  // numero" tra una persona e l'altra (vedi guardie sotto e nell'effetto
  // di avvio piu' in basso).
  const [totemMode] = useState(
    () => new URLSearchParams(window.location.search).get("totem") === "1"
  );
  const [totemCooldown, setTotemCooldown] = useState(0);

  // Stampantina del totem: facoltativa, non collegata finche' lo staff non
  // tocca "Collega stampantina". La connessione GATT vive in un ref (non e'
  // serializzabile in uno state) e non viene mai ripristinata da sola: va
  // ricollegata ad ogni apertura del totem, come una stampante USB qualsiasi.
  const printerCharRef = useRef(null);
  const [printerStatus, setPrinterStatus] = useState(
    () => (totemMode && !("bluetooth" in navigator) ? "non-supportato" : "disconnessa")
  );
  const collegaStampantina = async () => {
    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: STAMPANTE_CANDIDATI.map((c) => c.service),
      });
      const server = await device.gatt.connect();

      // Si prova ogni modulo noto in ordine: il primo che espone sia il
      // servizio che la caratteristica di scrittura e' quello giusto per
      // questo dispositivo. Un fallimento per candidato e' normale (il
      // dispositivo semplicemente non ha quel servizio) e si passa al
      // successivo senza interrompere il tentativo.
      let characteristic = null;
      for (const candidato of STAMPANTE_CANDIDATI) {
        try {
          const service = await server.getPrimaryService(candidato.service);
          characteristic = await service.getCharacteristic(candidato.char);
          break;
        } catch {
          // Modulo diverso da questo candidato: si prova il prossimo.
        }
      }
      if (!characteristic) {
        throw new Error("nessuno dei moduli stampante noti e' stato trovato su questo dispositivo");
      }

      printerCharRef.current = characteristic;
      setPrinterStatus("connessa");
      device.addEventListener("gattserverdisconnected", () => {
        printerCharRef.current = null;
        setPrinterStatus("disconnessa");
      });
    } catch (e) {
      printerCharRef.current = null;
      setErrore("Stampantina non collegata: " + e.message);
    }
  };

  const [myTicket, setMyTicket] = useState(null);
  // Salva il numero preso su questo dispositivo appena viene impostato,
  // cosi' un reload lo ritrova (vedi chiaveTicket sopra) invece di doverne
  // prendere un altro. La rimozione e' esplicita in annulla(), non qui:
  // un myTicket che torna a null non deve per forza cancellare il numero
  // salvato (es. cambio di attivita' lato operatore, dove myTicket non
  // c'entra nulla con il cliente). In modalita' totem non si salva mai: il
  // dispositivo non e' di un cliente in particolare.
  useEffect(() => {
    if (totemMode || myTicket === null) return;
    if (activeReparto?.id) {
      localStorage.setItem(chiaveTicketReparto(activeReparto.id), String(myTicket));
    } else if (activeBusiness?.id) {
      localStorage.setItem(chiaveTicket(activeBusiness.id), String(myTicket));
    }
  }, [totemMode, myTicket, activeBusiness?.id, activeReparto?.id]);
  const [pulse, setPulse] = useState(false);
  const [servedToday, setServedToday] = useState(0);
  const [skippedToday, setSkippedToday] = useState(0);
  const [baselineOggi, setBaselineOggi] = useState(0);
  const [statsPeriodPage, setStatsPeriodPage] = useState("giorno");
  const [statsOffset, setStatsOffset] = useState(0);
  const [statsData, setStatsData] = useState({ serviti: 0, nonPresentati: 0, attesaMedia: 0 });
  const [statsDataPrecedente, setStatsDataPrecedente] = useState({ serviti: 0, nonPresentati: 0, attesaMedia: 0 });
  const [statsPerOperatore, setStatsPerOperatore] = useState([]);
  const [statsFeedback, setStatsFeedback] = useState({ media: null, conteggio: 0, commenti: [] });
  const [avgWaitToday, setAvgWaitToday] = useState(0);
  const andamentoVuoto = { labels: ORE_GIORNO, serviti: ORE_GIORNO.map(() => 0), nonPresentati: ORE_GIORNO.map(() => 0), attesaMedia: ORE_GIORNO.map(() => 0) };
  const [andamentoStats, setAndamentoStats] = useState(andamentoVuoto);

  // Nella vista Settimana, marca nel grafico i giorni in cui l'attivita'
  // e' chiusa (bucketPerPeriodo ordina le colonne Lun..Dom).
  const JS_WEEKDAY_PER_INDICE_SETTIMANA = [1, 2, 3, 4, 5, 6, 0];
  const giorniChiusiSettimana = statsPeriodPage === "settimana" && activeBusiness
    ? JS_WEEKDAY_PER_INDICE_SETTIMANA.map((jsDay) => !(activeBusiness.giorni_apertura ?? TUTTI_I_GIORNI).includes(jsDay))
    : undefined;

  const cambiaPeriodoStatistiche = (periodo) => {
    setStatsPeriodPage(periodo);
    setStatsOffset(0);
  };
  const statsOffsetMinimo = offsetMinimoPeriodo(statsPeriodPage, profonditaStatisticheMesi);

  useEffect(() => {
    if (view !== "statistiche" || !activeBusiness?.id) return;
    statisticheComplete(activeBusiness.id, statsPeriodPage, statsOffset).then(setStatsData).catch(console.error);
    // Stesso periodo, uno indietro: serve per il confronto "vs periodo precedente".
    statisticheComplete(activeBusiness.id, statsPeriodPage, statsOffset - 1).then(setStatsDataPrecedente).catch(console.error);
    andamentoPeriodo(
      activeBusiness.id,
      statsPeriodPage,
      statsOffset,
      activeBusiness.ora_apertura,
      activeBusiness.ora_chiusura
    ).then(setAndamentoStats).catch(console.error);
    statistichePerOperatore(activeBusiness.id, statsPeriodPage, statsOffset).then(setStatsPerOperatore).catch(console.error);
    feedbackPerAttivita(activeBusiness.id, statsPeriodPage, statsOffset).then(setStatsFeedback).catch(console.error);
  }, [view, activeBusiness?.id, activeBusiness?.ora_apertura, activeBusiness?.ora_chiusura, statsPeriodPage, statsOffset]);

  const [registered, setRegistered] = useState(false);
  // Attivita' in fase di modifica (form "Crea Attivita'" riusato per
  // editare): null quando si sta creando una nuova attivita'.
  const [attivitaInModifica, setAttivitaInModifica] = useState(null);
  // Gating per piano nel form (nuova registrazione = sempre gratis, non
  // esiste ancora un'attivita' con un piano proprio).
  const formPianoAttuale = attivitaInModifica ? (attivitaInModifica.piano || "gratis") : "gratis";
  const formPianoConsentePro = formPianoAttuale !== "gratis";
  const formPianoConsenteBusiness = formPianoAttuale === "business";
  // Vista da cui si e' aperta la modifica (Le mie attivita'/Admin/Utenti):
  // ci si torna al salvataggio o all'annullamento, invece di atterrare
  // sempre su "operatore" anche quando si arrivava da un'altra schermata.
  const [vistaProvenienzaModifica, setVistaProvenienzaModifica] = useState("operatore");
  const [businesses, setBusinesses] = useState([]);
  const [adminSearch, setAdminSearch] = useState("");
  const [utenti, setUtenti] = useState([]);
  const [utentiSearch, setUtentiSearch] = useState("");
  const [attivitaPerProprietario, setAttivitaPerProprietario] = useState({});
  const [formName, setFormName] = useState("");
  const [formAddress, setFormAddress] = useState("");
  const [formType, setFormType] = useState("Pizzeria");
  const [formOraApertura, setFormOraApertura] = useState(9);
  const [formOraChiusura, setFormOraChiusura] = useState(20);
  const [formGiorniApertura, setFormGiorniApertura] = useState(TUTTI_I_GIORNI);
  // Soglie opzionali per l'avviso di coda lunga: stringa vuota = disattivata.
  const [formSogliaCoda, setFormSogliaCoda] = useState("");
  const [formSogliaAttesa, setFormSogliaAttesa] = useState("");
  const [formSchermoAbilitato, setFormSchermoAbilitato] = useState(true);
  // Di default disattivato (a differenza dello schermo): richiede un
  // provider SMS a pagamento gia' configurato dal titolare, non va
  // acceso finche' lui non lo fa esplicitamente.
  const [formSmsAbilitato, setFormSmsAbilitato] = useState(false);
  // Stesso motivo/default di formSmsAbilitato: richiede un WhatsApp
  // Sender configurato su Twilio (in test, il Sandbox).
  const [formWhatsappAbilitato, setFormWhatsappAbilitato] = useState(false);
  // Anche questo di default disattivato: cambia il funzionamento della
  // coda per i clienti (numeri assegnati in automatico ad un orario),
  // va attivato esplicitamente invece di apparire di sorpresa.
  const [formPrenotazioniAbilitato, setFormPrenotazioniAbilitato] = useState(false);
  const [formSlotPrenotazioneMinuti, setFormSlotPrenotazioneMinuti] = useState(30);
  // Anche questo di default disattivato, stesso motivo di SMS/prenotazioni:
  // e' una richiesta in piu' al cliente appena servito, va scelta apposta.
  const [formFeedbackAbilitato, setFormFeedbackAbilitato] = useState(false);
  const [formGoogleReviewUrl, setFormGoogleReviewUrl] = useState("");
  const [errore, setErrore] = useState("");

  const toggleGiornoApertura = (jsDay) => {
    setFormGiorniApertura((giorni) =>
      giorni.includes(jsDay) ? giorni.filter((g) => g !== jsDay) : [...giorni, jsDay]
    );
  };

  // Finche' non ci sono ancora dati storici sufficienti (attivita' nuova,
  // nessuno ancora servito oggi), usa una stima prudente invece di "0 min".
  const avgWaitStimata = avgWaitToday > 0 ? avgWaitToday : 3;
  // Con un reparto attivo, current/last_issued vivono sulla riga del
  // reparto invece che su quella dell'attivita': tutto cio' che segue
  // (posizione, turno, numeri mostrati...) resta invariato perche' legge
  // solo queste due costanti, non activeBusiness direttamente.
  const current = activeReparto ? (activeReparto.current ?? 0) : (activeBusiness?.current ?? 0);
  const lastIssued = activeReparto ? (activeReparto.last_issued ?? 0) : (activeBusiness?.last_issued ?? 0);
  const inCoda = Math.max(lastIssued - current, 0);
  const position = myTicket ? Math.max(myTicket - current - 1, 0) : null;
  // Un numero chiamato con priorita' (fuori ordine, vedi migrazione
  // 20260908020000) e' "il tuo turno" per chi ce l'ha, e resta "gia'
  // servito" per sempre dopo -- anche se "current" non arrivera' mai a
  // quel numero specifico, perche' current non si sposta per le chiamate
  // prioritarie. La chiamata prioritaria resta a livello di attivita'
  // (ambito v1 dei reparti): con un reparto attivo va ignorata, altrimenti
  // un numero di reparto potrebbe combaciare per puro caso con un numero
  // prioritario di un contesto diverso.
  const isMyTurn = myTicket !== null && (current === myTicket || (!activeReparto && activeBusiness?.chiamata_prioritaria === myTicket));
  const giaServito = myTicket !== null && (current > myTicket || (!activeReparto && activeBusiness?.ultimo_prioritario_servito === myTicket));
  const isNext = myTicket !== null && position === 0 && !isMyTurn && !giaServito;
  // Numeri mostrati all'utente: solo quelli di oggi (current/myTicket sono
  // contatori cumulativi su tutta la storia dell'attivita'). Per un
  // reparto (numerazione piu' piccola e indipendente, ambito v1) si
  // mostra il numero vero senza sottrazione: baselineOggi e' calcolato
  // solo a livello di attivita'.
  const currentOggi = activeReparto ? current : Math.max(current - baselineOggi, 0);
  const myTicketOggi = myTicket === null ? null : activeReparto ? myTicket : Math.max(myTicket - baselineOggi, 0);

  // Modalita' totem: conto alla rovescia durante il quale il pulsante resta
  // disabilitato, cosi' lo stesso dispositivo non puo' far prendere piu'
  // numeri di fila in pochi istanti. Allo zero il totem torna pronto per il
  // prossimo cliente (il numero non e' mai stato salvato in localStorage).
  useEffect(() => {
    if (!totemMode || totemCooldown <= 0) return;
    const t = setTimeout(() => {
      setTotemCooldown((s) => {
        const next = s - 1;
        if (next <= 0) setMyTicket(null);
        return next;
      });
    }, 1000);
    return () => clearTimeout(t);
  }, [totemMode, totemCooldown]);

  // Avviso coda lunga: attivo se la coda o l'attesa stimata per l'ultimo
  // arrivato superano le soglie impostate dal titolare (opzionali).
  const attesaStimataCoda = inCoda * avgWaitStimata;
  const sogliaCodaSuperata = activeBusiness?.soglia_coda != null && inCoda > activeBusiness.soglia_coda;
  const sogliaAttesaSuperata = activeBusiness?.soglia_attesa != null && attesaStimataCoda > activeBusiness.soglia_attesa;
  const allertaCodaLunga = sogliaCodaSuperata || sogliaAttesaSuperata;

  const [notificheAttive, setNotificheAttive] = useState(
    () => typeof Notification !== "undefined" && Notification.permission === "granted"
  );
  const allertaGiaNotificata = useRef(false);

  const attivaNotificheBrowser = async () => {
    if (typeof Notification === "undefined") {
      alert("Il tuo browser non supporta le notifiche.");
      return;
    }
    const permesso = await Notification.requestPermission();
    setNotificheAttive(permesso === "granted");
    if (permesso === "granted" && activeBusiness && currentUser) {
      // Sottoscrizione push vera (arriva anche ad app chiusa, se
      // installata): se fallisce non blocca la notifica "leggera" sopra,
      // che resta comunque attiva finche' la scheda e' aperta.
      try {
        await sottoscriviPush({ businessId: activeBusiness.id, userId: currentUser.id });
      } catch (e) {
        console.error("Sottoscrizione push non riuscita:", e);
      }
    }
  };

  // Notifica browser (solo se la scheda e' aperta, anche in background):
  // una sola volta per ogni volta che si supera la soglia, non ad ogni update.
  useEffect(() => {
    if (!allertaCodaLunga) {
      allertaGiaNotificata.current = false;
      return;
    }
    if (allertaGiaNotificata.current || !notificheAttive) return;
    allertaGiaNotificata.current = true;
    if (activeBusiness) {
      notificaBrowser(`${activeBusiness.name}: coda lunga`, {
        body: sogliaCodaSuperata
          ? `${inCoda} persone in coda (soglia: ${activeBusiness.soglia_coda})`
          : `Attesa stimata ~${attesaStimataCoda} min (soglia: ${activeBusiness.soglia_attesa} min)`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allertaCodaLunga, notificheAttive]);

  // Notifica al cliente quando mancano pochi numeri al suo turno (stesso
  // meccanismo "leggero" di sopra: notifica del browser, non un push vero,
  // funziona solo finche' tiene la scheda dell'app aperta).
  const SOGLIA_AVVISO_CLIENTE = 3;
  const clienteInAvviso = myTicket !== null && position !== null && position <= SOGLIA_AVVISO_CLIENTE && !isMyTurn && !giaServito;
  const [notificheClienteAttive, setNotificheClienteAttive] = useState(
    () => typeof Notification !== "undefined" && Notification.permission === "granted"
  );
  const posizioneGiaNotificata = useRef(false);
  // Riusato piu' tardi per il suono del proprio turno: un AudioContext
  // creato senza un gesto dell'utente non parte su molti browser mobili,
  // quindi va creato/sbloccato dentro un tocco vero. Non solo premendo
  // "Avvisami quando manca poco" (vedi l'effect qui sotto, che lo sblocca
  // al primo tocco qualsiasi sullo schermo): cosi' il suono funziona per
  // chiunque abbia toccato lo schermo almeno una volta, senza dover
  // abilitare esplicitamente nulla. La vibrazione non ha invece bisogno
  // di nessuno sblocco, funziona gia' cosi' su ogni browser che la
  // supporta (non iOS Safari, che non la implementa per nessun sito).
  const audioCtxRef = useRef(null);
  const sbloccaAudio = () => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx && !audioCtxRef.current) {
      try {
        audioCtxRef.current = new AudioCtx();
      } catch {
        // Web Audio non disponibile: pazienza, vibrazione/notifica funzionano comunque.
      }
    }
  };

  useEffect(() => {
    window.addEventListener("pointerdown", sbloccaAudio, { once: true });
    window.addEventListener("keydown", sbloccaAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", sbloccaAudio);
      window.removeEventListener("keydown", sbloccaAudio);
    };
  }, []);

  const attivaNotificheCliente = async () => {
    if (typeof Notification === "undefined") {
      alert("Il tuo browser non supporta le notifiche.");
      return;
    }
    sbloccaAudio();
    const permesso = await Notification.requestPermission();
    setNotificheClienteAttive(permesso === "granted");
    if (permesso === "granted" && activeBusiness && myTicket !== null) {
      // Sottoscrizione push vera: se il cliente chiude del tutto la scheda,
      // la notifica "leggera" sopra non potrebbe arrivare, questa si'
      // (se l'app e' installata come PWA -- su iOS serve l'installazione
      // anche solo per ricevere il push mentre e' in background).
      try {
        await sottoscriviPush({ businessId: activeBusiness.id, ticketNumber: myTicket, repartoId: activeReparto?.id ?? null });
      } catch (e) {
        console.error("Sottoscrizione push non riuscita:", e);
      }
    }
  };

  // Avviso via SMS o WhatsApp: alternativa alla notifica push per chi non
  // vuole tenere la scheda del browser aperta o concedere permessi di
  // notifica -- funziona su qualsiasi telefono, disponibile solo se il
  // titolare ha attivato almeno uno dei due canali (activeBusiness.
  // sms_abilitato / whatsapp_abilitato). "smsTicket" (invece di un
  // booleano) tiene traccia di PER QUALE ticket e' stata attivata: cosi'
  // smsAttivo si "resetta" da solo quando myTicket cambia, senza bisogno
  // di un effect dedicato solo a reimpostare lo stato. "canaleTesto"
  // ricorda quale dei due e' stato scelto, solo per il messaggio di
  // conferma -- l'iscrizione stessa (tabella sms_notifiche) e' unica per
  // ticket, un cliente ha un solo canale attivo alla volta.
  const [telefonoSms, setTelefonoSms] = useState("");
  const [smsTicket, setSmsTicket] = useState(null);
  const [canaleTesto, setCanaleTesto] = useState("sms");
  const smsAttivo = smsTicket !== null && smsTicket === myTicket;

  const attivaSmsCliente = async (canale) => {
    if (!telefonoSms.trim()) {
      alert("Inserisci un numero di telefono.");
      return;
    }
    try {
      await iscrizioneSms(activeBusiness.id, myTicket, telefonoSms.trim(), canale);
      setSmsTicket(myTicket);
      setCanaleTesto(canale);
    } catch (e) {
      console.error("Iscrizione avviso testuale non riuscita:", e);
      alert("Non è stato possibile attivare l'avviso. Riprova.");
    }
  };

  // Feedback post-servizio: stessa idea di "smsTicket" sopra, tenere il
  // ticket per cui e' gia' stato lasciato invece di un booleano, cosi'
  // si resetta da solo se il cliente prende un numero nuovo. La stella
  // scelta resta "in sospeso" finche' non si preme Invia -- per una
  // valutazione bassa serve prima poter scrivere un commento opzionale.
  const [feedbackTicket, setFeedbackTicket] = useState(null);
  // La selezione "in corso" (stelle toccate ma non ancora inviate) e' legata
  // al numero di ticket a cui si riferisce, non un semplice valore: cosi',
  // se il cliente prende un numero nuovo, la stella scelta per la visita
  // precedente non resta visibile per errore -- senza bisogno di un effect
  // dedicato solo a resettarla, e' gia' derivata dal confronto qui sotto.
  const [feedbackBozza, setFeedbackBozza] = useState(null);
  const feedbackGiaLasciato = feedbackTicket !== null && feedbackTicket === myTicket;
  const feedbackValutazione = feedbackBozza?.ticket === myTicket ? feedbackBozza.valutazione : null;
  const feedbackCommento = feedbackBozza?.ticket === myTicket ? feedbackBozza.commento : "";

  const inviaFeedback = async () => {
    if (!feedbackValutazione) return;
    try {
      await lasciaFeedback({
        businessId: activeBusiness.id,
        ticketNumber: myTicket,
        repartoId: activeReparto?.id ?? null,
        valutazione: feedbackValutazione,
        commento: feedbackCommento,
      });
      setFeedbackTicket(myTicket);
    } catch (e) {
      console.error("Invio feedback non riuscito:", e);
      alert("Non è stato possibile inviare il feedback. Riprova.");
    }
  };

  // Prenotazione di una fascia oraria: alternativa a "prendi numero" sul
  // posto, disponibile solo se il titolare l'ha attivata
  // (activeBusiness.prenotazioni_abilitato). "prenotazione" e' l'unica
  // fonte di verita' per lo stato "in attesa che arrivi l'orario"; una
  // volta che il numero viene assegnato si trasforma in un myTicket vero
  // e sparisce, come un ticket preso di persona.
  const [prenotazione, setPrenotazione] = useState(null);
  const [mostraSceltaSlot, setMostraSceltaSlot] = useState(false);
  const [slotScelto, setSlotScelto] = useState(null);
  const [telefonoPrenotazione, setTelefonoPrenotazione] = useState("");
  const [prenotandoInCorso, setPrenotandoInCorso] = useState(false);

  // Ripristina una prenotazione salvata su questo dispositivo per
  // l'attivita' data (stessa idea di ticketSalvatoValido, ma per una
  // prenotazione ancora "in attesa" senza gia' un numero). Ritorna true
  // se c'era qualcosa da gestire, cosi' il chiamante non ne prende
  // (o assegna) una nuova al suo posto.
  const recuperaPrenotazioneSalvata = async (businessId) => {
    const salvata = localStorage.getItem(chiavePrenotazione(businessId));
    if (!salvata) return false;
    let id;
    try {
      ({ id } = JSON.parse(salvata));
    } catch {
      localStorage.removeItem(chiavePrenotazione(businessId));
      return false;
    }
    try {
      const stato = await statoPrenotazione(id);
      if (!stato || stato.stato === "annullata") {
        localStorage.removeItem(chiavePrenotazione(businessId));
        return false;
      }
      if (stato.stato === "in_coda" && stato.ticket_number != null) {
        localStorage.removeItem(chiavePrenotazione(businessId));
        setMyTicket(stato.ticket_number);
        return true;
      }
      setPrenotazione({ id, slotStart: new Date(stato.slot_start) });
      return true;
    } catch (e) {
      console.error("Recupero prenotazione non riuscito:", e);
      return false;
    }
  };

  const confermaPrenotazione = async () => {
    if (!slotScelto || !activeBusiness) return;
    setPrenotandoInCorso(true);
    try {
      const id = await creaPrenotazione(activeBusiness.id, slotScelto, telefonoPrenotazione.trim());
      localStorage.setItem(chiavePrenotazione(activeBusiness.id), JSON.stringify({ id }));
      setPrenotazione({ id, slotStart: slotScelto });
      setMostraSceltaSlot(false);
    } catch (e) {
      console.error("Prenotazione non riuscita:", e);
      alert("Non è stato possibile completare la prenotazione. Riprova.");
    } finally {
      setPrenotandoInCorso(false);
    }
  };

  const annullaPrenotazioneCliente = async () => {
    if (!prenotazione) return;
    try {
      await annullaPrenotazione(prenotazione.id);
    } catch (e) {
      console.error("Annullamento prenotazione non riuscito:", e);
    }
    if (activeBusiness?.id) localStorage.removeItem(chiavePrenotazione(activeBusiness.id));
    setPrenotazione(null);
  };

  // Controllo periodico ogni 5s mentre si e' in attesa dell'orario
  // prenotato: e' anche il meccanismo che fa scattare l'assegnazione del
  // numero lato server (vedi stato_prenotazione nella migrazione), quindi
  // funziona anche come rete di sicurezza indipendente dal cron job.
  useEffect(() => {
    if (!prenotazione) return;
    const controlla = async () => {
      try {
        const stato = await statoPrenotazione(prenotazione.id);
        if (!stato || stato.stato === "annullata") {
          if (activeBusiness?.id) localStorage.removeItem(chiavePrenotazione(activeBusiness.id));
          setPrenotazione(null);
          return;
        }
        if (stato.stato === "in_coda" && stato.ticket_number != null) {
          if (activeBusiness?.id) localStorage.removeItem(chiavePrenotazione(activeBusiness.id));
          setMyTicket(stato.ticket_number);
          setPrenotazione(null);
        }
      } catch (e) {
        console.error("Controllo prenotazione non riuscito:", e);
      }
    };
    const t = setInterval(controlla, 5000);
    return () => clearInterval(t);
  }, [prenotazione, activeBusiness?.id]);

  useEffect(() => {
    posizioneGiaNotificata.current = false;
  }, [myTicket]);

  useEffect(() => {
    if (!clienteInAvviso) {
      if (position !== null && position > SOGLIA_AVVISO_CLIENTE) posizioneGiaNotificata.current = false;
      return;
    }
    if (posizioneGiaNotificata.current || !notificheClienteAttive) return;
    posizioneGiaNotificata.current = true;
    if (activeBusiness) {
      notificaBrowser(`${activeBusiness.name}: manca poco!`, {
        body: position === 0
          ? "Tocca a te tra pochissimo, preparati."
          : `Mancano solo ${position} numeri prima del tuo turno.`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteInAvviso, notificheClienteAttive, position]);

  useEffect(() => {
    if (isMyTurn) {
      const t0 = setTimeout(() => setPulse(true), 0);
      const t = setTimeout(() => setPulse(false), 1800);
      // In un locale reale il telefono e' spesso in tasca o su un'altra
      // app: il solo effetto visivo (1.8s) passa facilmente inosservato.
      // Suono + vibrazione + notifica danno tre modi diversi di accorgersi
      // che e' il proprio turno, ciascuno "best effort" (nessuno dei tre
      // e' garantito su ogni browser/dispositivo, ma insieme coprono molti
      // piu' casi del solo pulse).
      suonaCampanello(audioCtxRef.current);
      navigator.vibrate?.([200, 100, 200]);
      if (activeBusiness) {
        notificaBrowser(`${activeBusiness.name}: tocca a te!`, {
          body: "È il tuo turno, vai alla cassa.",
        });
      }
      return () => { clearTimeout(t0); clearTimeout(t); };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMyTurn]);

  // Link di invito operatore (/unisciti/<codice>): precompila il campo,
  // l'utente deve comunque essere loggato e confermare per unirsi.

  // Schermo pubblico (/schermo/<slug>): nessun login, pensato per uno
  // schermo fisso in negozio. Si aggiorna da solo a intervalli, non serve
  // interazione dell'utente. Lo slug si ricava una volta sola dall'URL
  // (stesso motivo per cui "view" sopra parte gia' da "schermo" quando
  // serve: evitare un setState sincrono dentro un effect al primo giro).
  const [schermoSlug] = useState(() => {
    const pathParts = window.location.pathname.split("/").filter(Boolean);
    return pathParts[0] === "schermo" ? pathParts[1] : null;
  });
  const [schermoData, setSchermoData] = useState(null);
  // Errore "definitivo": l'attivita' non esiste o ha disattivato lo
  // schermo. Riprovare non serve, si mostra subito a tutto schermo.
  const [schermoErrore, setSchermoErrore] = useState("");
  // Un fallimento della chiamata (es. rete del negozio che scatta un
  // attimo) NON deve far sparire i numeri gia' mostrati: si continua a
  // riprovare in silenzio, e solo se il problema persiste da un po' si
  // avvisa con un banner -- senza nascondere gli ultimi dati validi.
  const [schermoConnessionePersa, setSchermoConnessionePersa] = useState(false);
  const schermoUltimoOkRef = useRef(null);
  const SOGLIA_CONNESSIONE_PERSA_MS = 90000;

  const aggiornaSchermo = () => {
    if (!schermoSlug) return;
    schermoPubblico(schermoSlug)
      .then((d) => {
        setSchermoData(d);
        setSchermoErrore("");
        setSchermoConnessionePersa(false);
        schermoUltimoOkRef.current = Date.now();
      })
      .catch((e) => {
        if (e.message === "Attivita' non trovata" || e.message === "Schermo non abilitato per questa attivita'") {
          setSchermoErrore(e.message);
          return;
        }
        if (Date.now() - schermoUltimoOkRef.current > SOGLIA_CONNESSIONE_PERSA_MS) {
          setSchermoConnessionePersa(true);
        }
      });
  };

  // Controllo periodico ogni 10s, di riserva -- l'aggiornamento vero e
  // proprio arriva quasi all'istante dalla sottoscrizione realtime qui
  // sotto (appena si conosce schermoData.id), questo e' solo una rete di
  // sicurezza nel caso un evento realtime venga perso.
  useEffect(() => {
    if (view !== "schermo" || !schermoSlug) return;
    schermoUltimoOkRef.current = Date.now();
    aggiornaSchermo();
    const t = setInterval(aggiornaSchermo, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, schermoSlug]);

  // Stesso meccanismo realtime gia' usato dal pannello operatore: appena
  // "current"/"last_issued" cambiano su Supabase, lo schermo si aggiorna
  // subito invece di aspettare fino a 10s del prossimo controllo.
  useEffect(() => {
    if (view !== "schermo" || !schermoData?.id) return;
    return ascoltaAggiornamenti(schermoData.id, aggiornaSchermo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, schermoData?.id]);

  // Rintocco sonoro ad ogni avanzamento del numero in servizio, pensato
  // per farsi notare in tutta la stanza (vedi suonaRintoccoSchermo).
  // L'AudioContext si sblocca al primo tocco/tasto sullo schermo (chi
  // installa lo schermo in negozio tocca comunque lo schermo per
  // impostarlo la prima volta).
  const schermoAudioCtxRef = useRef(null);
  const schermoUltimoNumeroRef = useRef(null);
  const schermoUltimoPrioritarioRef = useRef(null);

  useEffect(() => {
    if (view !== "schermo") return;
    const sblocca = () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && !schermoAudioCtxRef.current) {
        try {
          schermoAudioCtxRef.current = new AudioCtx();
        } catch {
          // Web Audio non disponibile: pazienza, il resto funziona comunque.
        }
      }
    };
    window.addEventListener("pointerdown", sblocca, { once: true });
    window.addEventListener("keydown", sblocca, { once: true });
    return () => {
      window.removeEventListener("pointerdown", sblocca);
      window.removeEventListener("keydown", sblocca);
    };
  }, [view]);

  const schermoCurrentOggi = schermoData?.current_oggi;
  useEffect(() => {
    if (view !== "schermo" || schermoCurrentOggi === undefined) return;
    const precedente = schermoUltimoNumeroRef.current;
    if (precedente !== null && schermoCurrentOggi > precedente) {
      suonaRintoccoSchermo(schermoAudioCtxRef.current);
    }
    schermoUltimoNumeroRef.current = schermoCurrentOggi;
  }, [view, schermoCurrentOggi]);

  // Stesso rintocco importante anche per una nuova chiamata prioritaria:
  // chi e' stato chiamato con priorita' potrebbe non avere occhi
  // sull'app, solo sullo schermo pubblico del negozio.
  const schermoPrioritarioOggi = schermoData?.chiamata_prioritaria_oggi;
  useEffect(() => {
    if (view !== "schermo" || schermoPrioritarioOggi === undefined) return;
    if (schermoPrioritarioOggi !== null && schermoPrioritarioOggi !== schermoUltimoPrioritarioRef.current) {
      suonaRintoccoSchermo(schermoAudioCtxRef.current);
    }
    schermoUltimoPrioritarioRef.current = schermoPrioritarioOggi;
  }, [view, schermoPrioritarioOggi]);

  // Al primo avvio, se c'era un'attivita' scelta in precedenza, la ricarica
  useEffect(() => {
    const pathParts = window.location.pathname.split("/").filter(Boolean);
    const slugFromUrl = pathParts[0] === "coda" ? pathParts[1] : null;
    // Ricalcolato qui (invece di leggere lo stato totemMode del componente)
    // per non dover aggiungerlo alle dipendenze di questo effetto, che deve
    // girare una sola volta all'avvio.
    const totemFromUrl = new URLSearchParams(window.location.search).get("totem") === "1";

    if (slugFromUrl) {
      supabase
        .from("businesses")
        .select("*")
        .eq("slug", slugFromUrl)
        .single()
        .then(async ({ data }) => {
          if (!data) return;
          setActiveBusiness(data);
          localStorage.setItem("prossimo_active_business_id", data.id);
          setView("cliente");

          // Un'attivita' con reparti (code multiple) non prende un numero
          // in automatico: bisogna prima scegliere il servizio. Si prova
          // pero' a ripristinare il reparto e il ticket gia' scelti su
          // questo dispositivo, come per il flusso senza reparti sotto.
          const reparti = await repartiDiAttivita(data.id).catch(() => []);
          setRepartiBusiness(reparti);
          // Il totem e' un dispositivo condiviso tra clienti diversi: riparte
          // sempre da zero, senza ripristinare un reparto/numero salvato da
          // una visita precedente ne' prendere un numero da solo al
          // caricamento (si aspetta il tocco del cliente di turno).
          if (totemFromUrl) return;
          if (reparti.length > 0) {
            const repartoSalvatoId = localStorage.getItem(chiaveRepartoAttivo(data.id));
            const repartoSalvato = reparti.find((r) => r.id === repartoSalvatoId);
            if (repartoSalvato) {
              setActiveReparto(repartoSalvato);
              const ticketValidoReparto = ticketSalvatoValidoReparto(repartoSalvato.id, repartoSalvato.current ?? 0);
              if (ticketValidoReparto !== null) setMyTicket(ticketValidoReparto);
            }
            return;
          }

          // Questo dispositivo ha gia' un numero ancora valido per questa
          // stessa attivita' (es. la pagina si e' ricaricata, o il browser
          // aveva scaricato la scheda in background): si recupera quello
          // invece di prenderne un altro, altrimenti ogni reload avrebbe
          // silenziosamente bruciato un numero e fatto perdere il posto.
          // Un numero gia' superato (visita precedente conclusa) viene
          // scartato invece, cosi' chi torna piu' tardi puo' prenderne
          // subito uno nuovo, come alla prima scansione.
          const ticketValido = ticketSalvatoValido(data.id, data.current ?? 0);
          if (ticketValido !== null) {
            setMyTicket(ticketValido);
            return;
          }

          // Anche una prenotazione (fascia oraria) gia' fatta in precedenza
          // ha la stessa priorita' di un numero gia' preso: non ha senso
          // farne prendere subito uno nuovo mentre e' gia' in attesa
          // dell'orario prenotato.
          if (await recuperaPrenotazioneSalvata(data.id)) return;

          // Attivita' chiusa in questo momento: non ha senso far prendere
          // un numero, si mostra invece il messaggio con l'orario di riapertura.
          if (!statoApertura(data, new Date()).aperta) return;

          // Arrivare su questa pagina significa che il QR e' gia' stato
          // scansionato davvero: il numero si prende subito, senza un
          // ulteriore tocco da parte del cliente.
          try {
            const n = await prendiNumeroSupabase(data.id);
            setMyTicket(n);
            setActiveBusiness((b) => (b ? { ...b, last_issued: n } : b));
          } catch (e) {
            setErrore(e.message);
          }
        });
      return;
    }

    const savedId = localStorage.getItem("prossimo_active_business_id");
    if (savedId) {
      supabase
        .from("businesses")
        .select("*")
        .eq("id", savedId)
        .single()
        .then(async ({ data }) => {
          if (!data) return;
          setActiveBusiness(data);

          const reparti = await repartiDiAttivita(data.id).catch(() => []);
          setRepartiBusiness(reparti);
          if (reparti.length > 0) {
            const repartoSalvatoId = localStorage.getItem(chiaveRepartoAttivo(data.id));
            const repartoSalvato = reparti.find((r) => r.id === repartoSalvatoId);
            if (repartoSalvato) {
              setActiveReparto(repartoSalvato);
              const ticketValidoReparto = ticketSalvatoValidoReparto(repartoSalvato.id, repartoSalvato.current ?? 0);
              if (ticketValidoReparto !== null) setMyTicket(ticketValidoReparto);
            }
            return;
          }

          const ticketValido = ticketSalvatoValido(data.id, data.current ?? 0);
          if (ticketValido !== null) {
            setMyTicket(ticketValido);
            return;
          }
          await recuperaPrenotazioneSalvata(data.id);
        });
    }
  }, []);

  const refreshStats = async (businessId) => {
    if (!businessId) return;
    const oggiDaMezzanotte = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
    numeroBaseOggi(businessId).then(setBaselineOggi).catch(console.error);
    const serviti = await statisticheServiti(businessId, "giorno");
    setServedToday(serviti);
    const { count } = await supabase
      .from("tickets")
      .select("*", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("status", "non_presentato")
      .gte("created_at", oggiDaMezzanotte);
    setSkippedToday(count || 0);
    const oggi = await statisticheComplete(businessId, "giorno");
    setAvgWaitToday(oggi.attesaMedia);
  };

  useEffect(() => {
    const id = activeBusiness?.id;
    if (id) queueMicrotask(() => refreshStats(id));
  }, [activeBusiness?.id]);

  // Sottoscrizione realtime: quando "current"/"last_issued" cambiano su
  // Supabase (perche' un operatore ha premuto Avanti da un altro dispositivo),
  // la UI si aggiorna da sola. Ricarica anche le statistiche (serviti/non
  // presenti/grafico di oggi), altrimenti restavano ferme finche' non si
  // premeva un pulsante da questo stesso dispositivo.
  useEffect(() => {
    if (!activeBusiness?.id) return;
    const cleanup = ascoltaAggiornamenti(activeBusiness.id, (nuovo) => {
      setActiveBusiness((b) => (b ? { ...b, ...nuovo } : b));
      refreshStats(activeBusiness.id);
    });
    return cleanup;
  }, [activeBusiness?.id]);

  // Stessa idea, ma per il reparto scelto/in gestione: current/last_issued
  // vivono sulla riga del reparto quando ce n'e' uno attivo, non su quella
  // dell'attivita'.
  useEffect(() => {
    if (!activeReparto?.id) return;
    const cleanup = ascoltaAggiornamentiReparto(activeReparto.id, (nuovo) => {
      setActiveReparto((r) => (r ? { ...r, ...nuovo } : r));
    });
    return cleanup;
  }, [activeReparto?.id]);

  const selezionaAttivita = (b) => {
    setActiveBusiness(b);
    localStorage.setItem("prossimo_active_business_id", b.id);
    setMyTicket(null);
    // L'operatore riparte sempre dalla scelta del reparto (se l'attivita'
    // ne ha), non da quello usato l'ultima volta: puo' star coprendo un
    // reparto diverso oggi.
    setActiveReparto(null);
    setStatsOffset(0);
  };

  // --- Cliente --------------------------------------------------------
  const prendiNumero = async () => {
    if (!activeBusiness) return;
    try {
      if (activeReparto) {
        const n = await prendiNumeroReparto(activeReparto.id);
        setMyTicket(n);
        setActiveReparto((r) => (r ? { ...r, last_issued: n } : r));
        return n;
      } else {
        const n = await prendiNumeroSupabase(activeBusiness.id);
        setMyTicket(n);
        setActiveBusiness((b) => ({ ...b, last_issued: n }));
        return n;
      }
    } catch (e) {
      setErrore(e.message);
    }
  };

  // Variante per la modalita' totem: oltre a prendere il numero, lo legge
  // ad alta voce (best-effort) e avvia il conto alla rovescia che tiene il
  // pulsante disabilitato (vedi l'effetto sopra), cosi' lo stesso
  // dispositivo condiviso non puo' far prendere piu' numeri di fila in
  // pochi istanti.
  const prendiNumeroTotem = async () => {
    const n = await prendiNumero();
    if (n == null) return;
    setTotemCooldown(TOTEM_COOLDOWN_SECONDS);
    const numeroOggi = activeReparto ? n : Math.max(n - baselineOggi, 0);
    try {
      if ("speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(`Il tuo numero è ${numeroOggi}`);
        utterance.lang = "it-IT";
        window.speechSynthesis.speak(utterance);
      }
    } catch {
      // best-effort: nessun blocco se la sintesi vocale non e' disponibile
    }
    if (printerCharRef.current) {
      try {
        await scriviAStampantina(
          printerCharRef.current,
          byteScontrinoTotem(activeBusiness?.name, activeReparto?.nome, numeroOggi)
        );
      } catch {
        // best-effort: se la stampa fallisce il totem continua a funzionare
        // uguale con voce e schermo, la stampantina resta solo un di piu'.
      }
    }
  };

  const annulla = () => {
    if (activeReparto?.id) localStorage.removeItem(chiaveTicketReparto(activeReparto.id));
    else if (activeBusiness?.id) localStorage.removeItem(chiaveTicket(activeBusiness.id));
    setMyTicket(null);
  };

  // Torna alla scelta del reparto (es. per prendere un numero in un altro
  // servizio della stessa attivita'), senza toccare il ticket eventuale
  // di un reparto diverso gia' salvato su questo dispositivo.
  const cambiaReparto = () => {
    if (activeBusiness?.id) localStorage.removeItem(chiaveRepartoAttivo(activeBusiness.id));
    setActiveReparto(null);
    setMyTicket(null);
  };

  // Il cliente sceglie un reparto dalla lista (attivita' con code multiple):
  // recupera un ticket gia' preso in quel reparto su questo dispositivo,
  // se c'e' ancora, senza prenderne subito uno nuovo -- il "Prendi il tuo
  // numero" del reparto scelto resta un tocco esplicito, come sempre.
  const selezionaReparto = (reparto) => {
    if (!activeBusiness) return;
    localStorage.setItem(chiaveRepartoAttivo(activeBusiness.id), reparto.id);
    setActiveReparto(reparto);
    const ticketValido = ticketSalvatoValidoReparto(reparto.id, reparto.current ?? 0);
    setMyTicket(ticketValido !== null ? ticketValido : null);
  };

  // --- Operatore --------------------------------------------------------
  const avanti = async () => {
    if (!activeBusiness) return;
    try {
      if (activeReparto) {
        await avanzaReparto(activeReparto.id);
      } else {
        await avantiSupabase(activeBusiness.id);
        refreshStats(activeBusiness.id);
      }
    } catch (e) {
      setErrore(e.message);
    }
  };

  const richiama = async () => {
    if (!activeBusiness) return;
    try {
      if (activeReparto) {
        await richiamaReparto(activeReparto.id);
      } else {
        await richiamaSupabase(activeBusiness.id);
        refreshStats(activeBusiness.id);
      }
    } catch (e) {
      setErrore(e.message);
    }
  };

  const nonPresente = async () => {
    if (!activeBusiness) return;
    try {
      if (activeReparto) {
        await nonPresenteReparto(activeReparto.id);
      } else {
        await nonPresenteSupabase(activeBusiness.id);
        refreshStats(activeBusiness.id);
      }
    } catch (e) {
      setErrore(e.message);
    }
  };

  // Chiamata prioritaria: l'operatore tocca uno dei numeri "in attesa" per
  // farlo passare subito, fuori ordine (es. persona con disabilita').
  const richiediPrioritario = async (numero, numeroOggi) => {
    if (!activeBusiness || activeReparto) return;
    if (!window.confirm(`Chiamare subito il numero #${numeroOggi} con priorita', fuori ordine?`)) return;
    try {
      await chiamaPrioritario(activeBusiness.id, numero);
    } catch (e) {
      setErrore(e.message);
    }
  };

  const confermaPrioritarioServito = async () => {
    if (!activeBusiness) return;
    try {
      await completaPrioritario(activeBusiness.id);
      refreshStats(activeBusiness.id);
    } catch (e) {
      setErrore(e.message);
    }
  };

  const annullaChiamataPrioritaria = async () => {
    if (!activeBusiness) return;
    try {
      await annullaPrioritario(activeBusiness.id);
    } catch (e) {
      setErrore(e.message);
    }
  };

  // --- Registrazione / modifica --------------------------------------------
  // Precompila il form con i dati di un'attivita' esistente e passa in
  // modalita' modifica: il proprietario puo' cosi' correggere nome, orari,
  // giorni di apertura ecc. senza dover eliminare e ricreare l'attivita'.
  const avviaModifica = (b, provenienza = "operatore") => {
    setFormName(b.name);
    setFormAddress(b.address || "");
    setFormType(b.type);
    setFormOraApertura(b.ora_apertura ?? 9);
    setFormOraChiusura(b.ora_chiusura ?? 20);
    setFormGiorniApertura(b.giorni_apertura ?? TUTTI_I_GIORNI);
    setFormSogliaCoda(b.soglia_coda != null ? String(b.soglia_coda) : "");
    setFormSogliaAttesa(b.soglia_attesa != null ? String(b.soglia_attesa) : "");
    setFormSchermoAbilitato(b.schermo_abilitato ?? true);
    setFormSmsAbilitato(b.sms_abilitato ?? false);
    setFormWhatsappAbilitato(b.whatsapp_abilitato ?? false);
    setFormPrenotazioniAbilitato(b.prenotazioni_abilitato ?? false);
    setFormSlotPrenotazioneMinuti(b.slot_prenotazione_minuti ?? 30);
    setFormFeedbackAbilitato(b.feedback_abilitato ?? false);
    setFormGoogleReviewUrl(b.google_review_url || "");
    setAttivitaInModifica(b);
    setVistaProvenienzaModifica(provenienza);
    setRegistered(false);
    setErrore("");
    setView("registrazione");
  };

  const annullaModifica = () => {
    setAttivitaInModifica(null);
    nuovaRegistrazione();
    setView(vistaProvenienzaModifica);
  };

  // Reparti (code multiple) dell'attivita' in modifica -- lista separata da
  // repartiBusiness perche' qui si sta modificando attivitaInModifica, non
  // necessariamente la stessa activeBusiness selezionata altrove.
  const [repartiInModifica, setRepartiInModifica] = useState([]);
  const [nuovoRepartoNome, setNuovoRepartoNome] = useState("");

  useEffect(() => {
    const id = attivitaInModifica?.id;
    (id ? repartiDiAttivita(id) : Promise.resolve([]))
      .then(setRepartiInModifica)
      .catch(console.error);
  }, [attivitaInModifica?.id]);

  const aggiungiReparto = async () => {
    if (!nuovoRepartoNome.trim() || !attivitaInModifica) return;
    try {
      const r = await creaReparto(attivitaInModifica.id, nuovoRepartoNome.trim());
      setRepartiInModifica((prev) => [...prev, r]);
      setNuovoRepartoNome("");
    } catch (e) {
      alert("Errore nella creazione del reparto: " + e.message);
    }
  };

  const salvaRinominaReparto = async (repartoId, nome) => {
    if (!nome.trim()) return;
    try {
      await rinominaReparto(repartoId, nome.trim());
    } catch (e) {
      alert("Errore nel salvataggio: " + e.message);
    }
  };

  const rimuoviReparto = async (reparto) => {
    const conferma = window.confirm(
      `Eliminare il reparto "${reparto.nome}"? I clienti eventualmente in attesa in questo reparto non riceveranno piu' aggiornamenti.`
    );
    if (!conferma) return;
    try {
      await eliminaReparto(reparto.id);
      setRepartiInModifica((prev) => prev.filter((r) => r.id !== reparto.id));
    } catch (e) {
      alert("Errore nell'eliminazione: " + e.message);
    }
  };

  const salvaAttivita = async () => {
    if (!formName.trim()) return;
    if (formOraChiusura <= formOraApertura) {
      setErrore("L'orario di chiusura deve essere dopo quello di apertura");
      return;
    }
    if (formGiorniApertura.length === 0) {
      setErrore("Seleziona almeno un giorno di apertura");
      return;
    }
    setErrore("");

    const datiComuni = {
      name: formName.trim(),
      address: formAddress.trim(),
      type: formType,
      ora_apertura: formOraApertura,
      ora_chiusura: formOraChiusura,
      giorni_apertura: formGiorniApertura,
      soglia_coda: formSogliaCoda === "" ? null : Number(formSogliaCoda),
      soglia_attesa: formSogliaAttesa === "" ? null : Number(formSogliaAttesa),
      schermo_abilitato: formSchermoAbilitato,
      sms_abilitato: formSmsAbilitato,
      whatsapp_abilitato: formWhatsappAbilitato,
      prenotazioni_abilitato: formPrenotazioniAbilitato,
      slot_prenotazione_minuti: formSlotPrenotazioneMinuti,
      feedback_abilitato: formFeedbackAbilitato,
      google_review_url: formGoogleReviewUrl.trim() || null,
    };

    if (attivitaInModifica) {
      const { data, error } = await supabase
        .from("businesses")
        .update(datiComuni)
        .eq("id", attivitaInModifica.id)
        .select()
        .single();

      if (error) {
        setErrore("Errore nel salvataggio: " + error.message);
        return;
      }

      setAttivitaInModifica(null);
      if (activeBusiness?.id === data.id) setActiveBusiness(data);
      ricaricaMieAttivita();
      setView(vistaProvenienzaModifica);
      return;
    }

    const rand = Math.random().toString(16).slice(2, 6);
    const slug = `${slugify(formName) || "attivita"}-${rand}`;
    const { data, error } = await supabase
      .from("businesses")
      .insert({
        ...datiComuni,
        slug,
        current: 0,
        last_issued: 0,
        owner_id: currentUser.id,
      })
      .select()
      .single();

    if (error) {
      setErrore("Errore nel salvataggio: " + error.message);
      return;
    }

    selezionaAttivita(data);
    setRegistered(true);
  };

  const [checkoutInCorso, setCheckoutInCorso] = useState(null);

  const avviaCheckoutPiano = async (piano) => {
    if (!attivitaInModifica) return;
    setCheckoutInCorso(piano);
    setErrore("");
    try {
      const { data, error } = await supabase.functions.invoke("stripe-checkout", {
        body: {
          businessId: attivitaInModifica.id,
          piano,
          successUrl: window.location.href,
          cancelUrl: window.location.href,
        },
      });
      if (error || !data?.url) {
        setErrore("Errore nell'avvio del pagamento: " + (error?.message || data?.error || "riprova"));
        setCheckoutInCorso(null);
        return;
      }
      window.location.href = data.url;
    } catch (err) {
      setErrore("Errore nell'avvio del pagamento: " + err.message);
      setCheckoutInCorso(null);
    }
  };

  const nuovaRegistrazione = () => {
    setRegistered(false);
    setFormName("");
    setFormAddress("");
    setFormType("Pizzeria");
    setFormOraApertura(9);
    setFormOraChiusura(20);
    setFormGiorniApertura(TUTTI_I_GIORNI);
    setFormSogliaCoda("");
    setFormSogliaAttesa("");
    setFormSchermoAbilitato(true);
    setFormSmsAbilitato(false);
    setFormWhatsappAbilitato(false);
    setFormPrenotazioniAbilitato(false);
    setFormSlotPrenotazioneMinuti(30);
    setFormFeedbackAbilitato(false);
    setFormGoogleReviewUrl("");
    setVistaProvenienzaModifica("operatore");
  };

  // --- Admin --------------------------------------------------------------
  useEffect(() => {
    if (view !== "admin") return;
    cercaAttivita(adminSearch).then(setBusinesses).catch((e) => setErrore(e.message));
  }, [view, adminSearch]);

  useEffect(() => {
    if (view !== "utenti") return;
    listaUtentiAdmin(utentiSearch).then(setUtenti).catch((e) => setErrore(e.message));
  }, [view, utentiSearch]);

  // Attivita' di ciascun utente (per mostrare orari/giorni di apertura
  // nella scheda utente): tutte le attivita', l'admin le legge tutte via
  // RLS, raggruppate per proprietario.
  useEffect(() => {
    if (view !== "utenti") return;
    cercaAttivita("")
      .then((tutte) => {
        const raggruppate = {};
        tutte.forEach((b) => {
          if (!raggruppate[b.owner_id]) raggruppate[b.owner_id] = [];
          raggruppate[b.owner_id].push(b);
        });
        setAttivitaPerProprietario(raggruppate);
      })
      .catch((e) => setErrore(e.message));
  }, [view]);

  if (view === "schermo") {
    const statoSchermo = schermoData
      ? statoApertura({ ora_apertura: schermoData.ora_apertura, ora_chiusura: schermoData.ora_chiusura, giorni_apertura: schermoData.giorni_apertura }, new Date())
      : null;
    // Tutti i numeri in coda: current/last_issued avanzano sempre di 1 per
    // azione (Avanti o Assente entrambi incrementano "current", vedi
    // avanza_numero_atomico/non_presente_atomico), quindi l'intervallo fra
    // il numero servito e l'ultimo emesso e' sempre una sequenza continua,
    // senza buchi -- si puo' generare senza dover leggere i singoli ticket.
    const MAX_NUMERI_MOSTRATI = 60;
    const numeriInCoda = schermoData
      ? Array.from({ length: Math.min(schermoData.in_coda, MAX_NUMERI_MOSTRATI) }, (_, i) => schermoData.current_oggi + 1 + i)
      : [];
    const altriInCoda = schermoData ? Math.max(schermoData.in_coda - MAX_NUMERI_MOSTRATI, 0) : 0;
    // Piu' numeri ci sono, piu' piccoli devono stare per continuare a
    // starci tutti: la dimensione dei singoli numeri e' calcolata qui (non
    // in CSS) perche' dipende dal conteggio, non dalla sola grandezza dello
    // schermo.
    const n = numeriInCoda.length;
    const chipVmin = n <= 6 ? 7 : n <= 12 ? 5.5 : n <= 24 ? 4 : n <= 40 ? 3 : 2.2;

    return (
      <div className="schermo-wrap">
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=Archivo:wght@700;800;900&family=IBM+Plex+Mono:wght@500;600;700&display=swap');
          .schermo-wrap {
            min-height: 100dvh;
            background: #0B1A16;
            color: #F1ECDA;
            display: flex;
            flex-direction: column;
            font-family: 'IBM Plex Sans', sans-serif;
            box-sizing: border-box;
          }
          .schermo-wrap * { box-sizing: border-box; }
          .schermo-center {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 4vmin;
            text-align: center;
          }
          .schermo-header {
            text-align: center;
            padding: 3vmin 150px 0 4vmin;
            font-size: clamp(16px, 3vmin, 30px);
            font-weight: 800;
            font-family: 'Archivo', sans-serif;
            letter-spacing: 0.02em;
          }
          .schermo-split { display: flex; flex: 1; min-height: 0; }
          .schermo-col {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 3vmin;
            min-width: 0;
            min-height: 0;
            text-align: center;
          }
          .schermo-col-serve { border-right: 1px solid rgba(241,236,218,0.15); }
          .schermo-label {
            font-size: clamp(13px, 2.2vmin, 24px);
            color: #9FB3AC;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            margin-bottom: 2vmin;
          }
          .schermo-numero-servito {
            font-family: 'IBM Plex Mono', monospace;
            font-weight: 700;
            font-size: clamp(70px, 20vmin, 360px);
            line-height: 1;
            color: #C99A3E;
          }
          .schermo-coda-grid { display: flex; flex-wrap: wrap; gap: 1.2vmin; justify-content: center; align-items: center; }
          .schermo-coda-chip {
            font-family: 'IBM Plex Mono', monospace;
            font-weight: 700;
            background: rgba(241,236,218,0.08);
            border-radius: 1vmin;
            padding: 0.7vmin 1.3vmin;
            line-height: 1;
          }
          .schermo-coda-altri { font-size: clamp(11px, 1.6vmin, 16px); color: #9FB3AC; margin-top: 2vmin; }
          .schermo-attesa-media { font-size: clamp(11px, 1.6vmin, 16px); color: #9FB3AC; margin-top: 2.5vmin; }
          .schermo-banner-offline {
            position: fixed;
            bottom: 2vmin;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(183,71,42,0.9);
            color: #F1ECDA;
            font-size: clamp(11px, 1.6vmin, 15px);
            font-weight: 600;
            padding: 1vmin 2.5vmin;
            border-radius: 999px;
            white-space: nowrap;
          }
          .schermo-banner-priorita {
            width: 100%;
            background: #C99A3E;
            color: #16302B;
            font-size: clamp(16px, 3vmin, 30px);
            font-weight: 800;
            font-family: 'Archivo', sans-serif;
            padding: 2vmin;
            border-radius: 14px;
            text-align: center;
            margin-bottom: 2vmin;
          }
          .schermo-qr-corner {
            position: fixed;
            top: 2vmin;
            right: 2vmin;
            background: #F1ECDA;
            border-radius: 1.2vmin;
            padding: 1.2vmin;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 0.7vmin;
            box-shadow: 0 4px 16px rgba(0,0,0,0.35);
          }
          .schermo-qr-corner-label {
            font-family: 'IBM Plex Sans', sans-serif;
            font-weight: 700;
            font-size: clamp(9px, 1.2vmin, 13px);
            color: #16302B;
            text-align: center;
            max-width: 120px;
            line-height: 1.2;
          }
          @media (orientation: portrait) {
            .schermo-split { flex-direction: column; }
            .schermo-col-serve { border-right: none; border-bottom: 1px solid rgba(241,236,218,0.15); }
            .schermo-numero-servito { font-size: clamp(60px, 15vmin, 220px); }
          }
          @media (max-width: 480px) {
            .schermo-header { padding-right: 90px; }
            .schermo-qr-corner { transform: scale(0.75); transform-origin: top right; }
            .schermo-qr-corner-label { display: none; }
          }
        `}</style>
        {schermoData && schermoConnessionePersa && (
          <div className="schermo-banner-offline">
            <AlertTriangle size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />
            Connessione assente — numeri non aggiornati
          </div>
        )}
        {schermoData && schermoSlug && (
          <div className="schermo-qr-corner">
            <QRCodeSVG
              value={`${window.location.origin}/coda/${schermoSlug}`}
              size={100}
              bgColor="#F1ECDA"
              fgColor="#16302B"
            />
            <div className="schermo-qr-corner-label">Scansiona per il tuo numero</div>
          </div>
        )}
        {schermoErrore ? (
          <div className="schermo-center"><p style={{ fontSize: "clamp(16px, 3vmin, 28px)", color: "#9FB3AC" }}>{schermoErrore}</p></div>
        ) : !schermoData && schermoConnessionePersa ? (
          <div className="schermo-center">
            <AlertTriangle size={40} color="#9FB3AC" />
            <p style={{ fontSize: "clamp(16px, 3vmin, 28px)", color: "#9FB3AC", marginTop: "3vmin" }}>
              Connessione assente. Verifica la rete del negozio.
            </p>
          </div>
        ) : !schermoData ? (
          <div className="schermo-center"><p style={{ fontSize: "clamp(16px, 3vmin, 28px)", color: "#9FB3AC" }}>Caricamento...</p></div>
        ) : statoSchermo && !statoSchermo.aperta ? (
          <div className="schermo-center">
            <div style={{ fontSize: "clamp(16px, 3vmin, 30px)", fontWeight: 800, fontFamily: "'Archivo', sans-serif", letterSpacing: "0.02em" }}>
              {schermoData.nome}
            </div>
            <p style={{ fontSize: "clamp(16px, 3vmin, 28px)", color: "#9FB3AC", marginTop: "5vmin" }}>
              Al momento siamo chiusi. {statoSchermo.prossimaAperturaLabel}.
            </p>
          </div>
        ) : (
          <>
            {schermoData.chiamata_prioritaria_oggi != null && (
              <div className="schermo-banner-priorita">
                Chiamata prioritaria: #{schermoData.chiamata_prioritaria_oggi}
              </div>
            )}
            <div className="schermo-header">{schermoData.nome}</div>
            <div className="schermo-split">
              <div className="schermo-col schermo-col-serve">
                <div className="schermo-label">Ora stiamo servendo</div>
                <div className="schermo-numero-servito">{schermoData.current_oggi}</div>
              </div>
              <div className="schermo-col">
                <div className="schermo-label">In coda{schermoData.in_coda > 0 ? ` (${schermoData.in_coda})` : ""}</div>
                {numeriInCoda.length === 0 ? (
                  <p style={{ fontSize: "clamp(16px, 2.4vmin, 26px)", color: "#9FB3AC" }}>Nessuno in coda</p>
                ) : (
                  <div className="schermo-coda-grid">
                    {numeriInCoda.map((num) => (
                      <div key={num} className="schermo-coda-chip" style={{ fontSize: `clamp(14px, ${chipVmin}vmin, 64px)` }}>
                        {num}
                      </div>
                    ))}
                  </div>
                )}
                {altriInCoda > 0 && <div className="schermo-coda-altri">+{altriInCoda} altri</div>}
                <div className="schermo-attesa-media">Attesa media ~{schermoData.attesa_media_min} min</div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className={"board" + (temaTeal ? " tema-teal" : "") + (modoChiaro ? " modo-chiaro" : "")}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Archivo:wght@700;800;900&family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap');

        .board, .board *, .board *::before, .board *::after {
          box-sizing: border-box;
        }

        .board {
          --c-bg: #16302B;
          --c-bg-rgb: 22,48,43;
          --c-panel: #0F211D;
          --c-panel-hover: #142a24;
          --c-light: #F1ECDA;
          --c-light-rgb: 241,236,218;
          --c-muted: #9FB3AC;
          --c-muted-rgb: 159,179,172;
          --c-primary: #C99A3E;
          --c-primary-rgb: 201,154,62;
          --c-primary-hover: #d9ac52;
          --c-primary-light: #e6c073;
          --c-primary-dark: #ab8333;
          /* Colore sempre leggibile sopra una superficie chiara fissa (ticket,
             pulsante primario, QR) e sempre leggibile sopra una superficie
             scura fissa (es. banner rossi) — indipendenti da scuro/chiaro. */
          --c-on-light: var(--c-bg);
          --c-on-light-rgb: var(--c-bg-rgb);
          --c-on-dark: var(--c-light);
          --c-on-dark-rgb: var(--c-light-rgb);
        }
        .board.tema-teal {
          --c-bg: #1a232a;
          --c-bg-rgb: 26,35,42;
          --c-panel: #141b21;
          --c-panel-hover: #1c2630;
          --c-light: #f4faf8;
          --c-light-rgb: 244,250,248;
          --c-muted: #e2e8f0;
          --c-muted-rgb: 226,232,240;
          --c-primary: #319795;
          --c-primary-rgb: 49,151,149;
          --c-primary-hover: #3fb0ad;
          --c-primary-light: #6cc9c7;
          --c-primary-dark: #1c6462;
        }
        /* Modalita' chiara: indipendente dallo schema colori sopra (vince
           sempre su sfondo/pannelli/testo, qualunque colore sia attivo).
           --c-on-light/--c-on-dark vengono ridefiniti qui esplicitamente
           (non concatenati) perche' in chiaro il ticket/QR restano chiari
           e il testo di default diventa scuro: l'inchiostro "sopra il
           chiaro" e il colore "sopra lo scuro" non coincidono piu' con
           --c-bg/--c-light come in modalita' scura. */
        .board.modo-chiaro {
          --c-bg: #F3EFE4;
          --c-bg-rgb: 243,239,228;
          --c-panel: #FFFFFF;
          --c-panel-hover: #ECE7D8;
          --c-light: #16302B;
          --c-light-rgb: 22,48,43;
          --c-muted: rgba(22,48,43,0.6);
          --c-muted-rgb: 22,48,43;
          --c-on-dark: #FFFFFF;
          --c-on-dark-rgb: 255,255,255;
          --c-on-light: var(--c-light);
          --c-on-light-rgb: var(--c-light-rgb);
        }

        .board {
          min-height: 100vh;
          width: 100%;
          background: var(--c-bg);
          background-image:
            radial-gradient(circle at 15% 8%, rgba(var(--c-primary-rgb),0.10), transparent 40%),
            radial-gradient(circle at 85% 92%, rgba(183,71,42,0.10), transparent 45%);
          font-family: 'IBM Plex Sans', sans-serif;
          color: var(--c-light);
          display: flex;
          flex-direction: column;
          align-items: center;
          padding: 28px 16px 60px;
        }
        .wrap { width: 100%; max-width: 420px; }

        .app-shell { display: flex; flex-direction: column; min-width: 0; }
        .app-nav { min-width: 0; }
        .app-nav-extra { margin-top: 10px; margin-bottom: -6px; display: flex; gap: 8px; }
        .app-content { min-width: 0; }
        .stats-charts-row { min-width: 0; }
        .stats-chart-wait { margin-top: 18px; }

        /* Da PC: sidebar fissa con navigazione + cambio sezione a sinistra,
           contenuto a schermo pieno a destra invece di una colonna stretta
           centrata — su telefono resta tutto impilato come prima. */
        @media (min-width: 900px) {
          .board { padding: 40px 32px 80px; }
          .wrap { max-width: clamp(1024px, 92vw, 1680px); }
          .wordmark { font-size: 18px; }
          .flap-row.lg .flap-shell { width: 76px; height: 104px; }
          .flap-row.lg .flap-face { font-size: 58px; }
          .op-actions-circle { gap: 28px; margin-top: 24px; }
          .circle-btn.primary { width: 100px; height: 100px; }
          .circle-btn.primary svg { width: 32px; height: 32px; }
          .circle-btn.secondary { width: 68px; height: 68px; }
          .circle-btn.secondary svg { width: 24px; height: 24px; }
          .circle-btn-label { font-size: 13px; }
          .circle-btn-label.primary { font-size: 15px; }
          .board-panel { padding: 28px; }
          .stat-num { font-size: 22px; }

          .app-shell { flex-direction: row; align-items: stretch; gap: 32px; }
          .app-nav {
            flex: 0 0 224px;
            background: var(--c-panel);
            border-radius: 18px;
            padding: 14px;
          }
          .app-nav .tabs {
            margin-top: 0;
            flex-direction: column;
            background: transparent;
            padding: 0;
            gap: 3px;
          }
          .app-nav .tab-btn { flex: none; text-align: left; padding: 11px 14px; }
          .app-nav-extra { flex-direction: column; margin-top: 14px; margin-bottom: 0; gap: 6px; }
          .app-content { flex: 1; }

          .stats-charts-row { display: grid; grid-template-columns: 1.3fr 1fr; gap: 20px; align-items: start; }
          .stats-chart-wait { margin-top: 0; }
          .login-panel { max-width: 420px; margin-left: auto; margin-right: auto; }
          .install-banner { max-width: 640px; margin-left: auto; margin-right: auto; }

          .bar-chart { height: 200px; gap: 10px; }
          .bar-chart-gridlines { bottom: 20px; }
          .bar-chart-y-axis { font-size: 11px; }
          .bar-group { gap: 3px; }
          .bar { max-width: 16px; }
          .bar-lbl { font-size: 10px; margin-top: 8px; }
          .bar-tooltip-label { font-size: 11px; }
          .bar-tooltip-row { font-size: 12px; }
        }

        .wordmark {
          font-family: 'Archivo', sans-serif;
          font-weight: 900;
          letter-spacing: -0.02em;
          font-size: 15px;
          text-transform: uppercase;
          color: var(--c-primary);
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .wordmark .dot { width: 7px; height: 7px; border-radius: 999px; background: #B7472A; }
        .wordmark-row { display: flex; align-items: center; justify-content: space-between; }
        .theme-toggles { display: flex; align-items: center; gap: 2px; }
        .tema-toggle {
          border: none;
          background: transparent;
          color: var(--c-muted);
          cursor: pointer;
          width: 32px;
          height: 32px;
          border-radius: 999px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .tema-toggle:hover { color: var(--c-light); }

        .tabs {
          margin-top: 18px;
          display: flex;
          background: var(--c-panel);
          border-radius: 999px;
          padding: 4px;
          gap: 4px;
        }
        .tab-btn {
          flex: 1;
          border: none;
          padding: 10px 14px;
          border-radius: 999px;
          font-family: 'IBM Plex Sans', sans-serif;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
          background: transparent;
          color: var(--c-muted);
          transition: all 0.2s ease;
        }
        .tab-btn.active { background: var(--c-primary); color: var(--c-on-light); }

        .ticket {
          margin-top: 22px;
          background: var(--c-on-dark);
          color: var(--c-on-light);
          border-radius: 18px;
          padding: 26px 22px 22px;
          position: relative;
          box-shadow: 0 18px 40px -18px rgba(0,0,0,0.55);
        }
        .ticket::before, .ticket::after {
          content: "";
          position: absolute;
          width: 22px; height: 22px;
          background: var(--c-bg);
          border-radius: 999px;
          top: 50%;
          transform: translateY(-50%);
        }
        .ticket::before { left: -11px; }
        .ticket::after { right: -11px; }
        .perf {
          border-top: 2px dashed rgba(var(--c-on-light-rgb),0.25);
          margin: 18px 0;
        }

        .eyebrow {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.12em;
          text-transform: uppercase;
          color: rgba(var(--c-on-light-rgb),0.55);
        }

        .flap-row { display: flex; gap: 6px; perspective: 400px; }
        .flap-row.lg .flap-shell { width: 58px; height: 78px; }
        .flap-row.lg .flap-face { font-size: 44px; }
        .flap-row.sm .flap-shell { width: 30px; height: 42px; }
        .flap-row.sm .flap-face { font-size: 22px; }

        .flap-shell {
          position: relative;
          background: var(--c-bg);
          border-radius: 6px;
          overflow: hidden;
        }
        .flap-card {
          width: 100%; height: 100%;
          display: flex; align-items: center; justify-content: center;
          transform-style: preserve-3d;
        }
        .flap-face {
          font-family: 'IBM Plex Mono', monospace;
          font-weight: 700;
          color: var(--c-light);
        }
        .flap-card.is-flipping { animation: flipDown 0.26s ease-in-out; }
        @keyframes flipDown {
          0% { transform: rotateX(0deg); }
          50% { transform: rotateX(-90deg); }
          100% { transform: rotateX(0deg); }
        }
        .flap-hinge {
          position: absolute; left: 0; right: 0; top: 50%;
          height: 2px; background: rgba(0,0,0,0.35);
          transform: translateY(-1px);
        }
        @media (prefers-reduced-motion: reduce) {
          .flap-card.is-flipping { animation: none; }
        }

        .cta {
          margin-top: 22px;
          width: 100%;
          border: none;
          border-radius: 14px;
          padding: 15px 18px;
          font-family: 'IBM Plex Sans', sans-serif;
          font-weight: 600;
          font-size: 15px;
          cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 8px;
        }
        .cta.primary { background: var(--c-primary); color: var(--c-on-light); }
        .cta.primary:hover { background: var(--c-primary-hover); }
        .cta.ghost { background: transparent; color: var(--c-muted); border: 1px solid rgba(var(--c-muted-rgb),0.3); margin-top: 12px; }
        .cta.ghost:hover { color: var(--c-light); border-color: rgba(var(--c-light-rgb),0.4); }
        .cta.dark { background: var(--c-panel); color: var(--c-light); }
        .cta.dark:hover { background: var(--c-panel-hover); }
        .cta:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 2px; }
        .cta:disabled { opacity: 0.4; cursor: not-allowed; }

        .status-line {
          display: flex; align-items: center; justify-content: space-between;
          margin-top: 4px;
        }
        .status-label { font-size: 13px; color: rgba(var(--c-on-light-rgb),0.65); font-weight: 500; }
        .status-value { font-family: 'IBM Plex Mono', monospace; font-weight: 600; font-size: 15px; }

        .turn-banner {
          margin-top: 22px;
          background: #B7472A;
          color: var(--c-on-dark);
          border-radius: 14px;
          padding: 16px 18px;
          display: flex; align-items: center; gap: 10px;
          font-weight: 700;
        }
        .turn-banner.pulse { animation: pulseGlow 0.9s ease-in-out 2; }
        @keyframes pulseGlow {
          0%, 100% { box-shadow: 0 0 0 0 rgba(183,71,42,0.0); }
          50% { box-shadow: 0 0 0 10px rgba(183,71,42,0.0), 0 0 24px 4px rgba(183,71,42,0.55); }
        }

        .ticket-title {
          font-family: 'Archivo', sans-serif;
          font-weight: 800;
          font-size: 18px;
          margin-top: 8px;
        }
        .ticket-msg { font-size: 13px; }
        .ticket-msg-sm { font-size: 11.5px; }

        /* Testo grande per il cliente: molte code fisiche (farmacie, uffici)
           hanno un pubblico che fatica a leggere testo piccolo. Ogni regola
           qui ingrandisce la sua controparte normale di circa 1.3-1.4x. */
        .testo-grande .eyebrow { font-size: 14px; }
        .testo-grande .ticket-title { font-size: 24px; }
        .testo-grande .ticket-msg { font-size: 18px; }
        .testo-grande .ticket-msg-sm { font-size: 15px; }
        .testo-grande .status-label { font-size: 18px; }
        .testo-grande .status-value { font-size: 21px; }
        .testo-grande .turn-banner { font-size: 19px; padding: 20px 22px; }
        .testo-grande .turn-banner svg { width: 26px; height: 26px; }
        .testo-grande .cta { font-size: 19px; padding: 19px 22px; }
        .testo-grande .cta svg { width: 20px; height: 20px; }
        .testo-grande .flap-row.lg .flap-shell { width: 74px; height: 100px; }
        .testo-grande .flap-row.lg .flap-face { font-size: 58px; }
        .testo-grande .flap-row.sm .flap-shell { width: 40px; height: 56px; }
        .testo-grande .flap-row.sm .flap-face { font-size: 30px; }
        .testo-grande-toggle svg { flex-shrink: 0; }

        .board-panel {
          margin-top: 22px;
          background: var(--c-panel);
          border-radius: 18px;
          padding: 22px;
        }
        .board-label {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: var(--c-muted);
          margin-bottom: 12px;
        }

        .stat-grid {
          margin-top: 16px;
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 8px;
        }
        .stat-box {
          background: var(--c-bg);
          border-radius: 12px;
          padding: 10px 6px;
          text-align: center;
        }
        .stat-num {
          font-family: 'IBM Plex Mono', monospace;
          font-weight: 700;
          font-size: 18px;
          color: var(--c-primary);
        }
        .stat-lbl {
          font-size: 10.5px;
          color: var(--c-muted);
          margin-top: 2px;
        }

        .op-actions { display: flex; gap: 8px; margin-top: 18px; }
        .op-actions .cta {
          margin-top: 0;
          flex: 1 1 0;
          min-width: 0;
          padding: 12px 8px;
          font-size: 12.5px;
          white-space: normal;
          text-align: center;
          line-height: 1.25;
        }

        .op-actions-circle {
          display: flex;
          align-items: flex-end;
          justify-content: center;
          gap: 18px;
          margin-top: 18px;
        }
        .circle-btn-wrap {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }
        .circle-btn {
          border: none;
          border-radius: 999px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .circle-btn:disabled { opacity: 0.4; cursor: not-allowed; }
        .circle-btn.primary {
          width: 78px;
          height: 78px;
          background: radial-gradient(circle at 35% 30%, var(--c-primary-light), var(--c-primary) 65%, var(--c-primary-dark) 100%);
          box-shadow: 0 8px 18px rgba(var(--c-primary-rgb),0.45), 0 0 0 6px rgba(var(--c-primary-rgb),0.12);
        }
        .circle-btn.secondary {
          width: 54px;
          height: 54px;
          background: transparent;
          border: 2.5px solid currentColor;
        }
        .circle-btn.secondary.teal { color: #5FA9A0; }
        .circle-btn.secondary.red { color: #C96B4A; }
        .circle-btn-label {
          font-size: 11.5px;
          font-weight: 600;
          color: var(--c-muted);
          text-align: center;
        }
        .circle-btn-label.primary { font-size: 13.5px; font-weight: 800; color: var(--c-light); }
        .circle-btn:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 2px; }
        @media (max-width: 360px) {
          .op-actions-circle { gap: 10px; }
          .circle-btn.primary { width: 68px; height: 68px; }
          .circle-btn.secondary { width: 46px; height: 46px; }
        }

        .queue-strip {
          margin-top: 16px;
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
        }
        .queue-chip {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          font-weight: 600;
          background: var(--c-bg);
          color: var(--c-muted);
          border-radius: 8px;
          padding: 5px 9px;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .queue-chip-clickable {
          border: 1px solid rgba(var(--c-primary-rgb),0.4);
          cursor: pointer;
        }
        .queue-chip-clickable:disabled {
          opacity: 0.5;
          cursor: default;
        }

        .field-label {
          display: block;
          font-size: 11.5px;
          font-weight: 600;
          color: var(--c-muted);
          margin: 16px 0 6px;
        }
        .field-input {
          width: 100%;
          background: var(--c-bg);
          border: 1px solid rgba(var(--c-muted-rgb),0.25);
          border-radius: 10px;
          padding: 12px 13px;
          color: var(--c-light);
          font-family: 'IBM Plex Sans', sans-serif;
          font-size: 14px;
          box-sizing: border-box;
        }
        .ticket-field-input {
          width: 100%;
          background: var(--c-on-dark);
          border: 1px solid rgba(var(--c-on-light-rgb),0.2);
          border-radius: 10px;
          padding: 12px 13px;
          color: var(--c-on-light);
          font-family: 'IBM Plex Sans', sans-serif;
          font-size: 14px;
          box-sizing: border-box;
          margin-bottom: 10px;
        }
        .testo-grande .ticket-field-input {
          font-size: 18px;
          padding: 15px 16px;
        }
        .slot-grid { display: flex; flex-wrap: wrap; gap: 7px; justify-content: center; margin-top: 14px; }
        .slot-grid .chip {
          border: 1px solid rgba(var(--c-on-light-rgb),0.25);
          background: transparent;
          color: var(--c-on-light);
        }
        .slot-grid .chip.active { background: var(--c-primary); color: var(--c-on-light); border-color: var(--c-primary); }
        .testo-grande .slot-grid .chip { font-size: 15px; padding: 9px 15px; }
        .field-input::placeholder { color: rgba(var(--c-muted-rgb),0.5); }
        .field-input:focus { outline: none; border-color: var(--c-primary); }

        .chip-row { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 2px; }
        .chip {
          border: 1px solid rgba(var(--c-muted-rgb),0.3);
          background: transparent;
          color: var(--c-muted);
          border-radius: 999px;
          padding: 7px 13px;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
        }
        .chip.active { background: var(--c-primary); color: var(--c-on-light); border-color: var(--c-primary); }

        .url-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: var(--c-bg);
          color: var(--c-primary);
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          font-weight: 600;
          padding: 6px 12px;
          border-radius: 999px;
        }

        .stats-divider {
          border-top: 1px solid rgba(var(--c-muted-rgb),0.15);
          margin: 22px 0 18px;
        }

        .bar-chart {
          margin-top: 16px;
          height: 110px;
          display: flex;
          gap: 6px;
        }
        .bar-chart-y-axis {
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 8.5px;
          color: var(--c-muted);
          text-align: right;
          padding-bottom: 12px;
        }
        .bar-chart-plot {
          flex: 1;
          min-width: 0;
          position: relative;
        }
        .bar-chart-gridlines {
          position: absolute;
          inset: 0;
          bottom: 12px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .bar-chart-gridline {
          border-top: 1px solid rgba(var(--c-muted-rgb),0.14);
        }
        .bar-chart-gridline:last-child {
          border-top: 1px solid rgba(var(--c-muted-rgb),0.22);
        }
        .bar-chart-bars {
          position: relative;
          z-index: 1;
          width: 100%;
          height: 100%;
          display: flex;
          align-items: flex-end;
          gap: 3px;
        }
        .bar-col {
          flex: 1;
          min-width: 0;
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          align-items: center;
          position: relative;
          margin: 0;
          border: none;
          background: transparent;
          padding: 0;
          font: inherit;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
        }
        .bar-col:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 2px; border-radius: 4px; }
        .bar-tooltip {
          position: absolute;
          bottom: calc(100% + 8px);
          left: 50%;
          transform: translateX(-50%);
          z-index: 2;
          background: var(--c-bg);
          border: 1px solid rgba(var(--c-muted-rgb),0.25);
          border-radius: 8px;
          padding: 7px 10px;
          white-space: nowrap;
          box-shadow: 0 8px 18px -6px rgba(0,0,0,0.5);
          text-align: left;
        }
        .bar-tooltip-label {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 9.5px;
          font-weight: 700;
          color: var(--c-light);
          margin-bottom: 3px;
        }
        .bar-tooltip-row {
          display: flex;
          align-items: center;
          gap: 5px;
          font-size: 10.5px;
          color: var(--c-muted);
          line-height: 1.5;
        }
        .bar-tooltip-dot { width: 6px; height: 6px; border-radius: 999px; flex-shrink: 0; }
        .bar-group {
          width: 100%;
          height: 100%;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          gap: 1px;
        }
        .bar {
          flex: 1;
          min-width: 2px;
          max-width: 5px;
          background: var(--c-primary);
          border-radius: 2px 2px 0 0;
          transition: height 0.3s ease;
        }
        .bar-lbl {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 7px;
          color: var(--c-muted);
          margin-top: 5px;
        }
        .bar-chart-legend {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 14px;
          margin-top: 12px;
          font-size: 10.5px;
          color: var(--c-muted);
        }
        .legend-item { display: inline-flex; align-items: center; gap: 5px; }
        .legend-dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }

        .search-box {
          margin-top: 12px;
          display: flex;
          align-items: center;
          gap: 8px;
          background: var(--c-bg);
          border: 1px solid rgba(var(--c-muted-rgb),0.25);
          border-radius: 10px;
          padding: 11px 13px;
          color: var(--c-muted);
        }
        .search-input {
          flex: 1;
          background: transparent;
          border: none;
          color: var(--c-light);
          font-family: 'IBM Plex Sans', sans-serif;
          font-size: 13.5px;
        }
        .search-input:focus { outline: none; }
        .search-input::placeholder { color: rgba(var(--c-muted-rgb),0.5); }

        .admin-list { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
        .admin-card {
          background: var(--c-bg);
          border-radius: 12px;
          padding: 14px;
        }
        .admin-card-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 8px;
        }
        .admin-card-name {
          font-family: 'Archivo', sans-serif;
          font-weight: 800;
          font-size: 14.5px;
        }
        .admin-card-type {
          display: flex; align-items: center; gap: 4px;
          font-size: 11.5px;
          color: var(--c-primary);
          margin-top: 2px;
        }
        .admin-card-row {
          display: flex; align-items: center; gap: 6px;
          font-size: 12px;
          color: var(--c-muted);
          margin-top: 6px;
        }
        .error-box {
          margin-top: 14px;
          background: rgba(183,71,42,0.15);
          border: 1px solid rgba(183,71,42,0.4);
          color: var(--c-light);
          border-radius: 10px;
          padding: 10px 12px;
          font-size: 12.5px;
        }
      `}</style>

      <div className="wrap">
        <div className="wordmark-row">
          <div className="wordmark"><span className="dot" />Prossimo</div>
          <div className="theme-toggles">
            <button
              type="button"
              className="tema-toggle"
              onClick={cambiaModo}
              title={modoChiaro ? "Passa alla modalita' scura" : "Passa alla modalita' chiara"}
              aria-label="Cambia modalita' chiara/scura"
            >
              <Sun size={16} />
            </button>
            <button
              type="button"
              className="tema-toggle"
              onClick={cambiaTema}
              title={temaTeal ? "Passa al verde e oro" : "Passa al teal"}
              aria-label="Cambia schema colori"
            >
              <Palette size={16} />
            </button>
          </div>
        </div>

        {installPrompt && !installNascosto && !arrivatoDaScansione && (
          <div className="install-banner" style={{
            marginTop: 14,
            background: "var(--c-panel)",
            borderRadius: 12,
            padding: "10px 12px",
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}>
            <Download size={16} color="var(--c-primary)" style={{ flexShrink: 0 }} />
            <span style={{ flex: 1, fontSize: 12, color: "var(--c-light)" }}>Installa Prossimo sulla schermata Home</span>
            <button
              className="cta primary"
              style={{ margin: 0, width: "auto", padding: "7px 12px", fontSize: 12, flexShrink: 0 }}
              onClick={installaApp}
            >
              Installa
            </button>
            <button
              onClick={nascondiInstallBanner}
              aria-label="Nascondi"
              style={{
                background: "none",
                border: "none",
                color: "var(--c-muted)",
                cursor: "pointer",
                width: 36,
                height: 36,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {recuperoPassword ? (
          <ImpostaNuovaPassword
            onCompletato={(user) => {
              handleLoginSuccess(user);
              setRecuperoPassword(false);
              setView("operatore");
            }}
          />
        ) : (
        <>
        <div className="app-shell">
        {isLoggedIn && (
        <div className="app-nav">
          <div className="tabs">
            {!isAdmin && (
              <button className={"tab-btn" + (view === "operatore" ? " active" : "")} onClick={() => setView("operatore")}>Operatore</button>
            )}
            {puoCrearNuovaAttivita && (
              <button className={"tab-btn" + (view === "registrazione" ? " active" : "")} onClick={() => { setAttivitaInModifica(null); nuovaRegistrazione(); setView("registrazione"); }}>Crea Attività</button>
            )}
            {isAdmin && (
              <button className={"tab-btn" + (view === "admin" ? " active" : "")} onClick={() => setView("admin")}>Admin</button>
            )}
            {isAdmin && (
              <button className={"tab-btn" + (view === "utenti" ? " active" : "")} onClick={() => setView("utenti")}>Utenti</button>
            )}
            <button className="tab-btn" onClick={handleLogout}>Esci</button>
          </div>

          {(view === "operatore" || view === "statistiche") && (
            <div className="app-nav-extra">
              {isAdmin ? (
                <button className="cta ghost" onClick={() => setView("admin")}>Torna ad Admin</button>
              ) : (
                <button className="cta ghost" onClick={() => { setActiveBusiness(null); setView("operatore"); }}>Le mie attività</button>
              )}
              <button className="cta ghost" onClick={() => setView("statistiche")}>Statistiche</button>
            </div>
          )}
        </div>
        )}

        <div className="app-content">
        {errore && (
          <div className="error-box">{errore}</div>
        )}

        {view === "cliente" ? (
          <div className={testoGrande ? "testo-grande" : undefined}>
          {!activeBusiness ? (
            <div className="board-panel">
              <div className="board-label">Nessuna attivita' selezionata</div>
              <p className="ticket-msg" style={{ color: "var(--c-muted)" }}>
                Scansiona il QR code esposto nel locale per prendere il tuo numero.
              </p>
            </div>
          ) : repartiBusiness.length > 0 && pianoConsentePro && !activeReparto ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name}</div>
              <div className="ticket-title" style={{ marginTop: 10 }}>
                Scegli un servizio
              </div>
              <div className="slot-grid">
                {repartiBusiness.map((r) => (
                  <button key={r.id} type="button" className="chip" onClick={() => selezionaReparto(r)}>
                    {r.nome}
                  </button>
                ))}
              </div>
            </div>
          ) : totemMode && myTicket !== null ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name} — {activeReparto ? activeReparto.nome : "Cassa"}</div>
              <div style={{ marginTop: 14 }}>
                <div className="status-label" style={{ marginBottom: 6 }}>Il tuo numero</div>
                <FlapNumber value={myTicketOggi} size="lg" />
              </div>
              <p className="ticket-msg" style={{ color: "rgba(var(--c-on-light-rgb),0.65)", marginTop: 14 }}>
                Tienilo a mente: verrai chiamato quando arriva il tuo turno.
              </p>
              <button className="cta ghost" disabled style={{ marginTop: 14, opacity: 0.6 }}>
                {totemCooldown > 0 ? `Un momento, prossimo numero tra ${totemCooldown}s` : "Un momento..."}
              </button>
            </div>
          ) : myTicket === null && prenotazione ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name} — Cassa</div>
              <div style={{ margin: "18px 0 6px" }}>
                <CalendarClock size={48} color="var(--c-on-light)" style={{ margin: "0 auto" }} />
              </div>
              <div className="ticket-title">
                Prenotato per le {formatOrarioSlot(prenotazione.slotStart)}
              </div>
              <p className="ticket-msg" style={{ color: "rgba(var(--c-on-light-rgb),0.65)", marginTop: 8 }}>
                A quell'ora ti assegniamo in automatico un numero vero, nella stessa coda di chi si presenta di persona. Puoi anche chiudere questa pagina: basta riaprirla per vedere il tuo numero quando e' pronto.
              </p>
              <button className="cta ghost" onClick={annullaPrenotazioneCliente}>
                <X size={15} /> Annulla prenotazione
              </button>
            </div>
          ) : myTicket === null && mostraSceltaSlot ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name} — Cassa</div>
              <div className="ticket-title" style={{ marginTop: 10 }}>
                Scegli una fascia oraria
              </div>
              <div className="slot-grid">
                {generaSlotDisponibili(activeBusiness, oraCorrente).map((slot) => (
                  <button
                    key={slot.getTime()}
                    type="button"
                    className={"chip" + (slotScelto?.getTime() === slot.getTime() ? " active" : "")}
                    onClick={() => setSlotScelto(slot)}
                  >
                    {formatOrarioSlot(slot)}
                  </button>
                ))}
              </div>
              {generaSlotDisponibili(activeBusiness, oraCorrente).length === 0 && (
                <p className="ticket-msg-sm" style={{ color: "rgba(var(--c-on-light-rgb),0.5)", marginTop: 10 }}>
                  Nessuna fascia oraria disponibile per oggi.
                </p>
              )}
              {slotScelto && (
                <input
                  type="tel"
                  className="ticket-field-input"
                  placeholder="Telefono (facoltativo)"
                  value={telefonoPrenotazione}
                  onChange={(e) => setTelefonoPrenotazione(e.target.value)}
                  style={{ marginTop: 14 }}
                />
              )}
              <button className="cta primary" onClick={confermaPrenotazione} disabled={!slotScelto || prenotandoInCorso}>
                <CalendarClock size={16} /> Conferma prenotazione
              </button>
              <button className="cta ghost" onClick={() => { setMostraSceltaSlot(false); setSlotScelto(null); }}>
                Annulla
              </button>
            </div>
          ) : myTicket === null && statoOrari && !statoOrari.aperta ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name} — Cassa</div>
              <div style={{ margin: "18px 0 6px" }}>
                <Clock size={48} color="var(--c-on-light)" style={{ margin: "0 auto" }} />
              </div>
              <div className="ticket-title">
                Grazie per essere passato/a!
              </div>
              <p className="ticket-msg" style={{ color: "rgba(var(--c-on-light-rgb),0.65)", marginTop: 8 }}>
                Al momento siamo chiusi. {statoOrari.prossimaAperturaLabel}.
              </p>
              <p className="ticket-msg-sm" style={{ color: "rgba(var(--c-on-light-rgb),0.5)", marginTop: 6 }}>
                Orario: {formatOra(statoOrari.apertura)}–{formatOra(statoOrari.chiusura)}
              </p>
            </div>
          ) : myTicket === null ? (
            <div className="ticket" style={{ textAlign: "center" }}>
              <div className="eyebrow">{activeBusiness.name} — {activeReparto ? activeReparto.nome : "Cassa"}</div>
              <div style={{ margin: "18px 0 6px" }}>
                <QrCode size={64} color="var(--c-on-light)" style={{ margin: "0 auto" }} />
              </div>
              <p className="ticket-msg" style={{ color: "rgba(var(--c-on-light-rgb),0.65)", marginTop: 10 }}>
                Tocca il pulsante per prendere il tuo numero.
              </p>
              <button className="cta primary" onClick={totemMode ? prendiNumeroTotem : prendiNumero}>
                Prendi il tuo numero <ArrowRight size={16} />
              </button>
              {!activeReparto && activeBusiness.prenotazioni_abilitato && pianoConsentePro && (
                <button className="cta ghost" onClick={() => setMostraSceltaSlot(true)}>
                  <CalendarClock size={15} /> Prenota una fascia oraria
                </button>
              )}
              {activeReparto && (
                <button className="cta ghost" onClick={cambiaReparto}>
                  <LayoutGrid size={15} /> Cambia servizio
                </button>
              )}
              {totemMode && (
                printerStatus === "non-supportato" ? (
                  <p className="ticket-msg-sm" style={{ color: "rgba(var(--c-on-light-rgb),0.5)", marginTop: 10 }}>
                    Stampantina non disponibile su questo browser (serve Chrome su Android o PC, non su iPhone/iPad).
                  </p>
                ) : printerStatus === "connessa" ? (
                  <p className="ticket-msg-sm" style={{ color: "rgba(var(--c-on-light-rgb),0.5)", marginTop: 10 }}>
                    <Printer size={12} style={{ display: "inline", marginRight: 4, position: "relative", top: -1 }} />
                    Stampantina collegata
                  </p>
                ) : (
                  <button className="cta ghost" onClick={collegaStampantina} style={{ fontSize: 12.5, padding: "6px 10px" }}>
                    <Printer size={13} /> Collega stampantina (facoltativo)
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="ticket">
              <div className="eyebrow">{activeBusiness.name} — {activeReparto ? activeReparto.nome : "Cassa"}</div>
              <div style={{ marginTop: 14 }}>
                <div className="status-label" style={{ marginBottom: 6 }}>Il tuo numero</div>
                <FlapNumber value={myTicketOggi} size="lg" />
              </div>

              <div className="perf" />

              <div className="status-line">
                <span className="status-label">Ora in servizio</span>
                <FlapNumber value={currentOggi} size="sm" />
              </div>
              <div className="status-line" style={{ marginTop: 12 }}>
                <span className="status-label">Persone davanti a te</span>
                <span className="status-value">{position}</span>
              </div>
              <div className="status-line" style={{ marginTop: 8 }}>
                <span className="status-label">Attesa stimata</span>
                <span className="status-value">~{position * avgWaitStimata} min</span>
              </div>

              {isMyTurn && (
                <div className={"turn-banner" + (pulse ? " pulse" : "")}>
                  <Bell size={20} />
                  È il tuo turno — vai alla cassa
                </div>
              )}
              {isNext && !isMyTurn && (
                <div className="turn-banner" style={{ background: "var(--c-primary)", color: "var(--c-on-light)" }}>
                  <Clock size={20} />
                  Preparati, tocca a te tra poco
                </div>
              )}
		{giaServito && (
                <div className="turn-banner" style={{ background: "var(--c-panel)", color: "var(--c-light)" }}>
                  <CheckCircle2 size={20} />
                  Grazie per essere stato da noi
                </div>
              )}
              {giaServito && activeBusiness.feedback_abilitato && pianoConsentePro && !feedbackGiaLasciato && (
                <div style={{ marginTop: 12, textAlign: "center" }}>
                  <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Com'è andata?</p>
                  <div style={{ display: "flex", justifyContent: "center", gap: 2 }}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-label={`${n} stelle`}
                        onClick={() => setFeedbackBozza({ ticket: myTicket, valutazione: n, commento: feedbackCommento })}
                        style={{ background: "none", border: "none", padding: 4, cursor: "pointer" }}
                      >
                        <Star size={28} color="var(--c-primary)" fill={feedbackValutazione && n <= feedbackValutazione ? "var(--c-primary)" : "none"} />
                      </button>
                    ))}
                  </div>
                  {feedbackValutazione && feedbackValutazione <= 3 && (
                    <textarea
                      className="ticket-field-input"
                      style={{ marginTop: 10, minHeight: 60, resize: "vertical" }}
                      placeholder="Cosa possiamo migliorare? (opzionale, resta privato)"
                      value={feedbackCommento}
                      onChange={(e) => setFeedbackBozza({ ticket: myTicket, valutazione: feedbackValutazione, commento: e.target.value })}
                    />
                  )}
                  {feedbackValutazione && (
                    <button className="cta dark" style={{ marginTop: 10 }} onClick={inviaFeedback}>
                      Invia
                    </button>
                  )}
                </div>
              )}
              {feedbackGiaLasciato && (
                feedbackValutazione >= 4 && activeBusiness.google_review_url ? (
                  <div style={{ marginTop: 12, textAlign: "center" }}>
                    <p style={{ fontSize: 13, marginBottom: 10 }}>Grazie! Ti va di lasciarci una recensione anche su Google?</p>
                    <a
                      className="cta dark"
                      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, textDecoration: "none" }}
                      href={activeBusiness.google_review_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Star size={15} /> Lascia una recensione su Google
                    </a>
                  </div>
                ) : (
                  <p style={{ fontSize: 12.5, color: "var(--c-muted)", marginTop: 12, textAlign: "center" }}>
                    Grazie per il tuo feedback!
                  </p>
                )
              )}
              {!giaServito && !notificheClienteAttive && (
                <button className="cta ghost" onClick={attivaNotificheCliente}>
                  <Bell size={15} /> Avvisami quando manca poco
                </button>
              )}
              {!giaServito && !activeReparto && (activeBusiness.sms_abilitato || activeBusiness.whatsapp_abilitato) && (smsAttivo || pianoConsenteBusiness) && (
                smsAttivo ? (
                  <p className="ticket-msg-sm" style={{ color: "rgba(var(--c-on-light-rgb),0.65)", marginTop: 12, textAlign: "center" }}>
                    <MessageSquare size={13} style={{ display: "inline", marginRight: 4, position: "relative", top: -1 }} />
                    Ti avviseremo via {canaleTesto === "whatsapp" ? "WhatsApp" : "SMS"} al {telefonoSms}
                  </p>
                ) : (
                  <div style={{ marginTop: 12 }}>
                    <input
                      type="tel"
                      className="ticket-field-input"
                      placeholder="Es. +39 333 1234567"
                      value={telefonoSms}
                      onChange={(e) => setTelefonoSms(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                      {activeBusiness.sms_abilitato && (
                        <button className="cta ghost" style={{ flex: 1, minWidth: 0 }} onClick={() => attivaSmsCliente("sms")}>
                          <MessageSquare size={15} /> Via SMS
                        </button>
                      )}
                      {activeBusiness.whatsapp_abilitato && (
                        <button className="cta ghost" style={{ flex: 1, minWidth: 0 }} onClick={() => attivaSmsCliente("whatsapp")}>
                          <MessageSquare size={15} /> Via WhatsApp
                        </button>
                      )}
                    </div>
                  </div>
                )
              )}
              <button className="cta ghost" onClick={annulla}>
                <X size={15} /> Annulla prenotazione
              </button>
              {activeReparto && (
                <button className="cta ghost" onClick={cambiaReparto}>
                  <LayoutGrid size={15} /> Cambia servizio
                </button>
              )}
            </div>
          )}
          {activeBusiness && (
            <button className="cta ghost testo-grande-toggle" onClick={attivaTestoGrande}>
              <Type size={15} /> {testoGrande ? "Testo normale" : "Testo grande"}
            </button>
          )}
          </div>
         ) : view === "operatore" ? (
          !isLoggedIn ? (
            <Login onLoginSuccess={handleLoginSuccess} />
          ) : !activeBusiness ? (
            <div className="board-panel">
              <div className="board-label">Le tue attivita'</div>
              {mieAttivitaList.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--c-muted)" }}>
                  Non hai ancora nessuna attivita'. Vai su "Crea Attività" per crearne una, oppure inserisci un codice invito qui sotto.
                </p>
              ) : (
                <div className="admin-list">
                  {mieAttivitaList.map((b) => (
                    <div className="admin-card" key={b.id}>
                      <div className="admin-card-top">
                        <div style={{ minWidth: 0 }}>
                          <div className="admin-card-name">{b.name}</div>
                          <div className="admin-card-type"><Tag size={11} /> {b.type}</div>
                        </div>
                        <span className="queue-chip">{b.ruolo === "proprietario" ? `#${Math.max((b.last_issued ?? 0) - (b.current ?? 0), 0)} in coda` : "Gestita per conto di"}</span>
                      </div>

                      {attivitaDaInvitare === b.id && b.ruolo === "proprietario" && (
                        <div style={{ marginTop: 10, padding: 10, background: "var(--c-bg)", borderRadius: 10 }}>
                          <div style={{ fontSize: 11, color: "var(--c-muted)", marginBottom: 6 }}>Codice invito operatore</div>
                          <div className="url-chip">{b.invite_code}</div>
                          <button
                            className="cta ghost"
                            style={{ fontSize: 12, padding: "6px 10px", marginTop: 8 }}
                            onClick={() => handleCondividiInvito(b)}
                          >
                            Condividi link invito
                          </button>

                          <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid rgba(var(--c-muted-rgb),0.15)" }}>
                            <div style={{ fontSize: 11, color: "var(--c-muted)", marginBottom: 6 }}>Staff attuale</div>
                            {staffList.length === 0 ? (
                              <p style={{ fontSize: 12, color: "var(--c-muted)" }}>Nessun operatore invitato per ora.</p>
                            ) : (
                              staffList.map((s) => (
                                <div key={s.user_id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 0" }}>
                                  <span style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.email}</span>
                                  <button
                                    className="cta ghost"
                                    style={{ margin: 0, width: "auto", padding: "9px 12px", fontSize: 11.5, color: "#B7472A", borderColor: "rgba(183,71,42,0.4)", flexShrink: 0 }}
                                    onClick={() => handleRimuoviStaff(b.id, s.user_id)}
                                  >
                                    Rimuovi
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}

                      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                        <button className="cta dark" style={{ flex: 1, minWidth: 0 }} onClick={() => { selezionaAttivita(b); setView("operatore"); }}>
                          Gestisci
                        </button>
                        {b.ruolo === "proprietario" && (
                          <button className="cta dark" style={{ flex: 1, minWidth: 0 }} onClick={() => avviaModifica(b, "operatore")}>
                            Modifica
                          </button>
                        )}
                      </div>
                      {b.ruolo === "proprietario" && (
                        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                          {(b.piano || "gratis") !== "gratis" && (
                            <button
                              className="cta dark"
                              style={{ flex: 1, minWidth: 0 }}
                              onClick={() => apriPannelloStaff(b)}
                            >
                              Staff
                            </button>
                          )}
                          <button className="cta" style={{ flex: 1, minWidth: 0, background: "#C0392B", color: "var(--c-on-dark)", border: "none" }} onClick={() => handleElimina(b)}>
                            Elimina
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 18, paddingTop: 16, borderTop: "1px solid rgba(var(--c-light-rgb),0.12)" }}>
                <label className="field-label" style={{ marginTop: 0 }}>Hai un codice invito?</label>
                <form onSubmit={handleUnisciAttivita} style={{ display: "flex", gap: 8 }}>
                  <input
                    className="field-input"
                    placeholder="Codice invito"
                    value={codiceInvito}
                    onChange={(e) => setCodiceInvito(e.target.value)}
                  />
                  <button
                    className="cta dark"
                    type="submit"
                    disabled={invitoInCorso || !codiceInvito.trim()}
                    style={{ marginTop: 0, width: "auto", padding: "0 16px", flexShrink: 0 }}
                  >
                    {invitoInCorso ? "..." : "Entra"}
                  </button>
                </form>
                {erroreInvito && <p style={{ color: "#B7472A", fontSize: 12, marginTop: 6 }}>{erroreInvito}</p>}
              </div>
            </div>
          ) : (
            <div className="board-panel">
              <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid rgba(var(--c-light-rgb),0.12)" }}>
                <QRCodeSVG
                  value={`${window.location.origin}/coda/${activeBusiness.slug}`}
                  size={64}
                  bgColor="var(--c-on-dark)"
                  fgColor="var(--c-on-light)"
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11.5, color: "var(--c-muted)", marginBottom: 6 }}>QR della tua coda</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="cta ghost" style={{ fontSize: 12.5, padding: "6px 10px" }} onClick={() => condividiQrPdf(activeBusiness)}>
                      Condividi link
                    </button>
                    <button className="cta ghost" style={{ fontSize: 12.5, padding: "6px 10px" }} onClick={() => apriQrPdf(activeBusiness)}>
                      <Printer size={13} /> Stampa QR
                    </button>
                    <button
                      className="cta ghost"
                      style={{ fontSize: 12.5, padding: "6px 10px" }}
                      onClick={() => window.open(`${window.location.origin}/coda/${activeBusiness.slug}?totem=1`, "_blank")}
                      title="Apri su un tablet/telefono da lasciare in negozio: chi non ha lo smartphone prende il numero toccando lo schermo"
                    >
                      <Monitor size={13} /> Modalità totem
                    </button>
                  </div>
                </div>
              </div>
              {repartiBusiness.length > 0 && pianoConsentePro && (
                <div className="chip-row" style={{ marginBottom: 16 }}>
                  {repartiBusiness.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={"chip" + (activeReparto?.id === r.id ? " active" : "")}
                      onClick={() => setActiveReparto(r)}
                    >
                      {r.nome}
                    </button>
                  ))}
                </div>
              )}

              {repartiBusiness.length > 0 && pianoConsentePro && !activeReparto ? (
                <p style={{ fontSize: 13, color: "var(--c-muted)" }}>
                  Scegli un reparto qui sopra per iniziare a gestirlo.
                </p>
              ) : (
                <>
                  <div className="board-label">
                    {activeBusiness.name} — {activeReparto ? activeReparto.nome : "Ora in servizio"}
                  </div>
                  <FlapNumber value={currentOggi} size="lg" />

                  {!activeReparto && activeBusiness.chiamata_prioritaria != null && (
                    <div className="turn-banner" style={{ background: "var(--c-primary)", color: "var(--c-on-light)", flexDirection: "column", alignItems: "stretch", gap: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <Bell size={20} />
                        Chiamata prioritaria: #{activeBusiness.chiamata_prioritaria - baselineOggi}
                      </div>
                      <div className="op-actions">
                        <button className="cta dark" onClick={confermaPrioritarioServito}>
                          <CheckCircle2 size={16} /> Servito
                        </button>
                        <button className="cta" style={{ margin: 0, background: "transparent", color: "var(--c-on-light)", border: "1px solid rgba(var(--c-on-light-rgb),0.35)" }} onClick={annullaChiamataPrioritaria}>
                          <X size={16} /> Annulla
                        </button>
                      </div>
                    </div>
                  )}

                  {allertaCodaLunga && (
                    <div className="turn-banner" style={{ background: "#B7472A", color: "var(--c-on-dark)" }}>
                      <AlertTriangle size={20} />
                      <div>
                        Coda lunga:{" "}
                        {sogliaCodaSuperata && `${inCoda} persone in coda (soglia: ${activeBusiness.soglia_coda})`}
                        {sogliaCodaSuperata && sogliaAttesaSuperata && " · "}
                        {sogliaAttesaSuperata && `attesa stimata ~${attesaStimataCoda} min (soglia: ${activeBusiness.soglia_attesa} min)`}
                      </div>
                    </div>
                  )}

                  {(activeBusiness.soglia_coda != null || activeBusiness.soglia_attesa != null) && !notificheAttive && (
                    <button className="cta ghost" style={{ fontSize: 12, padding: "8px 10px" }} onClick={attivaNotificheBrowser}>
                      <Bell size={13} /> Attiva notifiche browser per la coda lunga
                    </button>
                  )}

                  <div className="op-actions-circle">
                    <div className="circle-btn-wrap">
                      <button className="circle-btn secondary teal" onClick={richiama} disabled={current === 0} title="Torna al numero precedente" aria-label="Richiama">
                        <RotateCcw size={20} />
                      </button>
                      <span className="circle-btn-label">Richiama</span>
                    </div>
                    <div className="circle-btn-wrap">
                      <button className="circle-btn primary" onClick={avanti} disabled={inCoda === 0} aria-label="Avanti">
                        <ArrowRight size={26} />
                      </button>
                      <span className="circle-btn-label primary">Avanti</span>
                    </div>
                    <div className="circle-btn-wrap">
                      <button className="circle-btn secondary red" onClick={nonPresente} disabled={inCoda === 0} title="Il cliente non si e' presentato" aria-label="Assente">
                        <SkipForward size={20} />
                      </button>
                      <span className="circle-btn-label">Assente</span>
                    </div>
                  </div>

                  {!activeReparto && (
                    <>
                      <div className="stat-grid">
                        <div className="stat-box">
                          <div className="stat-num">{inCoda}</div>
                          <div className="stat-lbl">In coda</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-num">{servedToday}</div>
                          <div className="stat-lbl">Serviti oggi</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-num">{avgWaitToday}m</div>
                          <div className="stat-lbl">Attesa media</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-num" style={{ color: "#B7472A" }}>{skippedToday}</div>
                          <div className="stat-lbl">Non presenti ({percentualeNonPresenti(servedToday, skippedToday)}%)</div>
                        </div>
                      </div>
                      <div className="stats-divider" style={{ marginTop: 18 }} />
                    </>
                  )}

                  <div className="board-label" style={activeReparto ? { marginTop: 18 } : undefined}>In attesa</div>
                  <div className="queue-strip">
                    {Array.from({ length: inCoda }).map((_, i) => (
                      <button
                        type="button"
                        className="queue-chip queue-chip-clickable"
                        key={i}
                        disabled={!!activeReparto || activeBusiness.chiamata_prioritaria != null || !pianoConsentePro}
                        onClick={() => richiediPrioritario(current + i + 1, currentOggi + i + 1)}
                        title={activeReparto ? undefined : pianoConsentePro ? "Chiama con priorita', fuori ordine" : "Disponibile dal piano Pro"}
                      >
                        #{currentOggi + i + 1}
                      </button>
                    ))}
                    {inCoda === 0 && <span style={{ fontSize: 13, color: "var(--c-muted)" }}>Nessuno in coda al momento.</span>}
                  </div>
                  {!activeReparto && inCoda > 0 && pianoConsentePro && (
                    <p style={{ fontSize: 11, color: "var(--c-muted)", marginTop: 6 }}>
                      Tocca un numero per chiamarlo subito con priorita', fuori ordine.
                    </p>
                  )}

                </>
              )}
            </div>
          )
        ) : view === "admin" ? (
          !isAdmin ? (
            <Login onLoginSuccess={handleLoginSuccess} />
          ) : (
          <div className="board-panel">
            <div className="search-box">
              <Search size={15} />
              <input
                className="search-input"
                placeholder="Cerca per nome, indirizzo, tipo..."
                value={adminSearch}
                onChange={(e) => setAdminSearch(e.target.value)}
              />
            </div>

            <div className="board-label" style={{ marginTop: 16 }}>
              {businesses.length} attivita' trovate
            </div>

            <div className="admin-list">
              {businesses.map((b) => (
                <div className="admin-card" key={b.id}>
                  <div className="admin-card-top">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-card-name">{b.name}</div>
                      <div className="admin-card-type"><Tag size={11} /> {b.type}</div>
                    </div>
                    <span className="queue-chip">#{Math.max((b.last_issued ?? 0) - (b.current ?? 0), 0)} in coda</span>
                  </div>
                  <div className="admin-card-row"><MapPin size={12} /> {b.address || "—"}</div>
                  <div className="admin-card-row"><Link2 size={12} /> tuapp.it/coda/{b.slug}</div>
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button className="cta dark" style={{ flex: 1, minWidth: 0 }} onClick={() => { selezionaAttivita(b); setView("operatore"); }}>
                      Gestisci
                    </button>
                    <button className="cta dark" style={{ flex: 1, minWidth: 0, opacity: 0.75 }} onClick={() => { selezionaAttivita(b); setView("statistiche"); }}>
                      Statistiche
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button className="cta dark" style={{ flex: 1, minWidth: 0 }} onClick={() => avviaModifica(b, "admin")}>
                      Modifica
                    </button>
                    <button className="cta" style={{ flex: 1, minWidth: 0, background: "#C0392B", color: "var(--c-on-dark)", border: "none" }} onClick={() => handleElimina(b)}>
                      Elimina
                    </button>
                  </div>
                </div>
              ))}
              {businesses.length === 0 && (
                <p style={{ fontSize: 13, color: "var(--c-muted)", textAlign: "center", marginTop: 20 }}>
                  Nessuna attivita' corrisponde alla ricerca.
                </p>
              )}
            </div>
          </div>
          )
        ) : view === "utenti" ? (
          !isAdmin ? (
            <Login onLoginSuccess={handleLoginSuccess} />
          ) : (
          <div className="board-panel">
            <div className="search-box">
              <Search size={15} />
              <input
                className="search-input"
                placeholder="Cerca per email..."
                value={utentiSearch}
                onChange={(e) => setUtentiSearch(e.target.value)}
              />
            </div>

            <div className="board-label" style={{ marginTop: 16 }}>
              <Users size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />
              {utenti.length} utenti registrati
            </div>

            <div className="admin-list">
              {utenti.map((u) => (
                <div className="admin-card" key={u.id}>
                  <div className="admin-card-top">
                    <div style={{ minWidth: 0 }}>
                      <div className="admin-card-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        <Mail size={12} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />
                        {u.email}
                      </div>
                      <div className="admin-card-type"><Building2 size={11} /> {u.attivita_possedute} attivita' possedute</div>
                    </div>
                    {u.ruolo === "admin" && (
                      <span className="queue-chip"><ShieldCheck size={11} style={{ display: "inline", marginRight: 4, position: "relative", top: -1 }} />Admin</span>
                    )}
                  </div>
                  <div className="admin-card-row"><Clock size={12} /> Registrato il {formatData(u.creato_il)}</div>
                  <div className="admin-card-row">
                    <Clock size={12} /> Ultimo accesso: {u.ultimo_accesso ? formatData(u.ultimo_accesso) : "mai"}
                  </div>
                  <div className="admin-card-row">
                    {u.email_confermata ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                    Email {u.email_confermata ? "confermata" : "non confermata"}
                  </div>
                  {(attivitaPerProprietario[u.id] || []).map((b) => (
                    <div key={b.id} style={{ marginTop: 10, padding: 10, background: "var(--c-panel)", borderRadius: 10 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>{b.name}</div>
                      <div style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: 4, display: "flex", alignItems: "center", gap: 5 }}>
                        <Clock size={11} /> {formatOra(b.ora_apertura ?? 9)}–{formatOra(b.ora_chiusura ?? 20)} · {formatGiorniApertura(b.giorni_apertura)}
                      </div>
                      <button
                        className="cta ghost"
                        style={{ margin: 0, marginTop: 8, width: "auto", padding: "7px 10px", fontSize: 11.5 }}
                        onClick={() => avviaModifica(b, "utenti")}
                      >
                        Modifica orari
                      </button>
                    </div>
                  ))}
                  {u.id === currentUser?.id ? (
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: 10 }}>Il tuo account</p>
                  ) : (
                    <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                      <button className="cta dark" style={{ flex: 1, minWidth: 0 }} onClick={() => handleModificaEmailUtente(u)}>
                        Modifica email
                      </button>
                      <button className="cta" style={{ flex: 1, minWidth: 0, background: "#C0392B", color: "var(--c-on-dark)", border: "none" }} onClick={() => handleEliminaUtente(u)}>
                        Elimina
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {utenti.length === 0 && (
                <p style={{ fontSize: 13, color: "var(--c-muted)", textAlign: "center", marginTop: 20 }}>
                  Nessun utente corrisponde alla ricerca.
                </p>
              )}
            </div>
          </div>
          )
        ) : !isLoggedIn ? (
          <Login onLoginSuccess={handleLoginSuccess} />
        ) : view === "statistiche" ? (
          <div className="board-panel">
            <div className="board-label"><BarChart3 size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />
              {activeBusiness ? activeBusiness.name : "Statistiche"}
            </div>
            {!activeBusiness ? (
              <p style={{ fontSize: 13, color: "var(--c-muted)", marginTop: 10 }}>
                Seleziona un'attivita' da "Le mie attivita'" per vederne le statistiche.
              </p>
            ) : (
              <>
                <div className="tabs" style={{ marginTop: 12 }}>
                  <button className={"tab-btn" + (statsPeriodPage === "giorno" ? " active" : "")} onClick={() => cambiaPeriodoStatistiche("giorno")}>Giorno</button>
                  <button className={"tab-btn" + (statsPeriodPage === "settimana" ? " active" : "")} onClick={() => cambiaPeriodoStatistiche("settimana")}>Settimana</button>
                  <button className={"tab-btn" + (statsPeriodPage === "mese" ? " active" : "")} onClick={() => cambiaPeriodoStatistiche("mese")}>Mese</button>
                  <button className={"tab-btn" + (statsPeriodPage === "anno" ? " active" : "")} onClick={() => cambiaPeriodoStatistiche("anno")}>Anno</button>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 14 }}>
                  <button
                    className="cta dark"
                    style={{ margin: 0, width: "auto", padding: "8px 10px" }}
                    onClick={() => setStatsOffset((o) => o - 1)}
                    disabled={statsOffsetMinimo !== null && statsOffset <= statsOffsetMinimo}
                    aria-label="Periodo precedente"
                    title={statsOffsetMinimo !== null && statsOffset <= statsOffsetMinimo ? `Il tuo piano mostra al massimo ${profonditaStatisticheMesi} mesi di storico` : undefined}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span style={{ fontSize: 12.5, color: "var(--c-muted)", fontWeight: 600 }}>
                    {etichettaPeriodo(statsPeriodPage, statsOffset)}
                  </span>
                  <button
                    className="cta dark"
                    style={{ margin: 0, width: "auto", padding: "8px 10px" }}
                    onClick={() => setStatsOffset((o) => Math.min(o + 1, 0))}
                    disabled={statsOffset === 0}
                    aria-label="Periodo successivo"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>

                {puoEsportareStatistiche ? (
                  <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                    <button
                      className="cta dark"
                      style={{ margin: 0, flex: 1, minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 12.5 }}
                      onClick={() => esportaCsv(activeBusiness, statsPeriodPage, etichettaPeriodo(statsPeriodPage, statsOffset), statsData, andamentoStats)}
                    >
                      <FileSpreadsheet size={14} /> Esporta Excel
                    </button>
                    <button
                      className="cta dark"
                      style={{ margin: 0, flex: 1, minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 12.5 }}
                      onClick={() => esportaPdf(activeBusiness, statsPeriodPage, etichettaPeriodo(statsPeriodPage, statsOffset), statsData, andamentoStats)}
                    >
                      <FileText size={14} /> Esporta PDF
                    </button>
                  </div>
                ) : (
                  <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: 14 }}>
                    Export Excel/PDF non incluso nel piano Gratis — attivalo separatamente (+€5/mese) o passa a Pro dalla scheda "Il mio piano".
                  </p>
                )}

                <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", marginTop: 14 }}>
                  <div className="stat-box">
                    <div className="stat-num">{statsData.serviti}</div>
                    <div className="stat-lbl">Serviti</div>
                    <Trend attuale={statsData.serviti} precedente={statsDataPrecedente.serviti} />
                  </div>
                  <div className="stat-box">
                    <div className="stat-num">{statsData.attesaMedia}m</div>
                    <div className="stat-lbl">Attesa media</div>
                    <Trend attuale={statsData.attesaMedia} precedente={statsDataPrecedente.attesaMedia} invertito />
                  </div>
                  <div className="stat-box">
                    <div className="stat-num" style={{ color: "#B7472A" }}>{statsData.nonPresentati}</div>
                    <div className="stat-lbl">Non presentati ({percentualeNonPresenti(statsData.serviti, statsData.nonPresentati)}%)</div>
                    <Trend attuale={statsData.nonPresentati} precedente={statsDataPrecedente.nonPresentati} invertito />
                  </div>
                </div>

                <div className="stats-charts-row">
                  <div>
                    <div className="board-label" style={{ marginTop: 4 }}>Persone</div>
                    <MiniBarChart
                      labels={andamentoStats.labels}
                      chiusi={giorniChiusiSettimana}
                      series={[
                        { name: "Serviti", data: andamentoStats.serviti, color: "var(--c-primary)" },
                        { name: "Non presentati", data: andamentoStats.nonPresentati, color: "#B7472A" },
                      ]}
                    />
                    <p style={{ fontSize: 11, color: "var(--c-muted)", marginTop: 10, textAlign: "center" }}>
                      Per fascia del periodo selezionato
                    </p>
                  </div>

                  <div className="stats-chart-wait">
                    <div className="board-label">Attesa media (min)</div>
                    <MiniBarChart
                      labels={andamentoStats.labels}
                      chiusi={giorniChiusiSettimana}
                      series={[
                        { name: "Attesa media (min)", data: andamentoStats.attesaMedia, color: "#5C87A6" },
                      ]}
                    />
                    <p style={{ fontSize: 11, color: "var(--c-muted)", marginTop: 10, textAlign: "center" }}>
                      Per fascia del periodo selezionato
                    </p>
                  </div>
                </div>

                <div className="stats-divider" />

                <div className="board-label">Per operatore</div>
                {statsPerOperatore.length === 0 ? (
                  <p style={{ fontSize: 12.5, color: "var(--c-muted)" }}>Nessun ticket gestito in questo periodo.</p>
                ) : (
                  <div className="admin-list">
                    {statsPerOperatore.map((op) => (
                      <div className="admin-card" key={op.user_id} style={{ padding: 12 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{op.email}</div>
                        <div style={{ fontSize: 12, color: "var(--c-muted)", marginTop: 4 }}>
                          {op.serviti} serviti · {op.non_presentati} non presentati ({percentualeNonPresenti(op.serviti, op.non_presentati)}%)
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="stats-divider" />

                <div className="board-label"><Star size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />Feedback clienti</div>
                {statsFeedback.conteggio === 0 ? (
                  <p style={{ fontSize: 12.5, color: "var(--c-muted)" }}>Nessun feedback in questo periodo.</p>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                      <div style={{ display: "flex" }}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star key={n} size={16} color="var(--c-primary)" fill={n <= Math.round(statsFeedback.media) ? "var(--c-primary)" : "none"} />
                        ))}
                      </div>
                      <span style={{ fontSize: 12.5, color: "var(--c-muted)" }}>
                        {statsFeedback.media.toFixed(1)} su 5 ({statsFeedback.conteggio} {statsFeedback.conteggio === 1 ? "valutazione" : "valutazioni"})
                      </span>
                    </div>
                    {statsFeedback.commenti.length > 0 && (
                      <div className="admin-list" style={{ marginTop: 10 }}>
                        {statsFeedback.commenti.map((f, i) => (
                          <div className="admin-card" key={i} style={{ padding: 12 }}>
                            <div style={{ display: "flex", gap: 2 }}>
                              {[1, 2, 3, 4, 5].map((n) => (
                                <Star key={n} size={12} color="var(--c-primary)" fill={n <= f.valutazione ? "var(--c-primary)" : "none"} />
                              ))}
                            </div>
                            <div style={{ fontSize: 12.5, marginTop: 6 }}>{f.commento}</div>
                            <div style={{ fontSize: 11, color: "var(--c-muted)", marginTop: 4 }}>{formatData(f.created_at)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="board-panel">
            {!registered ? (
              <>
                <div className="board-label"><Building2 size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />{attivitaInModifica ? "Modifica attivita'" : "Registra la tua attivita'"}</div>

                <label className="field-label">Nome attivita'</label>
                <input
                  className="field-input"
                  placeholder="Es. Pizzeria Da Mario"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                />

                <label className="field-label">Indirizzo</label>
                <input
                  className="field-input"
                  placeholder="Es. Via Roma 12, Milano"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                />

                <label className="field-label">Tipo di attivita'</label>
                <div className="chip-row">
                  {["Pizzeria", "Bar", "Ristorante", "Farmacia", "Ufficio"].map((t) => (
                    <button
                      key={t}
                      className={"chip" + (formType === t ? " active" : "")}
                      onClick={() => setFormType(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <label className="field-label">Orario di lavoro</label>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <select
                    className="field-input"
                    value={formOraApertura}
                    onChange={(e) => setFormOraApertura(Number(e.target.value))}
                  >
                    {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                      <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                    ))}
                  </select>
                  <span style={{ color: "var(--c-muted)", fontSize: 13 }}>—</span>
                  <select
                    className="field-input"
                    value={formOraChiusura}
                    onChange={(e) => setFormOraChiusura(Number(e.target.value))}
                  >
                    {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                      <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                    ))}
                  </select>
                </div>

                <label className="field-label">Giorni di apertura</label>
                <div className="chip-row">
                  {GIORNI_SETTIMANA.map((g) => (
                    <button
                      key={g.jsDay}
                      className={"chip" + (formGiorniApertura.includes(g.jsDay) ? " active" : "")}
                      onClick={() => toggleGiornoApertura(g.jsDay)}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>

                <label className="field-label">Avviso coda lunga (opzionale)</label>
                <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                  Se superata, nel pannello operatore compare un avviso. Lascia vuoto per disattivare.
                </p>
                <div style={{ display: "flex", gap: 10 }}>
                  <div style={{ flex: 1 }}>
                    <input
                      type="number"
                      min="1"
                      className="field-input"
                      placeholder="Persone in coda"
                      value={formSogliaCoda}
                      onChange={(e) => setFormSogliaCoda(e.target.value)}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <input
                      type="number"
                      min="1"
                      className="field-input"
                      placeholder="Minuti di attesa"
                      value={formSogliaAttesa}
                      onChange={(e) => setFormSogliaAttesa(e.target.value)}
                    />
                  </div>
                </div>

                <label className="field-label"><Monitor size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Schermo per i clienti</label>
                <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                  Una pagina pubblica da aprire su uno schermo in negozio: mostra chi si sta servendo, quante persone sono in coda e l'attesa media.
                </p>
                <div className="chip-row">
                  <button type="button" className={"chip" + (formSchermoAbilitato ? " active" : "")} onClick={() => setFormSchermoAbilitato(true)}>Attivo</button>
                  <button type="button" className={"chip" + (!formSchermoAbilitato ? " active" : "")} onClick={() => setFormSchermoAbilitato(false)}>Disattivato</button>
                </div>
                {attivitaInModifica && formSchermoAbilitato && (
                  <>
                    <div className="url-chip" style={{ marginTop: 10 }}>
                      <Link2 size={13} />
                      tuapp.it/schermo/{attivitaInModifica.slug}
                    </div>
                    <button
                      type="button"
                      className="cta ghost"
                      style={{ fontSize: 12.5, padding: "6px 10px", marginTop: 8 }}
                      onClick={() => {
                        const url = `${window.location.origin}/schermo/${attivitaInModifica.slug}`;
                        navigator.clipboard.writeText(url);
                        alert("Link schermo copiato negli appunti!");
                      }}
                    >
                      Copia link schermo
                    </button>
                  </>
                )}
                {formSchermoAbilitato && repartiInModifica.length > 0 && (
                  <p style={{ fontSize: 11.5, color: "var(--c-primary)", marginTop: 8 }}>
                    Con i reparti attivi lo schermo mostra ancora il numero dell'attivita' nel suo insieme, non aggiornato dai reparti: per ora resta fermo. Aggiornamento per reparto in arrivo.
                  </p>
                )}

                {formPianoConsenteBusiness ? (
                  <>
                    <label className="field-label"><MessageSquare size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Avviso via SMS ai clienti</label>
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                      In alternativa alla notifica push, i clienti potranno lasciare un numero di telefono per essere avvisati via SMS. Richiede un provider SMS a pagamento gia' configurato (costo per messaggio inviato) — attivalo solo dopo aver completato quella configurazione.
                    </p>
                    <div className="chip-row">
                      <button type="button" className={"chip" + (formSmsAbilitato ? " active" : "")} onClick={() => setFormSmsAbilitato(true)}>Attivo</button>
                      <button type="button" className={"chip" + (!formSmsAbilitato ? " active" : "")} onClick={() => setFormSmsAbilitato(false)}>Disattivato</button>
                    </div>

                    <label className="field-label"><MessageSquare size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Avviso via WhatsApp ai clienti</label>
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                      Come l'SMS, ma su WhatsApp — di solito piu' economico e con piu' probabilita' di essere letto. Richiede un WhatsApp Sender configurato su Twilio: finche' e' in fase di test (Sandbox), riceve i messaggi solo chi si e' "unito" al Sandbox da telefono, non un cliente qualsiasi — attivalo per i clienti veri solo dopo aver completato la verifica.
                    </p>
                    <div className="chip-row">
                      <button type="button" className={"chip" + (formWhatsappAbilitato ? " active" : "")} onClick={() => setFormWhatsappAbilitato(true)}>Attivo</button>
                      <button type="button" className={"chip" + (!formWhatsappAbilitato ? " active" : "")} onClick={() => setFormWhatsappAbilitato(false)}>Disattivato</button>
                    </div>
                  </>
                ) : (
                  <p style={{ fontSize: 11.5, color: "var(--c-muted)" }}>
                    Avviso via SMS/WhatsApp ai clienti disponibile dal piano Business.
                  </p>
                )}

                {formPianoConsentePro ? (
                  <>
                    <label className="field-label"><Clock size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Prenotazione fascia oraria</label>
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                      I clienti potranno prenotare un orario piu' tardi nella stessa giornata invece di dover scansionare il QR sul posto: al momento prenotato ricevono in automatico un numero vero, nella stessa coda di chi si presenta di persona.
                    </p>
                    <div className="chip-row">
                      <button type="button" className={"chip" + (formPrenotazioniAbilitato ? " active" : "")} onClick={() => setFormPrenotazioniAbilitato(true)}>Attivo</button>
                      <button type="button" className={"chip" + (!formPrenotazioniAbilitato ? " active" : "")} onClick={() => setFormPrenotazioniAbilitato(false)}>Disattivato</button>
                    </div>
                    {formPrenotazioniAbilitato && (
                      <div className="chip-row" style={{ marginTop: 8 }}>
                        {[15, 30, 60].map((min) => (
                          <button
                            key={min}
                            type="button"
                            className={"chip" + (formSlotPrenotazioneMinuti === min ? " active" : "")}
                            onClick={() => setFormSlotPrenotazioneMinuti(min)}
                          >
                            Ogni {min} min
                          </button>
                        ))}
                      </div>
                    )}

                    <label className="field-label"><Star size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Feedback dopo il servizio</label>
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                      Dopo essere stato servito, al cliente viene chiesta una valutazione da 1 a 5. Se e' alta (4-5) e qui sotto hai messo il link alle tue recensioni Google, gli viene proposto di lasciarla anche li'; se e' bassa, gli viene chiesto un commento privato — mai pubblicato, lo vedi solo tu nelle Statistiche.
                    </p>
                    <div className="chip-row">
                      <button type="button" className={"chip" + (formFeedbackAbilitato ? " active" : "")} onClick={() => setFormFeedbackAbilitato(true)}>Attivo</button>
                      <button type="button" className={"chip" + (!formFeedbackAbilitato ? " active" : "")} onClick={() => setFormFeedbackAbilitato(false)}>Disattivato</button>
                    </div>
                    {formFeedbackAbilitato && (
                      <div style={{ marginTop: 8 }}>
                        <input
                          type="url"
                          className="field-input"
                          placeholder="Link alle recensioni Google (opzionale)"
                          value={formGoogleReviewUrl}
                          onChange={(e) => setFormGoogleReviewUrl(e.target.value)}
                        />
                        <p style={{ fontSize: 11, color: "var(--c-muted)", marginTop: 4 }}>
                          Lo trovi sulla tua Scheda Google Business, sotto "Ottieni altre recensioni" — un link tipo google.com/maps/place/... o g.page/r/.../review. Senza questo link, al cliente viene mostrato solo il ringraziamento.
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <p style={{ fontSize: 11.5, color: "var(--c-muted)" }}>
                    Prenotazioni e feedback post-servizio disponibili dal piano Pro.
                  </p>
                )}

                {attivitaInModifica && (
                  <>
                    <label className="field-label"><CreditCard size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Il mio piano</label>
                    <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                      Piano attuale: <strong>{{ gratis: "Gratis", pro: "Pro", business: "Business" }[attivitaInModifica.piano || "gratis"]}</strong>
                    </p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
                      {(attivitaInModifica.piano || "gratis") !== "pro" && (attivitaInModifica.piano || "gratis") !== "business" && (
                        <button
                          type="button"
                          className="cta dark"
                          style={{ margin: 0, flex: 1, minWidth: 140 }}
                          onClick={() => avviaCheckoutPiano("pro")}
                          disabled={checkoutInCorso !== null}
                        >
                          {checkoutInCorso === "pro" ? "Un momento..." : "Passa a Pro — €14,90/mese"}
                        </button>
                      )}
                      {(attivitaInModifica.piano || "gratis") !== "business" && (
                        <button
                          type="button"
                          className="cta dark"
                          style={{ margin: 0, flex: 1, minWidth: 140 }}
                          onClick={() => avviaCheckoutPiano("business")}
                          disabled={checkoutInCorso !== null}
                        >
                          {checkoutInCorso === "business" ? "Un momento..." : "Passa a Business — €24,90/mese"}
                        </button>
                      )}
                    </div>

                    {(attivitaInModifica.piano || "gratis") === "gratis" && (
                      <>
                        <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -10, marginBottom: 8 }}>
                          Sul piano Gratis le statistiche restano visibili fino a 12 mesi indietro, ma senza export. {attivitaInModifica.export_abilitato ? "Hai già l'export attivo." : "Puoi sbloccare l'export Excel/PDF separatamente:"}
                        </p>
                        {!attivitaInModifica.export_abilitato && (
                          <button
                            type="button"
                            className="cta ghost"
                            style={{ margin: 0, marginBottom: 18 }}
                            onClick={() => avviaCheckoutPiano("export")}
                            disabled={checkoutInCorso !== null}
                          >
                            {checkoutInCorso === "export" ? "Un momento..." : "Attiva l'export — +€5/mese"}
                          </button>
                        )}
                      </>
                    )}

                    {(attivitaInModifica.piano || "gratis") === "gratis" ? (
                      <p style={{ fontSize: 11.5, color: "var(--c-muted)" }}>
                        Reparti, chiamata prioritaria, prenotazioni, staff multipli e feedback sono disponibili dal piano Pro — vedi sopra "Il mio piano".
                      </p>
                    ) : (
                      <>
                        <label className="field-label"><LayoutGrid size={13} style={{ display: "inline", marginRight: 5, position: "relative", top: -1 }} />Reparti (code multiple)</label>
                        <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: -4, marginBottom: 8 }}>
                          Servizi distinti con numerazione indipendente (es. "Cassa" e "Ritiro ordini"). Senza reparti l'attivita' continua a funzionare con un'unica coda, come oggi. Prenotazione fascia oraria, SMS e chiamata prioritaria restano per ora legati all'attivita' nel suo insieme, non al singolo reparto.
                        </p>
                        {repartiInModifica.map((r) => (
                          <div key={r.id} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                            <input
                              className="field-input"
                              style={{ flex: 1 }}
                              value={r.nome}
                              onChange={(e) => {
                                const nuovoNome = e.target.value;
                                setRepartiInModifica((prev) => prev.map((x) => (x.id === r.id ? { ...x, nome: nuovoNome } : x)));
                              }}
                              onBlur={(e) => salvaRinominaReparto(r.id, e.target.value)}
                            />
                            <button
                              type="button"
                              className="cta"
                              style={{ margin: 0, width: "auto", padding: "0 14px", background: "transparent", color: "#B7472A", border: "1px solid rgba(183,71,42,0.4)" }}
                              onClick={() => rimuoviReparto(r)}
                              title="Elimina reparto"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        ))}
                        <div style={{ display: "flex", gap: 8 }}>
                          <input
                            className="field-input"
                            style={{ flex: 1 }}
                            placeholder="Nome del nuovo reparto"
                            value={nuovoRepartoNome}
                            onChange={(e) => setNuovoRepartoNome(e.target.value)}
                          />
                          <button
                            type="button"
                            className="cta dark"
                            style={{ margin: 0, width: "auto", padding: "0 14px" }}
                            onClick={aggiungiReparto}
                            disabled={!nuovoRepartoNome.trim()}
                            title="Aggiungi reparto"
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}

                <button className="cta primary" onClick={salvaAttivita} disabled={!formName.trim()} style={{ marginTop: 18 }}>
                  {attivitaInModifica ? (
                    <><Check size={16} /> Salva modifiche</>
                  ) : (
                    <><Plus size={16} /> Crea attivita' e genera QR</>
                  )}
                </button>
                {attivitaInModifica ? (
                  <button className="cta ghost" onClick={annullaModifica}>
                    Annulla
                  </button>
                ) : (
                  <p style={{ fontSize: 11.5, color: "var(--c-muted)", marginTop: 10, textAlign: "center" }}>
                    Ogni attivita' ottiene un QR code univoco collegato alla propria coda.
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="board-label"><Check size={13} style={{ display: "inline", marginRight: 6, position: "relative", top: -1 }} />Attivita' registrata</div>

                <div className="ticket" style={{ marginTop: 12, textAlign: "center" }}>
                  <div className="eyebrow">{activeBusiness.type}</div>
                  <div style={{ fontFamily: "'Archivo', sans-serif", fontWeight: 800, fontSize: 20, marginTop: 6 }}>
                    {activeBusiness.name}
                  </div>
                  {activeBusiness.address && (
                    <div style={{ fontSize: 12.5, color: "rgba(var(--c-on-light-rgb),0.6)", marginTop: 2 }}>{activeBusiness.address}</div>
                  )}

                  <div style={{ display: "flex", justifyContent: "center", margin: "16px 0" }}>
                    <QRCodeSVG
                      value={`${window.location.origin}/coda/${activeBusiness.slug}`}
                      size={160}
                      bgColor="var(--c-on-dark)"
                      fgColor="var(--c-on-light)"
                    />
                  </div>

                  <div className="url-chip">
                    <Link2 size={13} />
                    tuapp.it/coda/{activeBusiness.slug}
                  </div>
                  <p style={{ fontSize: 11.5, color: "rgba(var(--c-on-light-rgb),0.55)", marginTop: 10 }}>
                    Stampa questo QR ed esponilo in cassa: ogni scansione apre la coda di "{activeBusiness.name}".
                  </p>
                </div>

                <button className="cta primary" onClick={() => apriQrPdf(activeBusiness)}>
                  <Printer size={16} /> Apri PDF da stampare
                </button>
                <button className="cta ghost" onClick={() => setView("operatore")}>
                  <ArrowRight size={16} /> Vai alla dashboard operatore
                </button>
                <button className="cta ghost" onClick={nuovaRegistrazione}>
                  <Plus size={15} /> Registra un'altra attivita'
                </button>
              </>
            )}
          </div>
        )}

        <div style={{ marginTop: 18, textAlign: "center", fontSize: 11.5, color: "rgba(var(--c-light-rgb),0.35)" }}>
          <CheckCircle2 size={12} style={{ display: "inline", marginRight: 4, position: "relative", top: -1 }} />
          Collegato a Supabase — dati reali e sincronizzati in tempo reale
        </div>
        </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}