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
