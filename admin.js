// MEDICOM+ yönetici paneli.
// Veritabanından gelen hiçbir değer HTML olarak yorumlanmaz: DOM yalnız textContent ile doldurulur.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { initializeAuth, browserSessionPersistence, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, collection, getDocs, getDoc, orderBy, query, doc, updateDoc, runTransaction, Timestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// ---------- Firebase ----------

const app = initializeApp({
    apiKey: "AIzaSyDQqQ5yd4o07A8Is2Z5UWGnGXuGOcDCCho",
    authDomain: "medicom-ai.firebaseapp.com",
    projectId: "medicom-ai",
    storageBucket: "medicom-ai.firebasestorage.app",
    messagingSenderId: "330987426994",
    appId: "1:330987426994:web:587bc3e397ec376e5565ab"
});
// Oturum sekme kapanınca biter (paylaşılan bilgisayarda açık kalmaz).
// popupRedirectResolver verilmediği için Google'ın auth iframe'i ve gapi betiği yüklenmez.
const auth = initializeAuth(app, { persistence: browserSessionPersistence });
const db = getFirestore(app);

// ---------- Sabitler ----------

const SESSIONS = 'vaka_kayitlari';
const STARTS = 'baslangiclar';
const STEPS = 'adimlar';
const CODES = 'erisim';
const PBKDF2_TUR = 150000;   // app.js ve araclar/ ile aynı olmalı

const CASE_LABELS = {
    'ahus-ped':   'Pediatrik aHÜS',
    'ahus-adult': 'Erişkin aHÜS',
    'pnh-adult':  'Erişkin PNH'   // arşiv: PNH vakası kaldırılmadan önceki kayıtlar
};
// Nisan 2026 öncesi tek vakalı sürüm caseId yazmıyordu; bu kayıtların hepsi aHÜS'tür.
// O dönemde vaka metni değişti (10 Şubat: 32 yaşında kadın; 11 Şubat sonrası: 4 yaşında erkek),
// bu yüzden pediatrik/erişkin gruplarına katılmaz, ayrı grup olarak gösterilir.
const ESKI_AHUS = 'aHÜS (Nisan 2026 öncesi)';

// Güncel karar ağacının sonuçları. Etiketler index.html ve firestore.rules ile birebir aynı olmalı.
const OUTCOME_CLASS = {
    'Full Recovery — Eculizumab': 'good',
    'Successful Transplant — Eculizumab Prophylaxis': 'good',
    'CKD — Late Eculizumab': 'moderate',
    'ESRD — No Complement Inhibition': 'bad',
    'Dialysis Dependence — No Complement Inhibition': 'bad',
    'Graft Loss — aHUS Recurrence': 'bad'
};

// Tabloda olmayan (arşiv) etiketler anahtar kelimeyle sınıflanır; hiçbirine uymayan sonuç 'bad' sayılır.
// Türkçe anahtarlar Nisan 2026 öncesi Türkçe sonuç etiketleri içindir.
const OUTCOME_KEYWORDS = [
    ['good',     ['full recovery', 'successful', 'hemolysis controlled', 'hemolysis under control',
                  'mükemmel', 'tam iyileşme', 'başarılı', 'hemoliz kontrol']],
    ['moderate', ['ckd', 'chronic', 'partial recovery', 'permanent', 'disease progression', 'late treatment', 'watch and wait',
                  'kby', 'kalıcı', 'kısmi', 'parsiyel', 'kronik', 'progresyon', 'izlem']]
];

const NEW_CODE_RE = /^[A-Z0-9-]{8,32}$/;                   // kurallar yeni kod için en az 8 karakter ister
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  // I, L, O, 0, 1 yok: sözlü ve el yazısıyla karışmaz

const TZ = 'Europe/Istanbul';
const fmtDateTime = new Intl.DateTimeFormat('tr-TR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDeadline = new Intl.DateTimeFormat('tr-TR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtISO      = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const todayISO = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());

// ---------- Durum ----------

let records = [];
let codes = [];
let starts = [];
let steps = [];

// ---------- Yardımcılar ----------

const $ = (id) => document.getElementById(id);
const str = (v) => (typeof v === 'string' ? v : '');
const toDate = (ts) => (ts && typeof ts.toDate === 'function' ? ts.toDate() : null);
const isDenied = (err) => Boolean(err && err.code === 'permission-denied');
const normalizeCode = (v) => String(v || '').replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

