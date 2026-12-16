# MVGM Procesbord

Een eenvoudig online whiteboard om samen processen in kaart te brengen, in de stijl van Miro. Het draait als statische website op **GitHub Pages**. Collega's hebben **geen account** nodig: ze openen een bord met een **bordcode**.

- Oneindig canvas met notities, tekst, processymbolen (start, processtap, beslissing, einde, document, invoer/uitvoer, systeem), verbindingslijnen met labels en swimlanes voor rollen of afdelingen.
- Samenwerken: wijzigingen worden automatisch opgeslagen in de GitHub-repository en verschijnen binnen ongeveer 10 tot 30 seconden bij collega's.
- **AI-functie:** maak een kant-en-klare prompt (eventueel met het huidige bord erin), laat de AI die invullen en lees het antwoord weer in op het bord.
- **Bord leegmaken:** wist alle inhoud én de volledige wijzigingsgeschiedenis van dat bord uit de repository.
- Alle inhoud wordt in de browser **versleuteld met de bordcode** voordat hij naar GitHub gaat.

---

## Zo werkt het

```
Browser van collega                         GitHub-repository
────────────────────                        ─────────────────────────────────────────────
bordcode  ──► sleutel (PBKDF2)              main            → de website + boards.json
             │                                                (lijst met versleutelde
             ├─ zoekt bord in boards.json ◄──                  bordgegevens + token)
             ├─ ontsleutelt GitHub-token
             └─ leest/schrijft board.json ◄─► procesbord/<id> → versleutelde inhoud van
                (versleuteld met AES-GCM)                       één bord (eigen branch)
```

- **boards.json** (op de site) bevat per bord een versleuteld blok met de bordnaam, de plaats van de data en een GitHub-token. Zonder de juiste code is dat blok onleesbaar.
- Elk bord heeft een **eigen branch** (`procesbord/…`) met één bestand `board.json`. Opslaan gebeurt via de GitHub-API. Omdat dit niet op de branch van de site gebeurt, wordt de website niet bij elke wijziging opnieuw gebouwd.
- **Bord leegmaken** zet die branch terug naar één nieuwe, lege commit. Daarmee verdwijnt de hele geschiedenis van het bord uit de repository.

---

## Installatie (eenmalig, ±15 minuten)

### 1. Repository aanmaken
Maak op GitHub een nieuwe repository aan, bijvoorbeeld `procesbord`. Gebruik bij voorkeur een **aparte repository alleen voor dit bord** (zie *Beveiliging*).

- Met een gratis GitHub-account of -organisatie moet de repository **public** zijn om GitHub Pages te gebruiken. Dat is hier geen probleem: alle bordinhoud is versleuteld.
- Met GitHub Pro, Team of Enterprise kan de repository ook **private** zijn. De website zelf blijft dan wel openbaar bereikbaar; dat is ook de bedoeling, want collega's loggen alleen in met de code.

### 2. Bestanden uploaden
Kies in de repository **Add file → Upload files** en sleep de inhoud van deze map erin:

```
index.html
boards.json
.nojekyll        (verborgen bestand; mag ontbreken)
README.md
css/style.css
js/*.js
```

Klik op **Commit changes**.

### 3. GitHub Pages aanzetten
**Settings → Pages → Build and deployment**
- Source: **Deploy from a branch**
- Branch: **main** en map **/ (root)** → **Save**

Na ongeveer een minuut staat de site op `https://<eigenaar>.github.io/<repository>/`.

### 4. Token maken (fine-grained personal access token)
De app gebruikt een token om de borden op te slaan. Die token wordt **versleuteld** opgeslagen. Collega's zien hem nooit en hebben alleen de bordcode nodig.

1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Resource owner**: de eigenaar van de repository (bijv. de organisatie).
3. **Repository access**: *Only select repositories* → kies alleen de repository van het procesbord.
4. **Repository permissions → Contents: Read and write**. Andere rechten zijn niet nodig.
5. Kies een vervaldatum en maak de token.

> Bij een organisatie moet een beheerder de token soms eerst goedkeuren. Tip: maak de token aan met een apart service-account in plaats van een persoonlijk account, want commits staan op naam van de eigenaar van de token.

