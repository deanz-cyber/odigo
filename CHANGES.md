# Promene u v0.2.0

- `project/mobile/src` dodaje privatne grupe kontakata, teme Mobile prikaza, upamćene Friends Finder filtere, pokazatelje prisutnih u Channels i rang tema u Trending.
- `project/server.mjs` i `project/radar-storage.mjs` dodaju API i dve SQLite tabele za privatne grupe i pripadnost kontaktima. Postojeće korisničke tabele, autentikacija i HTTP long polling ostaju kompatibilni. Izmena Classic klijentskih fajlova nema.
- `project/mobile/tests` proverava funkcije, dozvole grupnog API-ja, stvarne WAV događaje i oba mobilna viewporta.
- `mjs/install-mobile.mjs`, `mjs/install-baseline.json`, `patch/backend.patch`, `UPDATE-LOCAL.cmd` i `mjs/test-install.mjs` obuhvataju prvu instalaciju, zaštitu lokalnog koda i migraciju sa v0.1/v0.1.1.
- `project/mobile/dist` sadrži izgrađen web modul. `project/mobile/android` sadrži Capacitor/Gradle projekat za izradu Android builda.
