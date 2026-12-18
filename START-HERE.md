# Odigo Mobile v0.2.0 — test build

## Windows

Za čistu probu raspakuj paket u poseban folder, pa pokreni `RUN-LOCAL.cmd`. Otvara [Odigo Mobile](http://127.0.0.1:18765/mobile/) sa izdvojenom SQLite bazom. Potreban je Node.js 24. Ako port 18765 već koristi prethodni server, zaustavi taj server pre probe.

Nadogradnja postojeće instalacije pravi rezervne kopije baze i zamenjenih fajlova:

- Ako je projekat u `D:\var\tragac\radar-chat`, zaustavi njegov Node server, pokreni `INSTALL-MOBILE.cmd`, pa ponovo pokreni postojeći server. Installer može primiti drugu putanju projekta kao argument. Ako koristiš `RADAR_DB_PATH`, koristi istu vrednost tokom instalacije.
- Ako si koristio `RUN-LOCAL.cmd` iz starog raspakovanog paketa, zaustavi ga pa prevuci **stari raspakovani folder** na novi `UPDATE-LOCAL.cmd`. Ponovo pokreni `RUN-LOCAL.cmd` iz starog foldera. Nadogradnja koristi njegovu postojeću probnu bazu.
- Postojeći Classic prikaz je na `/`. Mobile koristi `/mobile/`. Neusklađene lokalne izmene zaustavljaju instalaciju pre upisa.

Samoraspakujući `.mjs` paket je alternativni format za probu preuzimanja. Ako koristiš njega, pokreni `node odigo-mobile-v0.2.0-setup.mjs`, pa u napravljenom folderu `Odigo-Mobile-0.2.0` pokreni `RUN-LOCAL.cmd`. Raspakivač pravi nov folder i ostavlja postojeće fajlove na mestu. Uključuje i izvorni Android projekat. Gotov APK se nalazi u ZIP izdanju.

## Android

APK je razvojni build. Koristi postojeći Node server preko HTTPS adrese `https://odigo.run.place/mobile/` koja je upisana u paket. Potrebno je objaviti isporučeni server i web modul na toj adresi pre upotrebe na telefonu. Za drugo odredište postavi `ODIGO_MOBILE_URL` pri build-u. Lokalne browser provere pokreću se odmah. Fizički Android uređaj i produkcioni hosting nisu testirani.

## Build i testovi

- `BUILD-MOBILE.cmd` ili `bash project/mobile/build.sh` obnavlja gotov React/TypeScript/Vite build.
- `BUILD-ANDROID.cmd` ili `bash project/mobile/build-android.sh` gradi debug APK uz JDK 21, Android SDK Platform 35 i Build-Tools 34.0.0.
- `npm --prefix project/mobile test` pokreće API testove.
- `bash project/mobile/test-ui.sh` priprema Chromium i pokreće integracioni test sa dva naloga i audio proverom.
- `node mjs/test-install.mjs <raspakovani-originalni-projekat>` proverava instalater. Putanje `ODIGO_PREVIOUS_PROJECT` i `ODIGO_PREVIOUS_PROJECT_2` mogu pokazivati na `project` iz v0.1 i v0.1.1 za testove nadogradnje.

## Granice test verzije

Direktne poruke, URL, istorija, arhiva i svih pet postojećih zvučnih događaja rade kao u prethodnoj mobilnoj verziji. Grupe organizuju privatne kontakte. Channels i Trending koriste online vidljivost i poznate teme, uz izostavljene demo profile iz brojeva prisutnih. Radar zajednice su označene kao simulirane. Javni chat room servis, pozivnice, fajlovi, OS push, Block/Access liste i vernost maketama od 99% ostaju otvoreni. Classic tema i specifične mogućnosti postojećeg Electron klijenta dostupne su preko starog prikaza.
