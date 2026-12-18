// Bir erişim kodu için sarılı içerik anahtarını üretir (Firebase konsolundan elle kod açarken).
// Normalde gerekmez: yönetici panelinde "Kod oluştur" bunu kendisi yapar.
// Kullanım: node araclar/kod-anahtari.mjs <anahtar.txt> <KOD>
// Çıktıdaki anahtar ve tuz, erisim/<KOD> belgesine string alan olarak eklenir.
import { readFileSync } from 'node:fs';

const PBKDF2_TUR = 150000;   // app.js ve admin.js ile aynı olmalı
const [anahtarYolu, kodHam] = process.argv.slice(2);
if (!anahtarYolu || !kodHam) {
    console.error('Kullanım: node araclar/kod-anahtari.mjs <anahtar.txt> <KOD>');
    process.exit(1);
}
const kod = String(kodHam).replace(/\s+/g, '').toUpperCase().replace(/İ/g, 'I');
if (!/^[A-Z0-9-]{6,32}$/.test(kod)) throw new Error('Kod 6-32 karakter olmalı; yalnız A-Z, rakam ve tire.');

const ham = Buffer.from(readFileSync(anahtarYolu, 'utf8').trim(), 'base64');
if (ham.length !== 32) throw new Error('anahtar.txt 32 baytlık base64 olmalı');

const tuz = crypto.getRandomValues(new Uint8Array(16));
const temel = await crypto.subtle.importKey('raw', new TextEncoder().encode(kod), 'PBKDF2', false, ['deriveKey']);
const kek = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: tuz, iterations: PBKDF2_TUR, hash: 'SHA-256' },
    temel, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const sarili = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, ham));

console.log(JSON.stringify({
    kod,
    anahtar: Buffer.concat([Buffer.from(iv), Buffer.from(sarili)]).toString('base64'),
    tuz: Buffer.from(tuz).toString('base64')
}, null, 2));
