# Odigo Android — tehnički audit

## Početno stanje

Android 2.0.2 (versionCode 6) već je imao Capacitor 7.6.11, ugrađeni web klijent, sačuvanu sesiju, istoriju, long polling i Firebase kanal za Android beta izdanja. Admin je već mogao da objavi ili povuče izdanje. Privatne poruke nisu imale FCM registraciju niti dostavu u pozadini. Nacrt razgovora i ponovni pokušaj posle greške nisu dosledno zadržavali tekst i identitet zahteva. Android Enter i sistemski Back nisu pouzdano pratili ponašanje uređivača i dijaloga. Dva stara testa pretpostavljala su uklonjena demo podešavanja i automatski dostupna četiri demo bota; sada proveravaju važeći ugovor. Kreiranje i aktivacija stvarnih botova ostaju pokriveni odvojeno.

## Izmene i granice provere

| Oblast | Rezultat |
| --- | --- |
| FCM i privatnost | Autentifikovana registracija po sesiji i instalaciji, rotacija tokena, odjava i promena naloga; slanje pojedinačnim uređajima primaoca umesto na topic. Podrazumevano obaveštenje nema sadržaj poruke; opcioni pregled zahteva pristanak. Odvojeni kanal za poruke; postojeći topic `odigo_android_beta` je zadržan. |
| Backend i SQLite | Aditivna migracija 12 → 13: uređaji, trajni red isporuke i zbirna statistika. Posao se upisuje sa porukom, kroz zajednički put za korisnike i AI botove. Duplikati zahteva ne stvaraju nove poslove; već pročitane poruke se preskaču; prolazne greške se ponavljaju, a nevažeći tokeni se uklanjaju. Test migracije koristi privremenu bazu i proverava postojeću istoriju, sesiju i isporuku preko lažnog transporta; produkciona baza nije otvarana. |
| Android i UI | Klik na obaveštenje proverava lokalno vezivanje i autentifikovanu istoriju pre otvaranja razgovora. Obaveštenja se grupišu po razgovoru i uklanjaju po čitanju; za otvorenu aplikaciju ostaje postojeći in-app signal. Android kanali upravljaju zvukom i vibracijom u pozadini; Odigo zvuk je i dalje ugrađen za upotrebu u aplikaciji. |
| Pouzdanost | Stabilni ID ponovljenog slanja, sačuvan nacrt, zaštita od paralelnog slanja, Enter uz IME zaštitu, Back za aktivni UI, obnavljanje sinhronizacije na povratku mreže/aplikacije i pauza kada je Android klijent skriven. Kompajlirano; trajanje baterije, agresivna OEM ograničenja i fizička tastatura nisu mereni. Android force-stop nije zaobiđen. |
| Admin | Zbirna dijagnostika konfiguracije, uređaja, reda i ishoda, bez tokena, ključeva i sadržaja poruka. Brojač slanja može potvrditi prihvatanje zahteva u FCM-u, ne prijem na telefonu. |

## Izvršene provere

- Node: 34/34 (API, SQLite, Admin i release). Playwright: glavni suite je prošao, uključujući prikaz telefona i desktopa, Radar, poruke, zvuk, sesiju i odjavu; zasebna provera release panela takođe je prošla. Uklonjena je i zastarela pretpostavka browser testa da postoje lažni odgovori demo profila; test sada proverava pravi razgovor i odbijanje starog demo ID-ja.
- Dodatni Playwright Graph/Trending test prošao je samostalno na web i mobilnom prikazu. Pri paralelnom izvršavanju prvi pokušaj je uzorkovao isti kadar više puta i pao na vremenskoj proveri.
- Web i ugrađeni Android buildovi, `cap sync android`, `:app:assembleDebug` i `:app:testDebugUnitTest` uspešni. Native unit zadatak nema pokrivenost stvarne Firebase dostave.
- AVD Pixel 6/API 35 nije postao dostupan za instalaciju preko ADB-a ni sa softverskim pokretanjem. Pokretanje i Back na emulatoru, fizički uređaji i produkcioni FCM nisu verifikovani.

## Paket i izdavanje

- Debug APK: `project/mobile/android/app/build/outputs/apk/debug/app-debug.apk`. Paket `place.run.odigo.mobile`, verzija 2.0.2 (6), min SDK 23, target SDK 35. Potpis za debug verifikovan; SHA-256 ugrađenog `app.js` odgovara Android web buildu. Debug APK nije zamena za produkcioni potpisani paket niti za test nadogradnje.
- Release dry-run izračunao je 2.0.3 (7). `node release-clients.mjs android --ci` zaustavljen je jer nedostaju `ODIGO_ANDROID_KEYSTORE`, `ODIGO_ANDROID_STORE_PASSWORD`, `ODIGO_ANDROID_KEY_ALIAS` i `ODIGO_ANDROID_KEY_PASSWORD`. Nema potpisanog release APK-a.
- Server: napravi konzistentnu rezervnu kopiju i potvrdi da `RADAR_DB_PATH` pokazuje na postojeću aktivnu SQLite bazu. U okruženju procesa postavi `ODIGO_FIREBASE_CREDENTIALS` na putanju servisnog naloga za isti Firebase projekat; fajl ostaje van Gita i web direktorijuma. Primena: `bash ~/deploy-odigo.sh --apply`. Aplikacija migrira bazu pri startu.
- Android release: pokreni `node release-clients.mjs android --ci` iz korena repozitorijuma sa originalnim potpisom. U Admin → Releases proveri paket/verziju/kanal i potpis, potom objavi izdanje kada test nadogradnje i proba na dva korisnička naloga prođu. Objava i deploy nisu izvršeni.
- Za potvrdu stvarne dostave proveri FCM i dva fizička uređaja: foreground, background i hladan start, dozvolu odbijenu pa odobrenu, klik u tačan razgovor, odjavu/promenu naloga, odgovor bota, ponovno povezivanje i izdanje sa istim produkcionim potpisom. Lokalna simulacija ne dokazuje nijednu od tih produkcionih provera.
