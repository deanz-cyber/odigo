# Odigo server i administracija

## Javne putanje

| Putanja | Namena |
| --- | --- |
| `/` | Odigo landing stranica |
| `/admin/` | Administracija |
| `/classic/` | Odigo Classic |
| `/mobile/` | Mobilni web i postojeći Android APK |
| `/api/` | Zajednički API klijenata |
| `/api/admin/` | Administracija uz proveru ovlašćenja za svaki zahtev |

Server koristi isti Node.js backend i SQLite bazu. Nadogradnja dodaje tri tabele za postavke, uloge i evidenciju promena. Šema naloga, kontakata i poruka ostaje kompatibilna. Classic se premešta sa `/` na `/classic/`. APK već otvara `https://odigo.run.place/mobile/`.

## Primena

Primeni `odigo-server-admin.patch` iz korena odgovarajućeg projekta, uz `git apply --check` pa `git apply`. Patch je napravljen za postojeću verziju koja već sadrži Odigo Mobile. Mobilni build se nalazi u `mobile/dist`; može se ponoviti sa `npm ci --prefix mobile` i `npm run --prefix mobile build`.

Na prvom hostu `RADAR_PUBLIC_ORIGIN` je `https://odigo.run.place`. `RADAR_DB_PATH` mora da pokazuje na postojeću trajnu bazu hostinga. Sačuvaj konzistentnu rezervnu kopiju baze pre primene. Koristi Node.js 22.13 ili noviji i postojeću javnu ulaznu tačku `radar-web.cjs`. Reverzni proksi prosleđuje stvarno ime domena i `X-Forwarded-Proto: https`. Port određuje hosting kroz `PORT`. Ove vrednosti se podešavaju u okruženju procesa.

Prvi admin se dodeljuje postojećem aktivnom nalogu komandom ispod, u istom okruženju u kojem je postavljen `RADAR_DB_PATH`. Dodela opoziva prethodne sesije tog naloga. Od tog trenutka admin dodeljuje uloge iz panela.

Pri prvom pokretanju sa šemom v6, server atomarno migrira postojeću bazu i beleži broj uklonjenih i preostalih naloga. U Admin → Users administratori mogu da izmene profil i oznake naloga, postave email i lozinku ili se prijave kao korisnik.

```sh
node operations/bootstrap.mjs email-postojeceg-admina@example.com
```

## Voice & Video Calls — interna Android beta