// Her iki tablo da 6 sütunlu.
function messageRow(tbodyId, text, isError) {
    const td = el('td', text, 'center');
    td.colSpan = 6;
    if (isError) td.style.color = '#dc3545';
    const tr = el('tr');
    tr.appendChild(td);
    $(tbodyId).replaceChildren(tr);
}

function codeMsg(text, ok) {
    const node = $('codeMsg');
    node.textContent = text || '';
    node.className = 'code-msg' + (text ? (ok ? ' ok' : ' err') : '');
}

// Arşivdeki iki hatalı etiketi analiz için düzeltir; ham değer CSV'de Sonuc_Ham sütununda kalır.
function normalizeOutcome(raw, path) {
    if (raw === 'Graft Rejection') return 'Graft Loss — aHUS Recurrence';
    if (raw === 'Fatal — PNH Missed Twice' && path.includes('KnownStrokeTx:anticoag')) {
        return 'Fatal — Watch-and-Wait, Then Anticoagulation Only';
    }
    return raw;
}

function outcomeClass(outcome) {
    if (!outcome) return 'bad';
    if (OUTCOME_CLASS[outcome]) return OUTCOME_CLASS[outcome];
    // İki küçük harf biçimi: Türkçe 'İ/I' doğru düşsün, İngilizce etiketler de bozulmasın.
    const bicimler = [outcome.toLowerCase(), outcome.toLocaleLowerCase('tr')];
    for (const [cls, words] of OUTCOME_KEYWORDS) {
        if (words.some((w) => bicimler.some((o) => o.includes(w)))) return cls;
    }
    return 'bad';
}

function durationSec(start, end) {
    const a = Date.parse(start);
    const b = Date.parse(end);
    if (Number.isNaN(a) || Number.isNaN(b) || b < a) return '';
    return Math.round((b - a) / 1000);
}

function codeStatus(c, now) {
    const expired = !c.bitis || c.bitis <= now;
    if (!c.aktif) return { label: 'Kapalı', cls: 'st-off', expired };
    if (expired)  return { label: 'Süresi doldu', cls: 'st-expired', expired };
    return { label: 'Aktif', cls: 'st-active', expired };
}

// Rastgele, modülo sapması olmadan: 31 harflik alfabeden 8 karakter, ortada tire (XXXX-XXXX).
function generateCode() {
    const limit = 256 - (256 % CODE_ALPHABET.length);
    const buf = new Uint8Array(16);
    const chars = [];
    while (chars.length < 8) {
        crypto.getRandomValues(buf);
        for (const b of buf) {
            if (b < limit && chars.length < 8) chars.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
        }
    }
    return chars.slice(0, 4).join('') + '-' + chars.slice(4).join('');
}

// ---------- Veriden kayda ----------

function toRecord(snap) {
    const d = snap.data();
    const created = toDate(d.createdAt);
    const path = Array.isArray(d.path) ? d.path.map(String) : (d.path ? [String(d.path)] : []);
    const caseId = str(d.caseId);
    const rawOutcome = str(d.outcome);
    return {
        docId: snap.id,
        dateTR: created ? fmtDateTime.format(created) : 'Belirsiz',
        dateISO: created ? fmtISO.format(created) : '',
        caseId,
        caseLabel: CASE_LABELS[caseId] || caseId || ESKI_AHUS,
        id: str(d.id),
        kod: str(d.kod),
        path,
        pathText: path.join(' ➝ '),
        rawOutcome,
        outcome: normalizeOutcome(rawOutcome, path),
        startTime: str(d.startTime),
        endTime: str(d.endTime),
        schema: d.schema ?? 1,
        deneme: Number.isInteger(d.deneme) ? d.deneme : '',
        surum: str(d.surum),
        adimMs: Array.isArray(d.adimMs) ? d.adimMs.join(';') : ''
    };
}

// Başlangıç ve adım olayları (schema 4). Yarıda bırakılan oturumlar ve karar süreleri bunlardan çıkar.
function toEvent(tur, snap) {
    const d = snap.data();
    const created = toDate(d.createdAt);
    return {
        tur,
        dateISO: created ? fmtISO.format(created) : '',
        id: str(d.id),
        caseLabel: CASE_LABELS[str(d.caseId)] || str(d.caseId) || 'Bilinmiyor',
        kod: str(d.kod),
        deneme: Number.isInteger(d.deneme) ? d.deneme : '',
        adim: Number.isInteger(d.adim) ? d.adim : '',
        secim: str(d.secim),
        ms: Number.isInteger(d.ms) ? d.ms : '',
        startTime: str(d.startTime),
        surum: str(d.surum)
    };
}

