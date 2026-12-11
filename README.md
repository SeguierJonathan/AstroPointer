# AstroPointer *(nom provisoire)*

Monture motorisée pilotée par un téléphone Android qui oriente le téléphone vers un astre
(étoile, galaxie, Lune, planète…). Le téléphone calcule où se trouve l'objet ; un ESP32
reçoit les consignes en Wi-Fi et pilote deux moteurs pas à pas.

**Version en ligne (démo, carte du ciel, monture simulée) :** https://seguierjonathan.github.io/AstroPointer/
— le pilotage de l'ESP32 se fait depuis l'app Android.

## Principe

```
┌────────────────────────┐   Wi-Fi (WebSocket JSON)   ┌──────────────────────┐
│ Téléphone Android      │ ─────────────────────────► │ ESP32                │
│ • GPS  → lat / lon     │   goto az/alt, jog, stop   │ • serveur WebSocket  │
│ • heure → temps sidéral│ ◄───────────────────────── │ • 2× AccelStepper    │
│ • gyro + boussole      │   position, état           │ • ULN2003 ×2         │
│ • catalogue d'objets   │                            └──────┬───────┬───────┘
└────────────────────────┘                                   │       │
                                                     28BYJ-48 AZ   28BYJ-48 ALT
```

1. Le GPS donne la position, l'horloge donne l'heure → calcul de l'**azimut / hauteur** de l'objet.
2. Les capteurs du téléphone (accéléro + magnétomètre + gyroscope) mesurent où il pointe réellement.
3. L'app envoie à l'ESP32 la consigne (ou la correction) ; l'ESP32 déplace les moteurs.
4. En mode suivi, la consigne est recalculée en continu pour compenser la rotation de la Terre.

## Arborescence

| Dossier     | Contenu                                             |
|-------------|-----------------------------------------------------|
| `firmware/` | Code ESP32 (PlatformIO, Arduino)                    |
| `app/`      | Application Android (HTML/CSS/JS + Capacitor)       |
| `docs/`     | Architecture, protocole Wi-Fi, câblage              |
| `hardware/` | Pièces 3D, schémas, nomenclature                    |

## Matériel

- ESP32 DevKit (WROOM-32)
- 2× moteur 28BYJ-48 (5 V) + 2× carte ULN2003
- Alimentation 5 V ≥ 1 A séparée pour les moteurs (masse commune avec l'ESP32)
- Téléphone Android avec GPS, magnétomètre et gyroscope

Voir [docs/cablage.md](docs/cablage.md) et [docs/protocole.md](docs/protocole.md).

## Démarrage rapide (firmware)

```bash
cd firmware
pio run -t upload
pio device monitor
```

## Démarrage rapide (application)

```bash
cd app
npm install
npm run dev      # test dans le navigateur (cocher « Monture simulée »)
npm run apk      # APK Android
```

Détails dans [app/README.md](app/README.md).

## Réseau

Le firmware crée par défaut un point d'accès Wi-Fi `AstroPointer` (mdp `astropointer`),
WebSocket sur `ws://192.168.4.1:81/`.
