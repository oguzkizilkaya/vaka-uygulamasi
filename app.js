// MEDICOM+ aHÜS vaka simülatörü (markasız, iki aHÜS vakası).
// Vaka içeriği index.html içinde AES-GCM ile şifreli durur. Anahtar, erisim/{KOD} belgesinde
// koddan türetilen bir anahtarla sarılıdır: geçerli ve aktif bir kod olmadan içerik açılmaz.
// Kayıtlar (başlangıç, her karar, sonuç) önce cihazdaki kuyruğa yazılır, sonra Firestore'a gönderilir.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const db = getFirestore(initializeApp({
    apiKey: "AIzaSyDQqQ5yd4o07A8Is2Z5UWGnGXuGOcDCCho",
    authDomain: "medicom-ai.firebaseapp.com",
    projectId: "medicom-ai",
    storageBucket: "medicom-ai.firebasestorage.app",
    messagingSenderId: "330987426994",
    appId: "1:330987426994:web:587bc3e397ec376e5565ab"
}));

// ---------- Sabitler ----------

const SCHEMA = 4;
const CASES = new Set(['ahus-ped', 'ahus-adult']);
const KOD_RE = /^[A-Z0-9-]{6,32}$/;
const PBKDF2_TUR = 150000;              // admin.js ve araclar/ ile aynı olmalı
const KILIT_MS = 600;                   // ekran değişince bu süre içindeki tıklar yok sayılır (çift tık koruması)
const KUYRUK = 'medicom_kuyruk';
const KUYRUK_SINIR = 300;
const MSG = {
    invalid: 'Kod geçersiz ya da süresi dolmuş.',
    network: 'Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.',
    bozuk: 'İçerik açılamadı. Sayfayı yenileyip tekrar deneyin.'
};

const $ = (id) => document.getElementById(id);
const normalize = (v) => String(v || '').replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const enc = new TextEncoder();
const icerik = (() => { try { return JSON.parse($('icerik').textContent); } catch (e) { return {}; } })();
const SURUM = typeof icerik.surum === 'string' ? icerik.surum : 'bilinmiyor';

// ---------- Depolama (localStorage yoksa bellek) ----------

function depoOlustur(alan) {
    try {
        const t = '__medicom_test__';
        alan.setItem(t, '1');
        alan.removeItem(t);
        return { get: (k) => alan.getItem(k), set: (k, v) => alan.setItem(k, v), del: (k) => alan.removeItem(k) };
    } catch (e) {
        const m = new Map();
        return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, String(v)), del: (k) => m.delete(k) };
    }
}
const kalici = depoOlustur(window.localStorage);
const sekme = depoOlustur(window.sessionStorage);

// ---------- Şifre çözme ----------

async function icerikAnahtariniAc(kod, anahtarB64, tuzB64) {
    const temel = await crypto.subtle.importKey('raw', enc.encode(kod), 'PBKDF2', false, ['deriveKey']);
    const kek = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: b64(tuzB64), iterations: PBKDF2_TUR, hash: 'SHA-256' },
        temel, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const paket = b64(anahtarB64);
    const ham = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: paket.slice(0, 12) }, kek, paket.slice(12));
    return crypto.subtle.importKey('raw', ham, 'AES-GCM', false, ['decrypt']);
}

async function icerigiCoz(anahtar) {
    const paket = b64(icerik.veri);
    const duz = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: paket.slice(0, 12), additionalData: enc.encode(SURUM) }, anahtar, paket.slice(12));
    return JSON.parse(new TextDecoder().decode(duz));
}

// ---------- Erişim kodu ----------

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) =>
    setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' })), ms))]);

async function kodlaAc(raw) {
    const kod = normalize(raw);
    if (!KOD_RE.test(kod)) return { ok: false, reason: 'invalid' };
    let d;
    try {
        const snap = await withTimeout(getDoc(doc(db, 'erisim', kod)), 10000);
        if (!snap.exists()) return { ok: false, reason: 'invalid' };
        d = snap.data();
    } catch (err) {
        return { ok: false, reason: err && err.code === 'permission-denied' ? 'invalid' : 'network' };
    }
    const bitis = d.bitis && typeof d.bitis.toDate === 'function' ? d.bitis.toDate() : null;
    if (d.aktif !== true || !bitis || bitis <= new Date()) return { ok: false, reason: 'invalid' };
    if (typeof d.anahtar !== 'string' || typeof d.tuz !== 'string') return { ok: false, reason: 'invalid' };
    try {
        const veri = await icerigiCoz(await icerikAnahtariniAc(kod, d.anahtar, d.tuz));
        return { ok: true, kod, veri };
    } catch (err) {
        console.error('İçerik çözülemedi:', err);
        return { ok: false, reason: 'bozuk' };
    }
}

