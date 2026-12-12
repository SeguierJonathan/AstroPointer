# Interface de pilotage

HTML / CSS / JavaScript sans framework ni étape de build. Elle est copiée dans la mémoire de
l'ESP32 (`cd firmware && pio run -t uploadfs`) qui la sert sur http://192.168.4.1 ou
http://astropointer.local.

```
web/
├── index.html
├── css/style.css
└── js/
    ├── main.js      interface, navigation, pilotage, réglages Wi-Fi
    ├── astro.js     temps sidéral, az/alt, Soleil, Lune, planètes
    ├── catalog.js   étoiles brillantes, Messier, tracés de constellations
    ├── skymap.js    carte du ciel (canvas)
    ├── mount.js     WebSocket vers l'ESP32 + système simulé
    ├── sensors.js   données du téléphone capteur (quaternion → direction visée)
    └── settings.js  réglages (localStorage)
```

## Développer sur le PC

```bash
npx serve web          # depuis la racine du dépôt → http://localhost:3000
```

Dans **Réglages**, cocher « Système simulé » (monture + téléphone simulés). Hors ESP32, le champ
« Adresse de l'ESP32 » permet aussi de viser un vrai ESP32 sur le réseau.
Liens directs : `/#objets`, `/#controle`, `/#reglages`, `/?cible=jupiter`.

## Démo en ligne (GitHub Pages)

```bash
git subtree split --prefix web -b gh-pages && git push origin gh-pages
```

→ https://seguierjonathan.github.io/AstroPointer/ (système simulé : une page https ne peut pas
joindre l'ESP32).