function toCode(snap) {
    const x = snap.data();
    return { kod: snap.id, etiket: str(x.etiket), aktif: x.aktif === true, bitis: toDate(x.bitis) };
}

const fetchSessions = () =>
    getDocs(query(collection(db, SESSIONS), orderBy('createdAt', 'desc'))).then((s) => s.docs.map(toRecord));
const fetchStarts = () =>
    getDocs(collection(db, STARTS)).then((s) => s.docs.map((x) => toEvent('baslangic', x)));
const fetchSteps = () =>
    getDocs(collection(db, STEPS)).then((s) => s.docs.map((x) => toEvent('adim', x)));
const fetchCodes = () =>
    getDocs(collection(db, CODES)).then((s) => s.docs.map(toCode));

// ---------- Çizim ----------

function renderSessions() {
    if (!records.length) {
        messageRow('tableBody', 'Henüz veri yok.');
        $('rowCount').textContent = '';
        return;
    }
    const frag = document.createDocumentFragment();
    for (const r of records) {
        const tr = el('tr');
        tr.appendChild(el('td', r.dateTR));

        const caseTd = el('td');
        caseTd.appendChild(el('span', r.caseLabel, 'case-badge ' + (CASE_LABELS[r.caseId] ? 'badge-' + r.caseId : r.caseId ? 'badge-unknown' : 'badge-ahus-eski')));
        tr.appendChild(caseTd);

        tr.appendChild(el('td', r.kod, 'code-cell'));

        const idTd = el('td', r.id);
        idTd.style.fontSize = '12px';
        idTd.style.color = '#777';
        tr.appendChild(idTd);

        const pathTd = el('td', r.pathText);
        pathTd.style.fontSize = '12px';
        pathTd.style.color = '#555';
        tr.appendChild(pathTd);

        const outTd = el('td', r.outcome, 'outcome-cell out-' + outcomeClass(r.outcome));
        if (r.outcome !== r.rawOutcome) outTd.appendChild(el('span', 'kayıtlı etiket: ' + r.rawOutcome, 'legacy-note'));
        tr.appendChild(outTd);

        frag.appendChild(tr);
    }
    $('tableBody').replaceChildren(frag);
    $('rowCount').textContent = records.length + ' kayıt';
}

function renderCodes() {
    if (!codes.length) {
        messageRow('codeBody', 'Henüz kod yok.');
        return;
    }
    const counts = {};
    for (const r of records) if (r.kod) counts[r.kod] = (counts[r.kod] || 0) + 1;
    const startCounts = {};
    for (const e of starts) if (e.kod) startCounts[e.kod] = (startCounts[e.kod] || 0) + 1;

    const now = new Date();
    const sorted = codes.slice().sort((a, b) => (b.bitis ? b.bitis.getTime() : 0) - (a.bitis ? a.bitis.getTime() : 0));
    const frag = document.createDocumentFragment();
    for (const c of sorted) {
        const st = codeStatus(c, now);
        const tr = el('tr');
        tr.appendChild(el('td', c.kod, 'code-cell'));
        tr.appendChild(el('td', c.etiket));
        tr.appendChild(el('td', c.bitis ? fmtDeadline.format(c.bitis) : '—'));
        tr.appendChild(el('td', st.label, st.cls));
        tr.appendChild(el('td', (counts[c.kod] || 0) + ' / ' + (startCounts[c.kod] || '–')));

        const actTd = el('td');
        if (!st.expired) {
            const btn = el('button', c.aktif ? 'Kapat' : 'Aç', 'btn-small');
            btn.type = 'button';
            btn.addEventListener('click', () => toggleCode(c));
            actTd.appendChild(btn);
        }
        tr.appendChild(actTd);
        frag.appendChild(tr);
    }
    $('codeBody').replaceChildren(frag);
}

// ---------- Yükleme ----------

async function loadAll() {
    messageRow('tableBody', 'Veriler yükleniyor...');
    codeMsg('');
    const [sessions, codeList, startList, stepList] = await Promise.allSettled([fetchSessions(), fetchCodes(), fetchStarts(), fetchSteps()]);
    if (!auth.currentUser) return;   // yükleme sırasında çıkış yapıldıysa eski veri çizilmez

    // Olaylar okunamazsa (ör. kurallar eski) oturum tablosu yine gösterilir; olay CSV'si boş kalır.
    starts = startList.status === 'fulfilled' ? startList.value : [];
    steps = stepList.status === 'fulfilled' ? stepList.value : [];
    if (startList.status === 'rejected') console.error(startList.reason);
    if (stepList.status === 'rejected') console.error(stepList.reason);

    if (sessions.status === 'fulfilled') {
        records = sessions.value;
        renderSessions();
    } else {
        console.error(sessions.reason);
        if (isDenied(sessions.reason)) {
            $('errorMsg').textContent = 'Bu hesabın kayıtları görme yetkisi yok.';
            await signOut(auth);
            return;
        }
        messageRow('tableBody', 'Bağlantı sorunu. Sayfayı yenileyip tekrar deneyin.', true);
    }

    if (codeList.status === 'fulfilled') {
        codes = codeList.value;
        renderCodes();
    } else {
        console.error(codeList.reason);
        codeMsg('Kodlar okunamadı. Firestore kurallarının güncel olduğundan emin olun.', false);
    }
}

