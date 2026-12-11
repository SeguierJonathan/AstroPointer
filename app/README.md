# Application AstroPointer

Application en **HTML / CSS / JavaScript** (sans framework ni étape de build), emballée pour Android
avec [Capacitor](https://capacitorjs.com).

```
app/
├── www/                 ← le code de l'app (c'est ici qu'on travaille)
│   ├── index.html
│   ├── css/style.css
│   └── js/
│       ├── main.js      interface, navigation, pilotage
│       ├── astro.js     calculs : temps sidéral, az/alt, Soleil, Lune, planètes
│       ├── catalog.js   étoiles brillantes, Messier, tracés de constellations
│       ├── skymap.js    carte du ciel (canvas)
│       ├── mount.js     liaison WebSocket avec l'ESP32 + monture simulée
│       ├── sensors.js   orientation du téléphone et GPS
│       └── settings.js  réglages (localStorage)
├── android/             projet Android généré par Capacitor
└── capacitor.config.json
```

## Développer sur le PC

```bash
npm install
npm run dev          # http://localhost:5173
```

Dans **Réglages**, coche « Monture simulée » pour tester sans ESP32.
Liens directs utiles : `/#objets`, `/#controle`, `/#reglages`, `/?cible=jupiter`.

Sur PC il n'y a ni boussole ni gyroscope : le réticule « Téléphone » n'apparaît que sur un vrai téléphone.

## Construire l'APK

```bash
npm run apk          # → android/app/build/outputs/apk/debug/app-debug.apk
```

Ou `npm run open` pour ouvrir le projet dans Android Studio et lancer sur un téléphone branché en USB.

Après chaque modification de `www/`, refaire `npm run sync` (inclus dans `npm run apk`).

## Mettre à jour la version en ligne

```bash
npm run pages        # publie www/ sur la branche gh-pages (après avoir commité)
```

→ https://seguierjonathan.github.io/AstroPointer/

## Notes techniques

- La page est servie en `http://localhost` dans l'app (`androidScheme: "http"`) : c'est un contexte
  sécurisé pour le GPS et les capteurs, et le WebSocket non chiffré vers l'ESP32 n'est pas bloqué.
- Orientation : évènement `deviceorientationabsolute` (référence nord magnétique), corrigée par la
  déclinaison magnétique saisie dans les réglages (France ≈ +1 à +2°).
- Mode nuit : bouton lune en haut à droite, tout l'écran passe au rouge.
