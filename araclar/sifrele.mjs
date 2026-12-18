// Vaka içeriğini şifreleyip index.html'deki <script id="icerik"> bloğuna yazar.
// Kullanım: node araclar/sifrele.mjs <icerik-kaynak.html> <anahtar.txt> <index.html>
//   icerik-kaynak.html : düz metin kaynak (<!-- KARTLAR --> ve <!-- EKRANLAR --> blokları). Repoya YÜKLENMEZ.
//   anahtar.txt        : 32 baytlık içerik anahtarı, base64. Repoya YÜKLENMEZ. Firestore'da ayarlar/icerik.anahtar ile aynı.
// Node 18+ gerekir; ek paket yok.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [kaynakYolu, anahtarYolu, indexYolu] = process.argv.slice(2);
if (!kaynakYolu || !anahtarYolu || !indexYolu) {
    console.error('Kullanım: node araclar/sifrele.mjs <icerik-kaynak.html> <anahtar.txt> <index.html>');
    process.exit(1);
}

const blok = (metin, ad) => {
    const m = metin.match(new RegExp('<!-- ' + ad + ' -->\\n([\\s\\S]*?)\\n<!-- /' + ad + ' -->'));
    if (!m) throw new Error(ad + ' bloğu bulunamadı');
    return m[1];
};

const kaynak = readFileSync(kaynakYolu, 'utf8');
const veri = { kartlar: blok(kaynak, 'KARTLAR'), ekranlar: blok(kaynak, 'EKRANLAR') };
if (/\son[a-z]+\s*=|style\s*=/.test(veri.kartlar + veri.ekranlar)) {
    throw new Error('İçerikte satır içi olay ya da stil var; CSP bunları engeller. Sınıf ve data-* kullanın.');
}

const anahtarHam = Buffer.from(readFileSync(anahtarYolu, 'utf8').trim(), 'base64');
if (anahtarHam.length !== 32) throw new Error('anahtar.txt 32 baytlık base64 olmalı');

const duz = Buffer.from(JSON.stringify(veri), 'utf8');
const surum = 'icerik-' + createHash('sha256').update(duz).digest('hex').slice(0, 12);
const anahtar = await crypto.subtle.importKey('raw', anahtarHam, 'AES-GCM', false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const sifreli = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(surum) }, anahtar, duz));
const paket = Buffer.concat([Buffer.from(iv), Buffer.from(sifreli)]).toString('base64');

const html = readFileSync(indexYolu, 'utf8');
const re = /(<script type="application\/json" id="icerik">)[\s\S]*?(<\/script>)/;
if (!re.test(html)) throw new Error('index.html içinde <script type="application/json" id="icerik"> yok');
writeFileSync(indexYolu, html.replace(re, (_, a, b) => a + JSON.stringify({ v: 1, surum, veri: paket }) + b));
console.log('Şifrelendi. Sürüm:', surum, '| içerik:', duz.length, 'bayt');
