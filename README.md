# AstroPointer

Monture motorisée 2 axes qui oriente un téléphone vers un astre (étoile, galaxie, Lune, planète…).
Le téléphone fixé sur la monture sert de **capteur** (orientation + GPS) ; on **pilote depuis un autre
appareil** (PC, tablette, autre téléphone) ; un **ESP32** fait le lien et commande les moteurs.

```
 Téléphone capteur (app Kotlin)            Appareil de pilotage (navigateur)
 fixé sur la monture                       PC · tablette · téléphone
 • orientation (gyro + boussole)           • carte du ciel, catalogue
 • GPS                                     • pointage, suivi, alignement
          │  WebSocket                               │  http://192.168.4.1
          │  orientation 10×/s, GPS                  │  ou http://astropointer.local
          ▼                                          ▼
 ┌──────────────────────────────────────────────────────────┐
 │ ESP32                                                    │
 │ • sert l'interface de pilotage (web/, en mémoire)        │
 │ • relaie les données du téléphone vers les pilotes       │
 │ • exécute les commandes : 2 × 28BYJ-48 via ULN2003       │
 │ • Wi-Fi : point d'accès OU réseau maison                 │
 └──────────────────────────────────────────────────────────┘
```

## Deux modes Wi-Fi

| Mode | Usage | Adresse de l'interface |
|------|-------|------------------------|
| **Point d'accès** (par défaut) | Sur le terrain : l'ESP32 crée le réseau `AstroPointer` (mdp `astropointer`), téléphone et PC s'y connectent | http://192.168.4.1 |
| **Réseau maison** | Les trois appareils sur la box | http://astropointer.local |

Le mode se change depuis l'interface (**Réglages → Wi-Fi de l'ESP32**). Si le réseau maison est
introuvable au démarrage, l'ESP32 repasse automatiquement en point d'accès. Secours : maintenir le
bouton **BOOT** de l'ESP32 pendant sa mise sous tension force le point d'accès.

L'app du téléphone trouve l'ESP32 toute seule dans les deux modes (192.168.4.1 ou annonce mDNS).

## Arborescence

| Dossier     | Contenu                                                        |
|-------------|----------------------------------------------------------------|
| `firmware/` | ESP32 (PlatformIO) : Wi-Fi, serveur web, WebSocket, moteurs    |
| `web/`      | Interface de pilotage (HTML/CSS/JS), servie par l'ESP32        |
| `phone/`    | App Android Kotlin du téléphone capteur                        |
| `docs/`     | Architecture, protocole, câblage                               |
| `hardware/` | Pièces 3D, schémas, nomenclature                               |

## Mise en route

1. **ESP32** — firmware puis interface (dans `firmware/`) :
   ```bash
   pio run -t upload        # firmware
   pio run -t uploadfs      # interface web/ dans la mémoire de l'ESP32
   pio device monitor       # affiche l'adresse au démarrage
   ```
2. **Téléphone capteur** — installer `phone/app/build/outputs/apk/debug/app-debug.apk`
   (ou `cd phone && gradlew assembleDebug`), se connecter au Wi-Fi `AstroPointer`, lancer l'app,
   fixer le téléphone sur la monture caméra arrière vers le ciel.
3. **Pilotage** — sur le PC/la tablette, se connecter au même réseau et ouvrir http://192.168.4.1.
   Choisir un astre, **Pointer**, **Suivre**.

**Démo en ligne** (système simulé, sans matériel) : https://seguierjonathan.github.io/AstroPointer/

Voir [docs/architecture.md](docs/architecture.md), [docs/protocole.md](docs/protocole.md),
[docs/cablage.md](docs/cablage.md).