// ---------- Kayıt kuyruğu ----------
// Belge kimlikleri sabittir (oturum id'sinden türetilir). Aynı kayıt iki kez gönderilirse ikincisi
// "güncelleme" sayılır ve kurallarca reddedilir; böylece yeniden denemeler çift kayıt üretmez.

const kuyrukOku = () => { try { const v = JSON.parse(kalici.get(KUYRUK) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const kuyrukYaz = (q) => { try { kalici.set(KUYRUK, JSON.stringify(q.slice(-KUYRUK_SINIR))); } catch (e) { /* dolu: son kayıtlar korunur */ } };
let gonderiliyor = false;

function kuyrugaEkle(koleksiyon, belge, veri) {
    const q = kuyrukOku();
    q.push({ k: koleksiyon, d: belge, v: veri });
    kuyrukYaz(q);
    kuyruguGonder();
}

async function kuyruguGonder() {
    if (gonderiliyor) return;
    gonderiliyor = true;
    try {
        for (;;) {
            const ilk = kuyrukOku()[0];
            if (!ilk) break;
            try {
                await setDoc(doc(db, ilk.k, ilk.d), { ...ilk.v, createdAt: serverTimestamp() });
                console.log('Kayıt yazıldı:', ilk.k, ilk.d);
            } catch (err) {
                const kod = err && err.code;
                if (kod === 'permission-denied' || kod === 'invalid-argument') {
                    console.error('Kayıt reddedildi:', ilk.k, ilk.d, kod);
                } else {
                    console.warn('Kayıt bekletiliyor:', ilk.k, ilk.d, kod || err);
                    break;
                }
            }
            const q = kuyrukOku();
            const i = q.findIndex((x) => x.k === ilk.k && x.d === ilk.d);
            if (i >= 0) { q.splice(i, 1); kuyrukYaz(q); }
        }
    } finally {
        gonderiliyor = false;
    }
}
window.addEventListener('online', kuyruguGonder);
setInterval(kuyruguGonder, 20000);

// ---------- Oturum ----------

let aktifKod = '';
let oturum = null;
let ekranZamani = 0;
let kilitBitis = 0;

function denemeSayaci(caseId) {
    const k = 'medicom_deneme_' + caseId;
    const n = (parseInt(sekme.get(k) || '0', 10) || 0) + 1;
    sekme.set(k, String(n));
    return n;
}

function yeniOturum(caseId) {
    oturum = {
        id: crypto.randomUUID(),
        caseId,
        startTime: new Date().toISOString(),
        path: [],
        adimMs: [],
        outcome: '',
        deneme: denemeSayaci(caseId)
    };
    kuyrugaEkle('baslangiclar', oturum.id, {
        id: oturum.id, caseId, startTime: oturum.startTime, kod: aktifKod,
        deneme: oturum.deneme, surum: SURUM, schema: SCHEMA
    });
}

function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const el = $(id);
    if (!el) return;
    el.classList.add('active');
    $('guvenlik-alti').hidden = !el.classList.contains('outcome-screen');
    ekranZamani = performance.now();
    kilitBitis = ekranZamani + KILIT_MS;
    const baslik = el.querySelector('h1, h2');
    if (baslik) baslik.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function loadCase(caseId) {
    if (!CASES.has(caseId) || !aktifKod) return;
    yeniOturum(caseId);
    $('landing').style.display = 'none';
    $('case-container').style.display = 'flex';
    showScreen(caseId + '-scene1');
}

function restartCase(caseId) {
    if (!CASES.has(caseId) || !aktifKod) return;
    yeniOturum(caseId);
    showScreen(caseId + '-scene1');
}

function backToLanding() {
    $('case-container').style.display = 'none';
    $('landing').style.display = 'block';
    $('guvenlik-alti').hidden = true;
    oturum = null;
    kilitBitis = performance.now() + KILIT_MS;
}

function makeDecision(caseId, step, choice) {
    if (!oturum || oturum.caseId !== caseId || oturum.outcome) return;
    const secim = 'Step' + step + ':' + choice;
    const ms = Math.max(0, Math.round(performance.now() - ekranZamani));
    oturum.path.push(secim);
    oturum.adimMs.push(ms);
    kuyrugaEkle('adimlar', oturum.id + '-' + step, {
        id: oturum.id, caseId, adim: step, secim, ms, kod: aktifKod, schema: SCHEMA
    });
    const p = oturum.path;
    const v = caseId;   // 'ahus-ped' ya da 'ahus-adult': iki vakada ağaç aynı
    if (step === 1) {
        showScreen(choice === 'A' ? v + '-scene2a' : v + '-scene2b');
    } else if (step === 2) {
        if (p.includes('Step1:A')) {
            choice === 'B'
                ? finish('Full Recovery — Eculizumab', v + '-out-perfect')
                : showScreen(v + '-scene3');
        } else {
            choice === 'C'
                ? finish('CKD — Late Eculizumab', v + '-out-ckd')
                : finish(v === 'ahus-ped' ? 'ESRD — No Complement Inhibition' : 'Dialysis Dependence — No Complement Inhibition', v + '-out-no-ecu');
        }
    } else if (step === 3) {
        choice === 'A'
            ? finish('Successful Transplant — Eculizumab Prophylaxis', v + '-out-tx-success')
            : finish('Graft Loss — aHUS Recurrence', v + '-out-tx-fail');
    }
}

// Bir oturum yalnız bir kez kaydedilir.
function finish(outcomeName, screenId) {
    showScreen(screenId);
    if (!oturum || oturum.outcome) return;
    oturum.outcome = outcomeName;
    kuyrugaEkle('vaka_kayitlari', oturum.id, {
        id: oturum.id, caseId: oturum.caseId, startTime: oturum.startTime, endTime: new Date().toISOString(),
        path: oturum.path.slice(), adimMs: oturum.adimMs.slice(), outcome: outcomeName,
        kod: aktifKod, deneme: oturum.deneme, surum: SURUM, schema: SCHEMA
    });
}

// ---------- Tıklamalar (tek dinleyici) ----------

document.addEventListener('click', (e) => {
    const hedef = e.target.closest('[data-karar], [data-eylem], .case-card');
    if (!hedef) return;
    if (performance.now() < kilitBitis) return;
    if (hedef.dataset.karar) {
        const [caseId, step, choice] = hedef.dataset.karar.split('|');
        makeDecision(caseId, Number(step), choice);
    } else if (hedef.dataset.eylem === 'liste') {
        backToLanding();
    } else if (hedef.dataset.eylem === 'yeniden') {
        restartCase(hedef.dataset.vaka);
    } else if (hedef.classList.contains('case-card')) {
        loadCase(hedef.dataset.case);
    }
});

// ---------- Erişim kapısı ----------

const input = $('access-code');
const btn = $('access-btn');
const mesaj = (t) => { $('access-msg').textContent = t; };

function kilidiAc(sonuc) {
    aktifKod = sonuc.kod;
    $('case-grid').innerHTML = sonuc.veri.kartlar;
    $('ekranlar').innerHTML = sonuc.veri.ekranlar;
    $('access-gate').hidden = true;
    $('case-grid').hidden = false;
    kuyruguGonder();
}

async function gonder() {
    btn.disabled = true;
    mesaj('');
    const r = await kodlaAc(input.value);
    btn.disabled = false;
    if (r.ok) { sekme.set('medicom_kod', r.kod); kilidiAc(r); }
    else mesaj(MSG[r.reason]);
}

btn.addEventListener('click', gonder);
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') gonder(); });
window.gateReady = true;
mesaj('');

// Aynı sekmede daha önce girilmiş kod varsa yeniden doğrulanır (süresi dolmuşsa tekrar sorulur).
const kayitli = sekme.get('medicom_kod');
if (kayitli) {
    const r = await kodlaAc(kayitli);
    if (r.ok) kilidiAc(r); else sekme.del('medicom_kod');
}
btn.disabled = false;
if ($('case-grid').hidden) input.focus();
kuyruguGonder();
