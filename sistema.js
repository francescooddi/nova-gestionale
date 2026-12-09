'use strict';
/* Resoconto del sistema Nova: serve per chiedere modifiche a Claude. Aggiornalo quando il sistema cambia. */
const SISTEMA_VERSIONE = '2026-12-08';
const SISTEMA_TESTO = `# Sistema Nova Automation — gestione trasferte e ore tecnici (resoconto per modifiche)
Versione del resoconto: ${SISTEMA_VERSIONE}. Proprietario: Francesco Oddi (Italia), Nova Automation.
Regola grafica: tutte le app usano la grafica Nova Automation (logo, sfondo, colori verde/ciano su scuro). Il gestionale da PC ha una veste più "gestionale" (menu laterale, tabelle) ma stessi colori e logo.

## 1. Componenti
1. **Gateway (Cloudflare Worker "nova-gateway")** — unico backend. File: worker.js, incollato a mano nell'editor Cloudflare (non va su GitHub). Gratis. Dati nel KV "NOVA" (namespace nova-db). Secrets: PEPPER, ADMIN_KEY, VAPID_JWK (chiave privata notifiche), più eventuali LEGACY_KEY. Variabili: TENANT, CLIENT_ID. Trigger cron ogni 30 minuti (promemoria ore). Pagina di amministrazione tecnica: <indirizzo worker>/admin (protetta da ADMIN_KEY): collega Microsoft, sceglie la raccolta SharePoint, crea utenti.
2. **Archivio**: Microsoft Graph (flusso device-code, refresh token nel KV chiave "ms"). Tre aree virtuali: **Trasferte** (raccolta SharePoint "1-Trasferte" nel sito "Nova automation - Documenti": anno/mese/cartella-trasferta), **Tecnici** (cartella "Tecnici NovaApp" nella stessa raccolta SharePoint aziendale: Tecnici NovaApp/<Nome Cognome>/… con sottocartella "Ore mensili"), **Documentazione** (raccolta "Documentazione tecnica", sola lettura per i tecnici).
3. **App titolare** (telefono, PWA, repo GitHub Pages "nova-titolare", utente lpietrini): crea/assegna/modifica/elimina trasferte, associa cartelle OneDrive, gestisce tecnici, consulta archivio e rapporti.
4. **Gestionale PC** (sito separato, repo "nova-gestionale"): calendario trasferte a colori per tecnico, schede tecnici con rapporti mensili e report generale, archivio OneDrive, impostazioni, "Sistema/Modifica". Parla solo col Worker.
5. **App tecnici** (telefono, PWA, repo "nova-tecnico"): login utente+PIN (utente = iniziale nome + cognome, es. foddi), trasferte assegnate, foto → collage di scontrini, ore mensili, notifiche push obbligatorie.
6. Le app "Trasferta", "Linea", "Commesse" sono separate e non dipendono dal Worker.

## 2. Utenti e permessi
- Ruoli: titolare (lpietrini), tecnico. Flag admin (es. foddi, tecnico amministratore). Titolare/admin: tutto.
- Accesso con utente + PIN a 6 cifre; token di sessione nel KV; blocco dopo troppi tentativi. I PIN sono salvati come hash con PEPPER, non recuperabili: si genera un nuovo PIN. Alla creazione/reset viene scritto un file "accesso" nella cartella del tecnico.
- Tecnico: vede solo le trasferte a lui assegnate e le loro cartelle; scrive in Tecnici/<sua cartella> ma NON legge "Ore mensili" (consultazione riservata agli amministratori); Documentazione in sola lettura; firma.png scrivibile una sola volta.

## 3. Trasferte
- Campi: uid, nome (facoltativo: senza nome compare "Trasferta dal gg/mm al gg/mm"), inizio, fine, luogo, tecnici[], cartella (percorso Trasferte/anno/mese/nome oppure vuota = "da associare").
- API: POST /api/assegna {uid,nome,inizio,fine,luogo,tecnici,cartella?} (cartella: 'auto' | 'Trasferte/…' | '' | assente = invariata); GET /api/trasferte?tutte=1; POST /api/trasferte/remove {uid}.
- Eliminando una trasferta dal gestionale si può spuntare "elimina anche la cartella su OneDrive" (doppia conferma): la cartella va nel cestino di SharePoint (recuperabile ~93 giorni). Il Worker la rifiuta se un'altra trasferta usa la stessa cartella o se è troppo in alto (es. solo Trasferte/2026). Resta annotato nel registro accessi.
- Calendari esterni Google e Outlook (Impostazioni → Calendari esterni): Nova legge in SOLA LETTURA l'indirizzo segreto iCal di ogni calendario di lavoro (salvato nel server, mai mostrato); con il pulsante ＋ Aggiungi calendario si sceglie anche il tecnico proprietario del calendario: gli eventi importati da quel calendario vengono assegnati in automatico a quel tecnico (se il calendario è "nessun tecnico" restano non assegnati; se lo stesso evento è in più calendari, i tecnici si sommano). Nel Calendario il tasto "Affianca Google" apre il calendario del fornitore a sinistra e Nova a destra (breve animazione); i tasti sono uno per fornitore presente (Google, Outlook, riconosciuti dall'indirizzo). Con entrambi aperti, Google e Outlook stanno affiancati in alto e Nova sotto a tutta larghezza; clic su un evento Google → "Importa in Nova" crea la trasferta (assegnata ai tecnici dei calendari in cui compare, o non assegnata; mai con cartella). Solo eventi a giorno intero o multi-giorno (gli appuntamenti orari restano privati), ricorrenti ignorati, duplicati tra calendari uniti. Si possono collegare fino a 12 calendari, anche più per lo stesso tecnico e anche con lo stesso nome (Google e Outlook insieme); ognuno ha un identificativo interno. Ogni calendario collegato si può modificare (nome, indirizzo, tecnico) o scollegare dalle Impostazioni. Eventi esterni: se si sovrappongono a trasferte Nova (stesse date, nome simile o stesso tecnico) appaiono grigi con ⚠ rosso lampeggiante "sovrapposta" e il clic mostra le trasferte coinvolte con "Abbina" (stessa trasferta) oppure "Importa comunque come nuova"; quelli abbinati/importati appaiono chiari con ✓ verde "associata" (e si possono Separare); sotto ogni colonna c'è il riepilogo di cosa è stato letto. Google aggiorna i feed iCal con qualche ora di ritardo; Nova li rilegge ogni 10 minuti.
- Modifica/riassegnazione/eliminazione ha effetto immediato nelle app tecnico (che si sincronizzano e avvisano). Avvisi "cartella non associata" in app titolare, gestionale e app tecnico: l'app tecnico tiene tutto nel telefono finché la cartella non è associata, poi carica.
- Le trasferte revocate sparite dal server non si sincronizzano più; i dati locali restano nel telefono.

## 3b. Presenza dei tecnici e sovrapposizioni (calendario)
- Ogni trasferta può avere, per ciascun tecnico, un periodo di presenza (campo "periodi": utente → dal, al). Se manca, il tecnico c'è per tutta la trasferta. Il Worker accetta sempre i periodi: date invertite si raddrizzano, date fuori dalla trasferta si accettano, valori non validi si ignorano (mai errori bloccanti). Il tecnico vede nella sua app solo le proprie date (i campi inizio_tot e fine_tot conservano quelle intere); titolare e gestionale vedono i periodi. L'app titolare non li modifica ma li conserva.
- Nel calendario la trasferta è sempre una barra unica per tutta la sua durata (a strisce se più tecnici). Se i tecnici hanno presenze diverse, sotto il titolo compare una riga colorata per ogni tecnico, piena solo nei suoi giorni di presenza. Se lo stesso tecnico è in due trasferte negli stessi giorni, la barra coinvolta lampeggia in rosso e la riga di quel tecnico mostra a strisce rosse i giorni sovrapposti e compare un avviso sopra il calendario (non blocca nulla).

## 3c. Rapporto ore della trasferta (Fosber): dati dalla cartella
- Il nome della cartella assegnata dal titolare ha la forma BES 26 50960_CLIENTE_[STATO]_Referente. L'app tecnici precompila Customer (cliente), Contact (referente) e N. BES; lo stato si ignora (il tipo di trasferta lo sceglie il tecnico a mano). I campi restano modificabili: ciò che il tecnico cambia non viene più sovrascritto. Se il nome non segue lo schema non si precompila nulla. Codice: datiCartella() in ore.js dell'app tecnici.

## 3d. Cartelle e nomi: solo titolare/amministratore
- Il tecnico non crea cartelle né cambia i nomi delle trasferte. Il server (Worker) lo impone: /api/mkdir e /api/upload per un tecnico non admin accettano solo le cartelle già previste (cartella della trasferta assegnata e la sottocartella "scontrini", la sua cartella in Tecnici NovaApp e "Ore mensili", il mese in Report Mensili); /api/rename e /api/assegna sono solo del titolare/admin. Nell'app tecnici sono stati tolti anche il rinomina e la creazione cartelle del vecchio collegamento diretto a OneDrive (disattivato).

## 3e. Accesso del gestionale
- Token e utente stanno in sessionStorage (solo nella scheda): chiudendo scheda, finestra o browser l'accesso sparisce. Dopo 1 ora senza attività (mouse, tastiera, scroll, tocco; costante IDLE_MS in app.js) il gestionale esce da solo, anche al ritorno sulla scheda dopo la sospensione del PC. Tasto "Esci" nella barra laterale e in alto a destra: revoca il token sul server.

## 3f. App titolare: sezione Mie, nomi e accesso
- Riapri compilazione / Azzera mese (gestionale → Tecnici → scheda del tecnico → Rapporti mensili, Worker v16): "↩ Riapri compilazione" (sui mesi con rapporto inviato) toglie il PDF dalle cartelle e il tecnico trova il mese di nuovo modificabile con le sue ore, può correggere (anche importare le ore delle trasferte) e reinviare. "🗑 Azzera mese" cancella anche le ore: il tecnico riparte da zero e le statistiche non contano più il mese. I file cancellati vanno nel cestino di SharePoint (ripristinabili). Il tecnico riceve una notifica e l'app applica la modifica alla prima apertura; l'operazione compare nel registro accessi.
- Registro accessi (gestionale, voce "Accessi", Worker v15): elenca gli ultimi 500 eventi con data, utente, evento, dispositivo e indirizzo: accessi con PIN o impronta, PIN errati e blocchi (evidenziati), uscite, impronta attivata/disattivata, accessi revocati. Si filtra per utente o solo anomalie; non contiene mai PIN o token. Gli accessi scadono dopo 30 giorni di inattività (poi serve PIN o impronta).
- Accesso con impronta/viso (app Tecnici e Titolare, Worker v14): dopo il primo accesso con PIN l'app propone di attivare l'impronta o il viso del telefono. Il telefono crea una chiave nel suo chip sicuro e il server ne conserva solo la parte pubblica; ai rientri il telefono firma una sfida e il server rilascia l'accesso senza PIN. L'app chiede il sensore a ogni apertura e dopo 1 minuto in background. Se il titolare azzera il PIN o toglie il tecnico, i telefoni abilitati vengono disabilitati. Si disattiva da Impostazioni o con Esci.
- La scheda "Mie" mostra in alto l'elenco delle trasferte assegnate al titolare e sotto l'app tecnici (stesso accesso), aperta sull'elenco delle trasferte (parametro ?home=1) e non su quella in corso. Quando una cartella è associata (o c'è) il nome della trasferta è quello della cartella e nel modulo è in sola lettura; senza cartella resta il nome provvisorio. Lo sblocco con impronta/viso è stato tolto da entrambe le app (si usa solo utente e PIN).

## 4. Ore mensili (app tecnico)
- Posizione dei file (dal 9/12/2026): il PDF mensile va in **Report Mensili/<AAAA-MM Mese>/Ore_<Nome>_<Mese>_<anno>.pdf** (raccolta SharePoint di Nova, accanto a "Tecnici NovaApp"; il tecnico può solo depositarvi il proprio PDF, non leggere); il JSON "Ore_AAAA-MM.json" resta in Tecnici NovaApp/<Nome>/Ore mensili. Gestionale e app titolare leggono i PDF dalla nuova cartella e, per i vecchi, anche da Ore mensili. Nome configurabile con lib_report.
- Righe: data + voce (Lavoro, Viaggio, Ferie, Malattia, Hr di permesso, Riposo Compensativo) + luogo (Ufficio, Trasferta Italia, Trasferta EU, Trasferta Extra EU; obbligatorio per Lavoro/Viaggio) + ore. 1 giornata = 8 ore. Pulsante "Porta le ore delle trasferte" importa le ore dal mese mostrato usando il tipo di trasferta (Ufficio/Italia/EU/Extra EU).
- Nel telefono non si vede un resoconto: solo calendario con giorni inseriti in verde. Il rapporto mensile PDF (senza firma, con riepilogo in ore e giornate) e il JSON "Ore_AAAA-MM.json" (righe e giornate) vanno SOLO su OneDrive in Tecnici/<nome>/Ore mensili (PDF "Ore_<Nome>_<Mese>_<anno>.pdf"); sul telefono non resta copia. Frecce: solo il mese scorso, e solo se il suo rapporto non è stato inviato.
- Il Worker segna il mese come inviato quando arriva il PDF (KV "ore:<utente>").

## 5. Notifiche push (Web Push, VAPID)
- Il telefono dell'app tecnico si iscrive (/api/push/subscribe, max 5 dispositivi per utente); senza notifiche attive l'app è bloccata (non c'è interruttore per spegnerle).
- Nuova trasferta assegnata / modificata / tolta → notifica immediata.
- Promemoria ore (cron ogni 30 min, orari Europe/Rome): ultimi 5 giorni del mese → 1 al giorno (9:00); dal 1° al 5° se il mese scorso non è inviato → 3 al giorno (9, 13, 18); dal 6° → 5 al giorno (8, 11, 14, 17, 20) con messaggio urgente "DEVI FARE LE ORE DURO!!!!!!" (e avviso a tutto schermo nell'app). Si fermano appena il PDF del mese è su OneDrive.

## 6. Gestionale PC
- Calendario mensile con barre per trasferta; colore per tecnico: foddi sempre verde bosco, gli altri colori diversi e stabili (derivati dal nome utente); con più tecnici la barra è a strisce con i loro colori; grigio tratteggiato se senza tecnici.
- Schede tecnici: dati, nuovo PIN, rapporti mensili (apri/scarica PDF, copia su OneDrive nella cartella impostata, copia sul PC), "report generale" = somma delle giornate (ore/8) di Lavoro+Viaggio per destinazione (Ufficio, Italia, EU, Extra EU) su tutti i mesi con PDF inviato, più ferie/malattia/permessi.
- Ferie e permessi: nella scheda tecnico, tab "Ferie e permessi": si inseriscono le ore residue (ferie, Hr di permesso) e il mese da cui valgono (POST /api/saldi, KV "saldi", solo titolare/admin); il gestionale scala automaticamente le ore di Ferie e Hr di permesso dei rapporti mensili INVIATI (PDF presente) dal mese indicato in poi, leggendo i file Ore_AAAA-MM.json. Il residuo è calcolato al momento (non è memorizzato).
- Gestione tecnici semplificata: si scrive "Nome Cognome" e si ottengono utente e PIN da consegnare.
- Archivio OneDrive: navigazione, ricerca, download, nuova cartella, caricamento.
- Impostazioni: cartella OneDrive delle copie (POST /api/config {copia_dest}; POST /api/copia {path}); cartella del PC per le copie (File System Access API, Chrome/Edge); indirizzo dell'app tecnici; sezione Sistema (questo resoconto).

## 7. Endpoint principali del Worker
/api/login, /api/me, /api/logout, /api/pin, /api/ping, /api/tecnici (GET), /api/tecnici/add|pin|remove, /api/config, /api/copia, /api/saldi, /api/assegna, /api/trasferte, /api/trasferte/remove, /api/list, /api/file, /api/search, /api/mkdir, /api/rename, /api/upload, /api/push/key|subscribe|test, /admin/*.

## 8. Hosting e distribuzione
App e gestionale: GitHub Pages dell'account "francescooddi" (file statici, service worker con versioni cache nova-tecnico-vN / nova-titolare-vN: ad ogni modifica si aumenta la versione). Worker: Cloudflare (account da spostare dall'attuale Gmail a un account aziendale). Stato attuale: collegamento Microsoft/OneDrive in pausa finché non si hanno privilegi admin sugli account Nova Automation.

## 9. Come chiedere modifiche
Descrivi cosa vuoi cambiare; allega gli zip/file delle app coinvolte (nova-tecnico.zip, nova-titolare.zip, nova-gestionale.zip, worker.js). Dopo ogni modifica: ricaricare i file su GitHub (app) o incollare worker.js su Cloudflare (Worker).
`;
