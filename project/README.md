# Radar Chat

Desktop glasnik sa radarom za pronalaženje sagovornika. Strelica levo od **GO** otvara kriterijume. Možeš izabrati teme i dodati kriterijume profila. **GO** prikazuje aktivne korisnike i demo profile koji ispunjavaju kriterijume.

## Pokretanje

Iz roditeljskog foldera pokreni:

```powershell
node radar-chat/server.mjs
```

Otvori [Radar Chat](http://127.0.0.1:18765). Izaberi **Registruj se** i unesi nadimak, email i lozinku. Lokalni nalog je odmah spreman za upotrebu. Za razgovor između dva prozora koristi dva naloga. Opcija **Zvuk** uključuje zvuk radara i dolaznih poruka.

U desktop aplikaciji označi **Zapamti lozinku** da se podaci sačuvaju šifrovano i da se glavni prozor pri sledećem pokretanju automatski prijavi. Posle klika na **Odjavi se** sačuvana polja se popune, a prijavu ponovo pokrećeš ručno. Dodatni prozor otvoren preko `Ctrl+N` traži ručnu prijavu, pa u njemu možeš koristiti drugi nalog. Pri uspešnoj prijavi sa isključenom opcijom desktop aplikacija briše ranije sačuvane podatke. U web pregledaču njihovo čuvanje i automatsko popunjavanje zavise od menadžera lozinki pregledača.

Za desktop prozor dvaput klikni na `Pokreni Radar Chat.bat`. Na novom računaru prvo pokreni `npm install` iz ovog foldera. U aplikaciji pritisni `Ctrl+N` za drugi prozor na istom lokalnom serveru. U meniju „Tema“ možeš da biraš između retro plave, zelene i Odigo Classic teme.

### Proba na telefonu

Na ovom računaru pokreni `Pokreni Radar Chat LAN.bat` i na uređaju na istoj mreži otvori [Radar Chat LAN](https://192.168.0.13:18766/). Uređaj treba da veruje javnom sertifikatu `Radar Chat LAN CA.cer`. Privatni ključ je u korisničkom folderu `%LOCALAPPDATA%\RadarChat\lan-tls`.

Za drugu adresu pripremi PEM sertifikat i ključ koji odgovaraju IPv4 adresi računara, pa podesi putanje pri pokretanju:

```powershell
$env:RADAR_LAN_IP = '192.168.0.13'
$env:RADAR_PORT = '18766'
$env:RADAR_TLS_CERT = 'D:\putanja\radar-cert.pem'
$env:RADAR_TLS_KEY = 'D:\putanja\radar-key.pem'
node server.mjs
```

Na telefonu i računaru otvori HTTPS adresu koju server ispiše i prijavi se različitim nalozima. `Ctrl+C` zaustavlja probu. Desktop aplikacija se samostalno pokreće na lokalnoj adresi računara.

Prečica `Ctrl+Shift+M` menja širinu desktop prozora između prikaza telefona i širokog prikaza. U uskom prikazu koristi donju navigaciju, a strelica pored **GO** otvara fioku sa kriterijumima.

### Javni HTTPS pristup

Za web aplikaciju koristi Node.js 22.13 ili noviji sa ugrađenim `node:sqlite`. U cPanelu postavi `radar-web.cjs` kao početnu datoteku, `RADAR_PUBLIC_ORIGIN=https://odigo.run.place` i `RADAR_DB_PATH=/home/odigo/.radar-chat/radar-chat.sqlite`. SQLite fajl je u privatnom delu korisničkog naloga i održava se odvojeno od fajlova aplikacije. Svi procesi aplikacije koriste istu putanju do baze. Paket sadrži jedinu biblioteku potrebnu za prijavu starim lozinkama.

Za prenos na produkciju pokreni `Napravi produkcioni paket.bat` iz glavnog foldera projekta. ZIP se pravi u `production-archives` i sadrži web aplikaciju, statičke resurse, vendored biblioteku i alat za uvoz podataka. Ne uključuje `node_modules`, lokalnu bazu, tajne, razvojne materijale ni arhivirane ZIP fajlove. Na hostingu podesi `radar-web.cjs` kao početnu datoteku i produkcione vrednosti okruženja; arhiva ne sadrži bazu niti sertifikate.

Web server za domen završava TLS, preusmerava HTTP na HTTPS i prosleđuje originalni `Host`. Za HTTPS zahteve do Node.js procesa postavlja `X-Forwarded-Proto: https` umesto vrednosti dobijene od klijenta.

Radar prikazuje do osam članova po stranici u postojećim temama, odnosno deset u Odigo Classic temi prema originalnom skinu. Leva i desna strelica ispod radara menjaju stranicu rezultata, a novi klik na **GO** pokreće pretragu od prve stranice. [Mobilni mokap](mokap-mobile-first.png) prikazuje raspored sa ikonama za kriterijume, profil, zvuk i donju navigaciju.

Podrazumevana tema je **Čelično plava**, prema [izabranom mokapu](mokap-celicno-plava.png). Desktop aplikacija se otvara u uskoj širini. **All Topics** i strelica u redu ispod radara otvaraju iste kriterijume.

Klik na člana odmah otvara razgovor u sredini ekrana. **×** zatvara prozor i vraća na prikaz iz kog je otvoren. **‹ Radar** vraća direktno na radar i zadržava poslednje rezultate pretrage.

U **Moj profil → Izaberi avatar** dostupne su galerije 0–9 i ranija galerija **Radar Chat**. Miš ili strelice označavaju portret. Klik, dodir ili Enter čuvaju izbor i zatvaraju birač. Escape zatvara birač bez izmene. Na radaru se avatar prikazuje pri prelasku mišem preko oznake člana ili kada oznaka dobije fokus tastaturom. U spisku ljudi i u razgovorima avatar je stalno vidljiv. Opcija **Podrazumevani avatar** vraća sliku dodeljenu profilu.

Nova poruka pokreće animaciju žute koverte. U spisku **Razgovori**, **×** premešta razgovor u tvoju **Arhivu**. **Vrati** ga vraća na glavni spisak, kao i nova dolazna poruka. Arhiva i poruke ostaju sačuvane posle odjave.

Broj nepročitanih poruka vidi se pored sagovornika i ostaje sačuvan posle odjave. Razgovor označava poruke kao pročitane kada ih učita dok je otvoren i vidi se na ekranu. Arhiviranje razgovora zadržava oznaku nepročitanih poruka. Poruke iz istorije koje su postojale pre migracije na ovaj sistem evidentirane su kao pročitane.

U Odigo pseudokodu `Button.wav` (zvuk 2) prati otpuštanje `CNwButton` (`OdigoUI.dll.c:17263-17268`), a `WingOpen.wav` (zvuk 42) prati promenu stanja `CSlidingWnd` (`Odigo.exe.c:28007-28010`). Classic dugmad i krilo koriste te potvrđene događaje; postojeća potvrda slanja poruke takođe zadržava `Button.wav`. Mapiranja `GoRadar.wav`, `GoEnd.wav` i `MsgArrived.wav` na događaje radara/poruka ostaju INFERRED prema nazivima i kontekstu iz [audio-events.json](resource-lab/specification/audio-events.json), ne predstavljaju potvrđenu originalnu vezu. Kada više novih poruka stigne pri istom osvežavanju, obaveštenje pušta zvuk jednom. `LoadClient.wav` se ne vezuje za pokretanje web aplikacije, jer izvor potvrđuje samo originalni startup nakon splash ekrana. Aplikacija učitava zvukove pri otvaranju. Ako pregledač čeka prvi dodir ili klik, primljeno obaveštenje čeka aktiviranje. Kontrola **Zvuk** služi za aktiviranje i utišavanje.

## Tehnologija

SQLite čuva naloge, profile, poruke, arhivu, nepročitano i sesije. Pristup bazi je u `radar-storage.mjs`. Node proverava prijavu i ograničava pristup porukama na učesnike razgovora. Lozinke novih naloga se heširaju pomoću scrypta. Stari bcrypt heš se zamenjuje posle uspešne prijave.

- **Windows klijent:** Electron uz postojeći HTML, CSS i JavaScript. Electron daje isti prikaz na podržanim računarima i omogućava sistemsku traku, obaveštenja i instalacioni paket.
- **Aplikativni server:** Node koristi autentifikovane HTTP zahteve koji čekaju na promenu u lokalnoj bazi. Rezervno osvežavanje preuzima poruke ako duži zahtev ne prođe. Dva ponuđena sajta na radaru su simulacije.

### Prebacivanje postojećih podataka

1. Pripremi paket u zasebnom folderu aplikacije. Dogovori kratak prekid upisa na prethodnom sajtu dok se kopira konačno stanje.
2. U Supabase SQL Editoru kao vlasnik projekta izvrši [upit za izvoz](migration/export-supabase.sql) i preuzmi rezultat kao JSON. Fajl sadrži privatne poruke i heševe lozinki. Drži ga u privatnom folderu van document root-a.
3. Pre prvog pokretanja nove verzije uvezi podatke u praznu ciljnu bazu:

   ```bash
   RADAR_DB_PATH=/home/odigo/.radar-chat/radar-chat.sqlite node radar-import.mjs /home/odigo/private/radar-export.json
   ```

4. Uporedi broj uvezenih naloga, profila, poruka i zapisa o čitanju sa izvozom. Zatim prebaci cPanel aplikaciju na novi folder i proveri prijavu postojećim nalogom, istoriju i `/api/backend-status`.

Uvoz je jedna transakcija i odbija bazu koja već ima naloge. Sesije sa prethodne platforme završavaju se ponovnom prijavom. Nakon provere čuvaj rezervnu kopiju baze u privatnom prostoru. Kopiju aktivne SQLite baze napravi preko SQLite backup API-ja ili nakon zaustavljanja aplikacije i zatvaranja veza prema bazi.

## Plan razvoja prema Ghidra izvozu

Postojeća verzija ima naloge, radar sa simuliranim sajtovima, privatne tekstualne poruke, istoriju i arhivu. Za svaku narednu funkciju zabeleži ulazni događaj, korisničku reakciju i način provere. Naziv funkcije u pseudokodu je polazište. Redosled koraka i zvuk proveri u pozivima i, kada je moguće, u lokalnoj instalaciji.

| Redosled | Funkcija u Radar Chatu | Polazište u izvozu | Provera |
| --- | --- | --- | --- |
| 1 | **Čet uživo i trajno nepročitano.** Implementirani su obaveštenja o novim porukama i dopuna istorije posle prekida veze. | `OdigoEngineDll.dll` · `OdigoApiCall_SendInstantMessage` (`10007203`), `OdigoApiCall_IMInstantMessageArrived` (`10007efc`). | Telefon bez veze primi propuštenu poruku jednom po povratku. Oznaka ostaje posle ponovne prijave i skida se pri čitanju. |
| 2 | **Kontakti, grupe i privatnost.** Dodati zahteve i statuse kontakata, grupe, blokiranje i nevidljivi režim. | `OdigoEngineDll.dll` · `OdigoApiCall_AddFriend`, `OdigoApiCall_AddFriendGroup`, `OdigoApiCall_IMFriendStatusChanged`, `OdigoApiCall_AddIgnoreList`. | Dva naloga prođu tok zahteva i blokiranja. Pravila važe i pri pretrazi i pri slanju poruke. |
| 3 | **People Finder na stvarnim sajtovima.** Prikazati prisutne korisnike prema izabranim kriterijumima. Dodatak za pregledač deli domen kad korisnik uključi tu opciju. | `OdigoEngineDll.dll` · `OdigoApiCall_SendPeopleFinderQuery` (`10007079`) i `OdigoApiCall_SearchUsers` (`10008106`). | Dva korisnika na istom domenu dobiju očekivane rezultate. Proveriti praznu pretragu, filtere i ponašanje posle isključivanja deljenja. |
| 4 | **Pozivi i bogatiji razgovori.** Prvo poziv za razgovor i odgovor, zatim prilozi, grupne sobe i glasovne poruke. | `OdigoEngineDll.dll` · `OdigoApiCall_UpdateChatMode`, `OdigoApiCall_NotifyFileResponse`, `CVoiceChatInvDataSection`. Ovi simboli su polazište za dalju analizu. | Poziv može da se prihvati ili odbije. Svaki ishod ima vidljiv status. Pristup sobi i prilozima proveriti sa trećim nalogom. |
| 5 | **Windows i mobilna obaveštenja.** Sistemska traka, obaveštenja kad razgovor nije otvoren i instalacioni paket sa sopstvenom grafikom Radar Chata. | `Odigo.exe.c` · inicijalizacija `TrayIncomingMessage`; postojeći Radar Chat Electron klijent. | Proveriti obaveštenje pri radu u pozadini i otvaranje pravog razgovora sa računara i telefona. |

Za javnu betu proveriti ponašanje sesija na cPanelu posle restarta. Automatski oporavak lozinke je zasebna funkcija.

## Referenca za ponašanje Odiga

Lokalna instalacija je u `C:\tmp\Odigo`, a Ghidra pseudokod u `D:\Ghidra\Odigo-export\pseudokod`. `Odigo.exe` daje tragove o dijalozima, `OdigoMsg.dll` o vrstama poruka, `OdigoEngineDll.dll` o izvornom toku obrade, a `OdigoNet.dll` o transportu. Za svaku funkciju koju preuzimamo u novi dizajn beležimo šta korisnik radi, šta vidi i šta treba da se dogodi sa podacima.

Emotikoni, animacija koverte i slika dugmeta radara nalaze se u folderu `assets`, tako da su dostupni i na hostingu. Retro plava tema crta sopstvene panele i radar.

### Odigo Classic

Opciona **Odigo Classic** tema koristi [odigo-classic.css](odigo-classic.css), parsirane parametre originalnog skina u [skin.json](assets/odigo-classic/skin.json) i PNG grafiku u `assets/odigo-classic/`. Konverzija čuva dimenzije bitmapa i primenjuje transparentnu boju skina `RGB(255, 0, 0)`. Server izlaže grafiku kao statičke resurse; API, baza i autentifikacija nisu menjani.

`MainBkg` je klijentska površina 188×362, a `MainCaption` je zasebnih 188×20 px; kompletan prozor je zato 188×382. Rekonstrukcija postavlja glavnu karticu na (4,40) veličine 179×232, radar na 179×212 sa centrom (89,108) i poluprečnikom 75, GO na (57,187) sa stanjem širine 65 px, dolazni indikator na `INCOMING_MSG_XY` (4,309), profil na (3,333), i statusnu traku 125×11 na (32,367). `MainAdsBack` popunjava originalnu oblast (34,275)–(154,365). Filter panel je 202×318 i otvara se levo od glavnog prozora, kao u pseudokodu. Ostale teme zadržavaju osam rezultata po stranici i postojeći raspored.

Redosled kartica ostaje Graph, Search, Radar, Content, Friends prema eksplicitnom zahtevu. `FUN_00412128` u `Odigo.exe.c` potvrđuje ID-jeve i pripadajuće sprite-ove, ali dostupni dokazi ne utvrđuju konačan redosled prikaza. [reference-layout.html](resource-lab/specification/reference-layout.html) prikazuje Friends, Search, Graph, Radar, Content, dok [UI_SPECIFICATION.md](resource-lab/specification/UI_SPECIFICATION.md) označava redosled/pozicije kao INFERRED. Neslaganje je otvoreno; implementacija zadržava izričito traženi redosled, bez tvrdnje da je originalno potvrđen. `IncomingMsgBtn` je zasebno postavljen na `INCOMING_MSG_XY` kao indikator dolaznih poruka, nikada kao kartica. Radar i Friends vode na postojeće funkcije Radar i Kontakti. Graph, Search i Content prikazuju originalne onemogućene sprite-ove jer njihove funkcije nisu implementirane. Razgovori ostaju dostupni zasebnim modernim dugmetom bez originalnog tab sprite-a. All Topics, brzi status i dugme Razgovori su moderne adaptacije; `CategorySelectorButton` nije dodeljen All Topics dugmetu jer pseudokod taj resurs vezuje za `IDS_SK_FILTER_SELECTORS_XY`, ne za glavni prozor. Originalni chat-mode selektori nisu mapirani na Razgovore.

Potvrđena geometrija glavnog prozora je 188×382: `MainCaption` 188×20 na vrhu i klijentska pozadina `MainBkg` 188×362 ispod nje. U prikazu 1:1 kartice počinju na (4,40), radar je 179×212 na (4,60), GO dugme je 65×23 na (61,247) u koordinatama prozora (skin koordinata (57,187) relativno na radar-panel), krilo je 25×45 na (-2,238), indikator poruka 28×24 na (4,309), Options 29×41 na (3,333), a statusna traka 125×11 na (32,367). `MenuBack.png` i ikona 16×16 koriste potvrđene položaje (20,25) i (11,5). Glavna oblast oglasa koristi `MainAdsBack.png` na (34,275), dimenzija 120×90.

Stanja dugmadi slede potvrđeni prioritet iz `CNwButton::GetButtonAttrib` (`OdigoUI.dll.c:17676-17704`): Disabled (3) > Pressed (1) > Checked/Focused (4) > Hover (2) > Normal (0). Petostanjska traka kartica koristi odgovarajuće okvire; mapiranje generičkih stanja na konkretno stanje izabranog taba ostaje INFERRED. Kod traka sa tri ili četiri okvira nedostajuća stanja se vraćaju na normalni okvir, kao u `sprite-states.json`. GO koristi četiri okvira, a tekst je pomeren za (0,-2) i menja potvrđene boje enabled/disabled. Caption koristi Tahoma bold 14 px i boju `#d7e2eb`. Boja senke naslova je poznata (`#39485b`), ali njen pomeraj nije; senka je zato izostavljena, a ne nagađana.

Radar zadržava najviše 10 korisnika po klasičnoj stranici; postojeće strelice omogućavaju pristup ostalim rezultatima kao moderna adaptacija. Animacija koristi potvrđene parametre: centar (89,108), poluprečnik 75, sektor 40°, početni ugao 50°, boju `RGB(31,109,250)`, `beamPattern.bmp` 8×8 i interval 80 ms. Korak 5° izveden je iz punog obilaska i intervala; prikaz pozicija korisnika ostaje postojeći privremeni ugaoni algoritam, jer izvorni slotovi i značenje udaljenosti ostaju UNKNOWN. Originalni bitmapovi za strelice stranica nisu potvrđeni, pa se ne koriste pretpostavljeni `NavigateUp/Down` sprite-ovi.

Preostala odstupanja: senka naslova izostavljena zbog nepoznatog pomeraja; tačan redosled kartica nije rešen između izvora; Graph/Search/Content i originalni chat-mode selektori nisu funkcionalno implementirani; partner slotovi i udaljenosti nisu rekonstruisani. `server.mjs` jedino dodaje `WingOpen.wav` u statički sound allowlist; API, baza, autentifikacija i komunikaciona logika nisu menjani. Resource Lab rezultati ostaju read-only i neizmenjeni.

Moderni model profila ne sadrži originalni Odigo GID domen niti numeričke kodove prisutnosti. Zato se izbor originalnog partner sprite-a prema GID-u i originalnih šest statusnih stanja ne mapiraju na moderno polje `site` ni na nazive statusa. Postojeće muške/ženske siluete i kontrole statusa ostaju nepromenjene. Radar koristi postojeći ugaoni raspored tačaka sa potvrđenim centrom i poluprečnikom; originalna aplikacija čuva zasebne pozicije partnera koje nemaju odgovarajuće polje u sadašnjem modelu. To su eksplicitna odstupanja, ne pretpostavljene ekvivalencije.

Originalni avatar je broj `FaceID` u `CUserDetails` (`OdigoMsg.dll` · `GetFaceID` na `10001e7f`, `SetFaceID` na `10001e8a`). `CDataStorage::GetGalleryFolder` u `OdigoShared.dll` pokazuje folder galerije, a `Odigo.exe.c` koristi galerijsku bitmapu kao listu slika. Radar Chat primenjuje istu ideju čuvanjem broja izabrane slike uz profil i pogodnim prikazom sopstvene galerije.

U originalu `Odigo.exe:004764d3` pri pokretanju People Finder upita poziva zvuk `0x0f`, a `Odigo.exe:00476031` pri obradi pristiglog rezultata može pozvati `0x11`. Tabela zvukova modula `OdigoEngineDll.dll` mapira ih na `GoRadar.wav` i `GoEnd.wav`; veza između tih poziva i radar događaja ostaje INFERRED. Lokalni uzorci u folderu `audio`, uključujući `WingOpen.wav`, pretvoreni su iz IMA ADPCM u PCM radi reprodukcije u Electronu.