async function reloadCodes() {
    try {
        codes = await fetchCodes();
        renderCodes();
    } catch (err) {
        console.error(err);
        codeMsg('Kodlar okunamadı. Firestore kurallarının güncel olduğundan emin olun.', false);
    }
}

// ---------- Erişim kodları ----------

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (u8) => btoa(String.fromCharCode(...u8));

// İçerik anahtarını koddan türetilen anahtarla sarar (PBKDF2 + AES-GCM). app.js bunun tersini yapar.
async function anahtariSar(icerikAnahtariB64, kod) {
    const ham = b64(icerikAnahtariB64);
    if (ham.length !== 32) throw Object.assign(new Error('İçerik anahtarı 32 bayt değil'), { code: 'no-content-key' });
    const tuz = crypto.getRandomValues(new Uint8Array(16));
    const temel = await crypto.subtle.importKey('raw', new TextEncoder().encode(kod), 'PBKDF2', false, ['deriveKey']);
    const kek = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: tuz, iterations: PBKDF2_TUR, hash: 'SHA-256' },
        temel, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sarili = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, ham));
    const paket = new Uint8Array(12 + sarili.length);
    paket.set(iv);
    paket.set(sarili, 12);
    return { anahtar: toB64(paket), tuz: toB64(tuz) };
}

async function addCode() {
    const kod = normalizeCode($('newCode').value);
    const etiket = $('newLabel').value.trim();
    const day = $('newEnd').value;
    if (!NEW_CODE_RE.test(kod)) return codeMsg('Kod 8-32 karakter olmalı; yalnız A-Z, rakam ve tire.', false);
    if (!etiket) return codeMsg('Etiket girin (ör. etkinlik adı ve tarihi).', false);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return codeMsg('Geçerlilik sonu tarihini seçin.', false);
    // Türkiye yıl boyu UTC+3: kod seçilen günün sonuna kadar geçerli.
    const bitis = new Date(day + 'T23:59:59+03:00');
    if (bitis <= new Date()) return codeMsg('Geçerlilik sonu bugünden önce olamaz.', false);

    const btn = $('addCodeBtn');
    btn.disabled = true;
    try {
        // İçerik anahtarı yalnız yöneticinin okuyabildiği ayarlar/icerik belgesindedir; koda özel sarılır.
        const ayar = await getDoc(doc(db, 'ayarlar', 'icerik'));
        const icerikAnahtari = ayar.exists() ? ayar.data().anahtar : '';
        if (typeof icerikAnahtari !== 'string' || !icerikAnahtari) {
            throw Object.assign(new Error('İçerik anahtarı yok'), { code: 'no-content-key' });
        }
        const sarili = await anahtariSar(icerikAnahtari, kod);
        // Varlık kontrolü ve yazım tek işlemde: aynı kod iki sekmeden aynı anda girilse bile üzerine yazılmaz.
        await runTransaction(db, async (tx) => {
            const ref = doc(db, CODES, kod);
            if ((await tx.get(ref)).exists()) {
                throw Object.assign(new Error('Kod zaten var'), { code: 'already-exists' });
            }
            tx.set(ref, { aktif: true, etiket, bitis: Timestamp.fromDate(bitis), anahtar: sarili.anahtar, tuz: sarili.tuz });
        });
        codeMsg('Kod oluşturuldu: ' + kod, true);
        $('newCode').value = '';
        $('newLabel').value = '';
        await reloadCodes();
    } catch (err) {
        console.error(err);
        const code = err && err.code;
        codeMsg(
            code === 'already-exists' ? 'Bu kod zaten var. Başka bir kod seçin.' :
            code === 'no-content-key' ? 'İçerik anahtarı bulunamadı (ayarlar/icerik). Kod oluşturulmadı.' :
            isDenied(err) ? 'Kod oluşturma yetkisi yok (kurallar ya da UID).' :
            'Kod oluşturulamadı. Bağlantıyı kontrol edin.',
            false
        );
    } finally {
        btn.disabled = false;
    }
}

