# Tombola sorsoló 🎡

Súlyozott szerencsekerék tombolához: aki több jegyet vett, nagyobb szeletet kap a keréken – **minden jegy egyforma eséllyel nyer**. Nyerés után a nyertes egy jegye kiesik (mintha a kalapból kihúzott jegyet nem tennénk vissza), így tovább játszik a maradék jegyeivel.

Nincs szerver, nincs regisztráció – minden a böngészőben fut.

## Használat

1. **Résztvevők** fül: név + jegyek száma. Tömegesen is beilleszthető (`Név;jegyek` soronként, Excelből is). Meglévő névnél a jegyek összeadódnak.
2. **Nyeremények** fül: add meg a nyereményeket abban a sorrendben, ahogy sorsolni szeretnéd.
3. **Pörgetés!** (vagy Szóköz) – a kerék megáll a nyertesen, felugrik a gratuláló ablak.
   - **Következő sorsolás** (Enter) – rögtön jön a következő nyeremény.
   - **Bezárás** (Esc).
4. **Eredmények** fül: ki mit nyert, CSV export, az utolsó sorsolás visszavonása.
5. **⛶ Kivetítés**: teljes képernyő projektorhoz, a szerkesztő panel nélkül.

## Adatok, mentés, átvitel

- Minden változás **azonnal mentődik a böngészőbe** (localStorage) – frissítés, bezárás vagy összeomlás után minden visszajön.
- A nyertest a program a pörgetés **előtt** rögzíti, így egy véletlen frissítés sem okozhat újrasorsolást.
- **Mentés** fül → **Lista másolása**: a teljes állapot szövegként a vágólapra kerül, elküldhető pl. Messengeren. A másik gépen **Lista beillesztése**.
- Fájlba mentés / betöltés (JSON) is elérhető.
- Ne használj privát/inkognitó ablakot – ott bezáráskor az adatok törlődnek.
- Az adatok csak az adott böngészőben vannak, sehova nem kerülnek feltöltésre.

## Sorsolás tisztasága

- A véletlenszám a böngésző kriptográfiai generátorából (`crypto.getRandomValues`) jön, torzítás nélkül (rejection sampling).
- Először a program kihúz egy jegyet, a kerék pedig pontosan annak a jegynek a szeletén áll meg – a kerék csak megmutatja az eredményt.
- `test.html` megnyitásával lefuttathatók a tesztek (pl. 100 000 húzásos χ²-próba).

## Telepítés GitHub Pages-re

1. Töltsd fel a repót GitHubra (nyilvános repó kell az ingyenes Pages-hez).
2. **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**.
3. Pár perc múlva elérhető: `https://<felhasználónév>.github.io/tombola-sorsolo/`.

Offline is működik: töltsd le a repót ZIP-ben, és nyisd meg az `index.html`-t.
Ha buli előtt módosítasz, emeld a `?v=` számot az `index.html`-ben, hogy a böngésző biztosan az új fájlokat töltse be.