1. Pre primene napravi konzistentan SQLite backup (`sqlite3 "$RADAR_DB_PATH" ".backup /privatno/odigo-pre-calls.sqlite"` ako je CLI dostupan). Ne kopiraj samo glavni SQLite fajl dok radi WAL i ne menjaj `RADAR_DB_PATH`. Na prvom startu dodaju se samo tabele poziva, istorije čitanja i FCM reda za postojeću šemu 13.
2. U staging kopiji novog commita, iz korena repozitorijuma, pokreni `npm ci --prefix project --omit=dev --ignore-scripts`, `npm ci --prefix project/mobile` i `npm run --prefix project/mobile build`. Obnovljeni `project/mobile/dist` prenesi uz serverski kod; nije deo commita. cPanel Application Root ostaje serverski direktorijum sa `radar-web.cjs` (startup file), postojećim Node.js 22.13+ i istim javnim HTTPS domenom.
3. Zadrži `RADAR_DB_PATH`, `RADAR_PUBLIC_ORIGIN`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` i `ODIGO_FIREBASE_CREDENTIALS` (apsolutna putanja do postojećeg servisnog JSON-a u privatnom direktorijumu). Postavi `ODIGO_CALLS_ENABLED=0` za prvi restart kroz cPanel; zatim `1` i ponovo restartuj za test. Ako novi flag nije postavljen, koristi se `ODIGO_DEV_CALLS`. Opcioni `ODIGO_CALL_RING_SECONDS` (10–120) ima prednost nad admin vrednošću.
4. cPanel Cron Jobs: jednom u minutu, istim Node binarnim fajlom i direktorijumom kao aplikacija. Cron ne nasleđuje Passenger promenljive. U zasebnom privatnom shell env fajlu (dozvole 0600, van web root-a) upiši iste vrednosti za `RADAR_DB_PATH`, `RADAR_PUBLIC_ORIGIN`, flag i `ODIGO_FIREBASE_CREDENTIALS`. Cron ne koristi LiveKit ključ. Primer, prilagodi apsolutne putanje:

   ```cron
   * * * * * /bin/bash -c 'set -a; source /home/USER/.odigo-calls-cron.env && cd /home/USER/APP && exec /ABS/PATH/TO/node operations/calls-maintenance.mjs' >> /home/USER/odigo-calls-cron.log 2>&1
   ```

   Zahtev za poziv odmah pokušava slanje; cron nezavisno obrađuje dospele poslove i istek poziva. Cron od jednog minuta nije garancija ponovnog FCM pokušaja unutar kratkog zvonjenja. Android 2.0.4 zadržava prethodni pozivni API, ali nema nove nativne notifikacije.
5. U Admin → Overview proveri **Check LiveKit connection**; u Settings proveri voice/video prekidače i trajanje zvonjenja. Na dva fizička Androida proveri prijem u prvom planu i pri zaključanom ekranu, odbijanje, razgovor, prekid i propušten poziv. Globalni flag nije allowlista: na deljenoj produkciji omogućava pozive svim podobnim ljudskim nalozima. Za strogo zatvorenu betu ostavi ga ugašenog na javnoj aplikaciji i testiraj na izolovanoj Passenger instanci sa kopijom baze i pristupom samo za testere. Za gašenje vrati flag na `0` u Passengeru i cron okruženju, pa restartuj aplikaciju; ne vraćaj staru bazu preko novih korisničkih podataka.

Potpisani Android build kasnije, na Windowsu iz korena repozitorijuma: postavi postojeće `ODIGO_ANDROID_KEYSTORE`, `ODIGO_ANDROID_STORE_PASSWORD`, `ODIGO_ANDROID_KEY_ALIAS`, `ODIGO_ANDROID_KEY_PASSWORD` izvan Git-a i koristi JDK 21 i Android SDK. Pokreni `node release-clients.mjs android --check`, zatim `node release-clients.mjs android --ci`. Build podiže Android 2.0.4 (8) na 2.0.5 (9) i piše u `project/release/2.0.5/android/`; ne objavljuje APK. Zadrži isti produkcijski potpis i Firebase projekat radi nadogradnje.

## Administracija

- **Overview** prikazuje ukupan broj naloga, suspendovane naloge, naloge sa važećom sesijom, broj kontakata i poruka.
- **Accounts** pretražuje naloge i omogućava suspendovanje, aktiviranje, prekid sesija i promenu uloge. Operater može da upravlja običnim nalozima. Administrator upravlja ulogama, podešavanjima i evidencijom izmena.
- **Settings** menja tekst landing stranice, registraciju, pravila za poruke, broj poruka po strani, trajanje sesije, long polling, interval prisustva i pravila prijavljivanja. Podrazumevane vrednosti su u `operations/settings.json`. Promene iz panela su u bazi i važe za nove zahteve bez restarta.
- **API** prikazuje postojeće rute i operativne postavke koje na njih utiču.
- **Audit log** prikazuje vreme, nalog izvršioca, cilj i izmenu. Pregled je dostupan administratoru.

## Verifikacija i granice isporuke

```sh
node --test operations/server.test.mjs mobile/tests/api.test.mjs
npm run --prefix mobile test:ui
```

Provereno je 12 Node testova, build Mobile-a, postojeća Chromium Mobile provera i korišćenje admin panela u Chromium-u na 390×844. Provera nadogradnje koristi već upisane naloge, kontakt i poruku. Admin UI je prošao prijavu, promenu postavki, suspenziju, opoziv sesije, prikaz API-ja i evidencije izmena i odjavu.

Status javnog hosta je zasebna provera posle objave. Ova isporuka koristi postojeći SQLite i HTTP long polling. MFA, obrada prijava korisnika i upravljanje rezervnim kopijama kroz admin panel ostaju za nastavak.

## Botovi i ličnosti

U **Administration → Bots → Create Bot** izaberi **Default**, **Blank**, **From Template**, **Import JSON** ili **Clone Existing Bot**. Unesi jedinstveno ime, proveri identitet, prompt, atribute, komunikaciju, AI i raspored pa potvrdi kreiranje. Klon ne preuzima ime, avatar, identitet, razgovore ili identifikator provajdera; sekcije i privatni atributi se biraju. AI je pri kreiranju isključen.

**Bot Defaults** prikazuje aktivni podrazumevani šablon. Fabrički šablon je ugrađen u `bot-templates/default.json`: nema činjenice o osobi, koristi srpski kada ne prepozna jezik i nasleđuje globalni AI. Izmeni JSON, izaberi **Preview JSON** pa **Save**; **Restore factory defaults** vraća ugrađeni početni sadržaj. Izmena ne menja postojeće botove. Za njih odaberi **Apply defaults** u editoru ili grupno u listi.

**Personality Templates** omogućava uređivanje sopstvenih šablona, pravljenje kopije i izvoz. U editoru **Templates** koristi **Apply template** ili **Import JSON**, odaberi sekcije i režim, izaberi **Preview**, pregledaj promene pa **Apply previewed changes**. Merge dopunjava postojeći sadržaj, Replace zamenjuje izabrane prisutne sekcije, a Fill popunjava samo nepostojeće vrednosti (ne menja postojeće `false` ili `0`). **History** vraća izabranu reviziju istim tokom pregleda; čuva se do 30 prethodnih konfiguracija.

Primer prenosivog dokumenta:

```json
{
  "format": "odigo-bot-personality",
  "version": 2,
  "profile": { "language": "Srpski" },
  "config": {
    "personality_prompt": "Odgovaraj prirodno i sažeto.\nNe izmišljaj lične podatke.",
    "personality_settings": { "humor": 0, "empathy": 70 },
    "communication_settings": { "typing_indicator": false },
    "ai_overrides": { "inherit_global": true }
  }
}
```

Uvoz prihvata i stari izvoz v1 i postojeći Lana seed v1. Dokumenti ne sadrže tajne provajdera; prenosivi izvoz izostavlja njihove identifikatore i podrazumevano ne uključuje privatne i AI-only atribute. Ako pregled prijavi zanemarenu referencu provajdera, izaberi provajdera u **AI Settings**, ne u JSON-u.

**Lana:** otvori postojeću Lanu u **Bots**, pa **Templates → Apply template → Lana → Merge**. Uključi privatne i AI-only atribute da preuzmeš kompletnu ličnost. Izaberi **Preview**, proveri izmene i potvrdi sa **Apply previewed changes**. To ne pravi drugi nalog niti menja avatar, razgovore ili aktivaciju.

**AI:** postavi provajdera, model i kredencijale u globalnoj administraciji za AI. Bot može da nasledi tu konfiguraciju ili koristi lokalno izabrani provajder/model i sopstvene parametre generisanja. **Activate Bot** i **Enable AI** proveravaju konfiguraciju i kredencijale; status dostupnosti dodatno zavisi od rasporeda. **Test Chat → Validate offline** ne šalje zahtev. Slanje u test četu koristi isti AI adapter i može imati trošak, ali ne upisuje poruke u stvarne razgovore. Za grešku proveri globalni AI, dostupnost provajdera, model, kredencijale i budžet.

### CLI i primena

U istom serverskom okruženju u kojem je podešen `RADAR_DB_PATH`:

```bash
bash ~/odigo/seed-bot.sh --list
bash ~/odigo/seed-bot.sh lana --dry-run
bash ~/odigo/seed-bot.sh lana
bash ~/odigo/seed-bot.sh lana --bot-id <uuid>
bash ~/odigo/seed-bot.sh --default --bot-id <uuid>
bash ~/odigo/seed-bot.sh --file ./personality.json --bot-id <uuid>
bash ~/odigo/seed-bot.sh lana --create --name "Lana test"
```

Za Windows pokreni `node project/operations/seed-bot.mjs` sa istim argumentima. Za više aktivnih administratora navedi `--admin <uuid>`. Za više botova sa imenom Lana navedi `--bot-id <uuid>`. Podržan je i stari poziv `node project/operations/seed-bot.mjs <seed.json> <admin-id> [--overwrite]`, uključujući zaštitu revizije. Launcher učitava `~/odigo/.env` ako postoji; već izvezene promenljive imaju prednost. Ako servis dobija okruženje spolja, CLI pokreni sa istim izvezenim vrednostima. Za čuvanje lokalnih izvoza koristi direktorijum izvan repozitorijuma.

Posle konzistentne rezervne kopije primeni verziju komandom `bash ~/deploy-odigo.sh --apply`. Aplikacija prilikom startovanja migrira postojeću bazu sa šeme 11 na 12. CLI namerno zahteva postojeću bazu i završenu migraciju. Ako prijavi staru šemu, proveri da aplikacija koristi istu putanju baze i da je uspešno pokrenuta nova verzija. Generisani `project/tmp/` se ne prati u Gitu.