async function toggleCode(c) {
    const action = c.aktif ? 'kapatılsın' : 'yeniden açılsın';
    if (!window.confirm(c.kod + ' kodu ' + action + ' mı?')) return;
    try {
        await updateDoc(doc(db, CODES, c.kod), { aktif: !c.aktif });
        codeMsg(c.kod + (c.aktif ? ' kapatıldı.' : ' yeniden açıldı.'), true);
        await reloadCodes();
    } catch (err) {
        console.error(err);
        codeMsg('Kod güncellenemedi.', false);
    }
}

// ---------- CSV ----------

function csvCell(value) {
    let t = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;   // Excel formül enjeksiyonuna karşı
    return '"' + t.replace(/"/g, '""') + '"';
}

function downloadCSV() {
    const header = ['Tarih', 'Vaka', 'ID', 'Yol', 'Sonuc', 'Sonuc_Ham', 'Baslangic_UTC', 'Bitis_UTC', 'Sure_sn', 'Sema', 'Belge_ID', 'Kod', 'Kod_Etiketi', 'Deneme', 'Adim_ms', 'Surum'];
    const labelOf = Object.fromEntries(codes.map((c) => [c.kod, c.etiket]));
    const lines = [header.join(',')];
    for (const r of records) {
        lines.push([
            r.dateISO, r.caseLabel, r.id, r.pathText, r.outcome, r.rawOutcome,
            r.startTime, r.endTime, durationSec(r.startTime, r.endTime), r.schema, r.docId,
            r.kod, labelOf[r.kod] || '', r.deneme, r.adimMs, r.surum
        ].map(csvCell).join(','));
    }
    saveCSV(lines, 'vaka_analizi.csv');
}

// Başlangıç ve adım olayları: yarıda bırakma ve karar süresi analizi için (yalnız schema 4 kayıtları).
function downloadEventCSV() {
    const header = ['Tur', 'Sunucu_Zamani', 'Oturum_ID', 'Vaka', 'Kod', 'Kod_Etiketi', 'Deneme', 'Adim', 'Secim', 'Karar_ms', 'Baslangic_UTC', 'Surum'];
    const labelOf = Object.fromEntries(codes.map((c) => [c.kod, c.etiket]));
    const lines = [header.join(',')];
    const events = starts.concat(steps).sort((a, b) => (a.id + a.adim).localeCompare(b.id + b.adim));
    for (const e of events) {
        lines.push([
            e.tur, e.dateISO, e.id, e.caseLabel, e.kod, labelOf[e.kod] || '', e.deneme, e.adim, e.secim, e.ms, e.startTime, e.surum
        ].map(csvCell).join(','));
    }
    saveCSV(lines, 'vaka_olaylari.csv');
}

function saveCSV(lines, fileName) {
    const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Giriş ----------

async function login() {
    const btn = $('loginBtn');
    $('errorMsg').textContent = '';
    btn.disabled = true;
    try {
        await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value);
        $('password').value = '';
    } catch (err) {
        const code = err && err.code;
        $('errorMsg').textContent =
            code === 'auth/too-many-requests' ? 'Çok fazla deneme. Bir süre sonra tekrar deneyin.' :
            code === 'auth/network-request-failed' ? 'Bağlantı hatası.' :
            'E-posta veya şifre hatalı.';
    } finally {
        btn.disabled = false;
    }
}

onAuthStateChanged(auth, (user) => {
    $('loginScreen').style.display = user ? 'none' : 'block';
    $('dataScreen').style.display = user ? 'block' : 'none';
    if (user) {
        loadAll();
        return;
    }
    records = [];
    codes = [];
    starts = [];
    steps = [];
    $('tableBody').replaceChildren();
    $('codeBody').replaceChildren();
    $('rowCount').textContent = '';
    codeMsg('');
});

// ---------- Bağlantılar ----------

$('loginBtn').addEventListener('click', login);
for (const id of ['email', 'password']) {
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
}
$('logoutBtn').addEventListener('click', () => signOut(auth));
$('csvBtn').addEventListener('click', downloadCSV);
$('olayCsvBtn').addEventListener('click', downloadEventCSV);
$('genCodeBtn').addEventListener('click', () => { $('newCode').value = generateCode(); });
$('addCodeBtn').addEventListener('click', addCode);
$('newEnd').min = todayISO();
$('newEnd').value = todayISO();
