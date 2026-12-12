# Interface de pilotage

HTML / CSS / JavaScript sans framework ni étape de build. Elle est copiée dans la mémoire de
l'ESP32 (`cd firmware && pio run -t uploadfs`) qui la sert sur http://192.168.4.1 ou
http://astropointer.local.

```
web/
├── index.html
├── css/style.css
└── js/
    ├── main.js          interface, navigation, pilotage, réglages Wi-Fi
    ├── astro.js         temps sidéral, az/alt, Soleil, Lune, planètes
    ├── catalog.js       étoiles brillantes, Messier, tracés de constellations
    ├── skymap.js        carte du ciel (canvas) : dôme ou vue 360° stéréographique
    ├── mount.js         WebSocket vers l'ESP32 + système simulé
    ├── sensors.js       données du téléphone capteur (quaternion → direction visée)
    ├── camera.js        appareil photo du téléphone (commandes, liste, téléchargement)
    ├── simcam.js        appareil photo simulé (champs d'étoiles synthétiques)
    ├── photo.js         vue Photo : prise de vue, galerie, empilement
    ├── stack.js         pilote du worker d'empilement
    ├── stack-worker.js  empilement : étoiles, alignement, darks, sigma-clipping, fond, rendu
    └── settings.js      réglages (localStorage)
```

Mise en page « mobile d'abord » : onglets en bas sur téléphone ; à l'horizontale, carte et fiche
côte à côte ; dès 700 px, grilles ; dès 960 px, barre latérale et vues en colonnes.

## Développer sur le PC

```bash
npx serve web          # depuis la racine du dépôt → http://localhost:3000
```

Dans **Réglages**, cocher « Système simulé » (monture, téléphone et appareil photo simulés : les
photos simulées ont du bruit, des pixels chauds, une rotation de champ, une galaxie très faible et
parfois un satellite, de quoi tester l'empilement). Hors ESP32, le champ « Adresse de l'ESP32 »
permet aussi de viser un vrai ESP32 sur le réseau.
Liens directs : `/#objets`, `/#controle`, `/#photo`, `/#reglages`, `/?cible=jupiter`.

## Démo en ligne (GitHub Pages)

```bash
git subtree split --prefix web -b gh-pages && git push origin gh-pages
```

→ https://seguierjonathan.github.io/AstroPointer/ (système simulé : une page https ne peut pas
joindre l'ESP32).
