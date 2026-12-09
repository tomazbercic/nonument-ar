# AR točka, različica 0.5 (2026-11-28)

Spletni prikaz 3D objekta na resnični lokaciji. Brez aplikacije, brez plačljivih storitev.

- `index.html?id=oznaka` ogled: QR, kamera, sidranje na tablo ali fasado, žiroskop drži položaj, ko tarča ni v kadru
- `admin.html` vnos: model GLB, tarča (tabla s QR ali fotografija fasade), postavitev v metrih, izvoz paketa
- `locations/oznaka/` podatki ene točke; seznam je v `locations/index.json`

Objava: vsebino mape naloži na gostovanje s HTTPS (kamera drugače ne deluje), na primer GitHub Pages.
Demo tabla ima v QR kodi začasen naslov. Po objavi jo je treba v `admin.html?id=demo` izvoziti znova s pravim naslovom.

Koordinate: izhodišče je središče tarče, x desno, y gor, z iz stene proti gledalcu, enote so metri.

Preverjeno v brskalniku s simulirano kamero. Na telefonu (iPhone, Android) še ne.
Knjižnice: three.js 0.149, MindAR 1.2.5 (kot kamere in doseg sta nastavljiva), qrcode-generator, fflate. Vse z licenco MIT.