### 5. Eerste bord aanmaken
1. Open de site en kies **Nieuw bord aanmaken**.
2. Vul eigenaar en repository in (worden meestal automatisch herkend), plak de token en geef het bord een naam.
3. De app maakt een sterke **bordcode** (bijv. `K7QM-X2HP-9TRW`). Je mag ook een eigen code kiezen van minimaal 10 tekens.
4. Klik **Bord aanmaken**. Bewaar de code goed: zonder code is het bord niet te openen, ook niet door de beheerder.

Collega's kunnen het bord ongeveer een minuut later openen, als GitHub Pages de bordenlijst heeft bijgewerkt. Maak gerust meerdere borden aan; elk bord heeft zijn eigen code.

### 6. Delen
Geef collega's de **link naar de site + de bordcode** (bijv. via Teams), of gebruik **Delen → Kopieer link**. Die link bevat de code al.

---

## Dagelijks gebruik

| Actie | Hoe |
|---|---|
| Notitie | Dubbelklik op een lege plek, of `N` |
| Processymbool | Kies links een vorm (`O` start, `R` stap, `D` beslissing, `E` einde) en klik op het bord |
| Volgende stap, al verbonden | Selecteer een vorm en druk `Tab` (rechts) of `Shift+Tab` (onder) |
| Verbinden | Beweeg over een vorm en sleep vanaf een blauw punt naar een andere vorm. Laat je los op een lege plek, dan komt er een nieuwe stap |
| Label op lijn (Ja/Nee) | Dubbelklik op de lijn |
| Swimlane | `F`, of de knop *Start met 3 swimlanes* op een leeg bord. Dubbelklik op de naam om die te wijzigen |
| Verschuiven / zoomen | Spatie + slepen, of rechtermuisknop slepen / `Ctrl` + scrollwiel |
| Ongedaan maken | `Ctrl+Z` / `Ctrl+Y` |
| Nu opslaan | `Ctrl+S` of klik op de status links boven |

Meer sneltoetsen staan onder **⋯ → Sneltoetsen**.

---

## AI-functie

1. **AI → AI-prompt maken** en kies het soort opdracht:
   - *Nieuw proces in kaart brengen*: vul in wat je weet (doel, trigger, rollen, knelpunten …).
   - *Huidig bord aanvullen of verbeteren*: het bord gaat mee in de prompt.
   - *Knelpunten en verbeterkansen analyseren*: de AI zet notities bij de stappen (rood = knelpunt, groen = idee, geel = vraag of aanname).
   - *Werkinstructie of notulen omzetten*: plak tekst en de AI maakt er een procesplaat van.
2. Kopieer of download de prompt en plak hem in de **AI-tool die binnen MVGM is toegestaan** (bijv. Microsoft Copilot met zakelijke gegevensbescherming).
3. Kopieer het antwoord en kies **AI → AI-resultaat inladen**. De app vindt het JSON-blok zelf, ook als er tekst omheen staat.
4. Kies hoe het op het bord komt:
   - **Bord vervangen**: alles netjes opnieuw opgemaakt in swimlanes.
   - **Bijwerken, posities behouden**: bestaande onderdelen blijven op hun plek, alleen teksten en nieuwe onderdelen veranderen. Zo kun je een bestaand bord laten bewerken door AI zonder je eigen indeling kwijt te raken.
   - **Naast het huidige bord zetten**.

Alles is daarna ongedaan te maken met `Ctrl+Z`.

> Zet geen persoonsgegevens (namen van huurders, adressen, contractnummers) in de prompt. De prompt zegt dit ook tegen de AI.

Het uitwisselformaat (`mvgm-procesbord/v1`) staat volledig beschreven in de gegenereerde prompt. Onder **Exporteren → Bord in AI-formaat downloaden** krijg je het huidige bord in dat formaat.

---

## Bord leegmaken en verwijderen

- **⋯ → Bord leegmaken**: verwijdert alle inhoud. De data-branch van het bord wordt vervangen door één nieuwe, lege commit, dus de **volledige wijzigingsgeschiedenis verdwijnt uit de repository**. De code blijft geldig. Collega's zien het bord binnen ongeveer 10 seconden leeg worden. Je kunt eerst een back-up downloaden.
- **⋯ → Bord verwijderen**: haalt het bord uit de bordenlijst en verwijdert de data-branch. Daarmee zijn het bord en de code helemaal opgeheven.

