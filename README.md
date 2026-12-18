# MEDICOM+ aHÜS vaka simülatörü

Sağlık mesleği mensuplarına yönelik, iki aHÜS vakasından oluşan etkileşimli klinik karar simülasyonu. Statik sayfa (GitHub Pages), kayıtlar Firebase Firestore'da.

## Dosyalar

| Dosya | İş |
|---|---|
| `index.html` | Sayfa iskeleti ve şifreli vaka içeriği (`<script id="icerik">`) |
| `app.js` | Erişim kodu, şifre çözme, vaka akışı, kayıt kuyruğu |
| `kapi.js` | Firebase hiç yüklenemezse bağlantı uyarısı |
| `stil.css` | Tüm stiller (CSP satır içi stile izin vermez) |
| `admin.html`, `admin.js` | Yönetici paneli: kayıtlar, erişim kodları, CSV |
| `firestore.rules` | Firestore güvenlik kuralları; konsoldaki kurallar bununla aynı olmalı |
| `araclar/sifrele.mjs` | Düz metin içeriği şifreleyip `index.html`'e yazar |
| `araclar/kod-anahtari.mjs` | Konsoldan elle kod açılacaksa sarılı anahtar üretir |
| `VERI-SOZLUGU.md` | Kayıt alanlarının tanımı |

## İçerik nasıl korunuyor

Vaka metni `index.html` içinde AES-GCM ile şifreli durur. İçerik anahtarı yalnız yöneticinin okuyabildiği `ayarlar/icerik` belgesindedir. Her erişim kodu belgesinde (`erisim/{KOD}`) bu anahtarın, koddan PBKDF2 ile türetilen bir anahtarla sarılmış kopyası bulunur. Kural gereği bu belge yalnız kod aktifken ve süresi dolmamışken okunabilir. Kodu bilmeyen biri sayfa kaynağında yalnız şifreli veriyi görür.

Bu repoya **hiçbir zaman** yüklenmeyecek iki dosya vardır: düz metin kaynak (`icerik-kaynak.html`) ve içerik anahtarı (`anahtar.txt`). İkisi de `.gitignore`'dadır; repo dışında, güvenli bir yerde saklanır.

## İçeriği güncellemek

1. `icerik-kaynak.html` dosyasında metni düzenleyin. Satır içi `onclick` ya da `style` kullanmayın: CSP bunları engeller. Seçenekler `data-karar="vaka|adım|seçim"` ile çalışır.
2. `node araclar/sifrele.mjs icerik-kaynak.html anahtar.txt index.html` (Node 18+).
3. Komutun yazdığı sürüm (`icerik-…`) yeni kayıtlarda `surum` alanına girer; eski ve yeni içerikle toplanan veriler bununla ayrılır.
4. Yalnız `index.html`'i yükleyin. Karar ağacı ya da sonuç etiketleri değiştiyse `app.js` ve `firestore.rules` birlikte güncellenmelidir.

## Erişim kodu

Yönetici panelinde "Üret" ile kod alın, etiket ve geçerlilik sonu girip "Kod oluştur"a basın. Panel, içerik anahtarını bu koda göre sarıp belgeye ekler. Kod en az 8 karakterdir. Kapatılan ya da süresi dolan kodla içerik açılmaz ve kayıt yazılamaz.

## Yayından sonra duman testi

1. Konsolda yalnız bugün geçerli bir TEST kodu açın (ya da panelden oluşturun).
2. Simülatörde iki vakanın beş yolunu oynayın.
3. `vaka_kayitlari`'nda 10, `baslangiclar`'da 10, `adimlar`'da 24 yeni kayıt görmelisiniz.
4. TEST kodunu kapatın; analizde `Kod_Etiketi` sütunundan ayıklayın.

Kural ile istemci uyumsuz olursa kayıtlar sessizce reddedilir; bu test her yayından sonra yapılmalıdır.
