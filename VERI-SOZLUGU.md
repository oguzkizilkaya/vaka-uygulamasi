# Veri sözlüğü (schema 4)

Kayıtlarda kişisel veri yoktur: ad, e-posta, IP ya da cihaz bilgisi uygulama tarafından toplanmaz. `id` her vaka başlangıcında tarayıcıda üretilen rastgele bir UUID'dir; kişiyle ya da cihazla ilişkilendirilmez. Sunucu zamanı `createdAt`, istemci zamanları `startTime`/`endTime`'dır (cihaz saati yanlış olabilir).

## `baslangiclar/{id}`: vaka başlatıldı

| Alan | Tür | Açıklama |
|---|---|---|
| `id` | string (UUID) | Oturum kimliği; belge kimliğiyle aynı |
| `caseId` | `ahus-ped` / `ahus-adult` | Vaka |
| `startTime` | ISO 8601 (UTC) | İstemci başlangıç zamanı |
| `kod` | string | Erişim kodu (etkinliği gösterir) |
| `deneme` | int | Aynı sekmede bu vakanın kaçıncı oynanışı (1 = ilk deneme) |
| `surum` | string | Şifreli içeriğin sürümü (`icerik-` + içerik özetinin ilk 12 hanesi) |
| `createdAt` | timestamp | Sunucu zamanı |
| `schema` | int | 4 |

## `adimlar/{id}-{adim}`: bir karar verildi

| Alan | Tür | Açıklama |
|---|---|---|
| `id` | string (UUID) | Oturum kimliği |
| `caseId` | string | Vaka |
| `adim` | int (1-3) | Karar noktası |
| `secim` | string | `Step{adim}:{A-D}` (aşağıdaki kod tablosu) |
| `ms` | int | Ekranın açılmasından karara kadar geçen süre (ms) |
| `kod`, `createdAt`, `schema` | | Yukarıdaki gibi |

## `vaka_kayitlari/{id}`: vaka tamamlandı

| Alan | Tür | Açıklama |
|---|---|---|
| `id`, `caseId`, `kod`, `deneme`, `surum`, `createdAt`, `schema` | | Yukarıdaki gibi |
| `startTime`, `endTime` | ISO 8601 (UTC) | İstemci zamanları |
| `path` | string listesi | Kararlar sırasıyla, ör. `["Step1:A","Step2:B"]` |
| `adimMs` | int listesi | `path` ile aynı sırada karar süreleri (ms) |
| `outcome` | string | Sonuç etiketi (aşağıda) |

Yarıda bırakılan oturum: `baslangiclar`'da olup `vaka_kayitlari`'nda olmayan `id`. Nerede bırakıldığı: o `id` için en büyük `adim`.

## Karar kodları (iki vakada aynı)

| Kod | Ekran |
|---|---|
| `Step1:A`, `Step1:B` | İlk yaklaşım |
| `Step2:A`, `Step2:B` | Tanısal tetkik sonrası |
| `Step2:C`, `Step2:D` | Klinik kötüleşme (ekranda A ve B olarak görünür) |
| `Step3:A`, `Step3:B` | Transplantasyon |

Seçeneklerin metni şifreli içerikte durur; açıklamalı sözlük repo dışında saklanır.

## Sonuç etiketleri

| Yol | Sonuç |
|---|---|
| `Step1:A > Step2:B` | Full Recovery — Eculizumab |
| `Step1:A > Step2:A > Step3:A` | Successful Transplant — Eculizumab Prophylaxis |
| `Step1:A > Step2:A > Step3:B` | Graft Loss — aHUS Recurrence |
| `Step1:B > Step2:C` | CKD — Late Eculizumab |
| `Step1:B > Step2:D` | ESRD — No Complement Inhibition (pediatrik) / Dialysis Dependence — No Complement Inhibition (erişkin) |

## Eski kayıtlar

Schema 3 ve öncesi kayıtlarda `deneme`, `adimMs`, `surum` yoktur ve başlangıç/adım kaydı tutulmamıştır. Nisan 2026 öncesi kayıtlarda `caseId` boştur ("Bilinmiyor"). Analizde schema 4 kayıtları ayrı değerlendirilmelidir.