Goed om te weten: GitHub kan losgekoppelde commits nog een tijd in interne caches bewaren. Volledig opschonen kan alleen GitHub Support. Omdat alles versleuteld is, is zulke oude data zonder bordcode onleesbaar. Wil je echt álles weg, verwijder dan de hele repository.

---

## Beveiliging: wat je moet weten

- **Versleuteling**: AES-GCM (256 bit). De sleutel wordt in de browser afgeleid uit de bordcode met PBKDF2-SHA256 (600.000 rondes). De code zelf wordt nergens opgeslagen.
- **De code is de toegang.** Wie de code heeft, kan het bord lezen en bewerken. Technisch kan zo iemand ook de token achterhalen. Die token mag alleen bestanden in deze ene repository wijzigen, dus gebruik een **aparte repository** en geef de token niet meer rechten dan *Contents: Read and write*.
- **Token vervangen** gaat via **Token vernieuwen** op het beginscherm (per bord). Trek daarna de oude token in op GitHub. Doe dit ook als iemand met een code uit het team vertrekt, en maak dan eventueel een nieuw bord met een nieuwe code.
- Commit-berichten zijn algemeen ("Procesbord bijgewerkt"). Namen en inhoud staan alleen versleuteld in de repository.
- De site zet `noindex`, zodat zoekmachines hem niet opnemen.
- **Overleg vóór gebruik met IT/security en de privacy officer van MVGM**, zeker als er gevoelige of persoonsgegevens op de borden komen. GitHub is een Amerikaanse dienst.

---

## Beperkingen

- **Niet volledig live zoals Miro.** Wijzigingen worden gebundeld en ongeveer elke 20 seconden opgeslagen. Collega's halen elke ±8 seconden updates op. Werken twee mensen tegelijk aan hetzelfde element, dan wint de laatste wijziging. Er zijn geen live cursors.
- **GitHub-limieten.** Opslaan telt mee voor de limiet van ±500 "content-creating requests" per uur per account (de eigenaar van de token). Dat is ruim voldoende voor kleine groepen (zo'n 2 tot 8 mensen die tegelijk bewerken). Wordt de limiet geraakt, dan wacht de app automatisch en werk je gewoon door.
- **Token verloopt.** Daarna kan niemand meer opslaan totdat de beheerder de token vernieuwt.
- Werkt in recente versies van Edge, Chrome, Firefox en Safari.

Wil je later echt realtime samenwerken (live cursors, direct zichtbare wijzigingen)? Dan kan de site op GitHub Pages blijven staan. Alleen de opslag moet dan naar een realtime dienst (bijv. Supabase, Firebase of een eigen Azure-dienst).

---

## Aanpassen

- **Huisstijl**: pas de kleuren aan bovenin `css/style.css` (`--brand`, `--brand-2`).
- **Opslagtempo**: in `js/storage.js` (klasse `Sync`: `minInterval`, `pollMs`).

## Lokaal proberen
Open `index.html` direct in de browser en kies **Demo proberen**. Het demobord wordt alleen in die browser bewaard. Werken met een bordcode kan alleen vanaf de GitHub Pages-site.

## Bestanden

| Bestand | Inhoud |
|---|---|
| `index.html` | De pagina |
| `boards.json` | Versleutelde bordenlijst (wordt door de app bijgewerkt) |
| `css/style.css` | Opmaak |
| `js/canvas.js` | Het whiteboard: tekenen, selecteren, verbinden |
| `js/model.js` | Datamodel, ongedaan maken, samenvoegen van wijzigingen |
| `js/storage.js` | Opslag op GitHub, synchronisatie, legen/verwijderen |
| `js/github.js` | Communicatie met de GitHub-API |
| `js/crypto.js` | Versleuteling met de bordcode |
| `js/ai.js` | AI-prompts, inlezen van AI-antwoorden, automatische layout |
| `js/app.js` | Schermen, menu's en dialogen |
| `js/shapes.js`, `js/icons.js`, `js/util.js` | Vormen, iconen en hulpfuncties |
