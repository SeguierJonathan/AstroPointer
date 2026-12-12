# App du téléphone capteur (Kotlin)

Le téléphone fixé sur la monture envoie son orientation (10×/s) et sa position GPS à l'ESP32.
Aucune action n'est nécessaire une fois lancé : il retrouve l'ESP32 tout seul
(adresse manuelle > annonce mDNS `_astropointer._tcp` > `192.168.4.1`).

```
app/src/main/java/.../phone/
├── MainActivity.kt   écran d'état, écran noir, envoi des données, commandes photo
├── SensorSource.kt   capteur TYPE_ROTATION_VECTOR + précision boussole
├── GpsSource.kt      LocationManager (sans services Google)
├── CameraSource.kt   Camera2 : pose/ISO manuels, mise au point à l'infini, séries, JPEG (+ DNG)
├── PhotoServer.kt    mini serveur http :8181 (liste, photos, vignettes) pour les pilotes
└── HubClient.kt      WebSocket (OkHttp), recherche et reconnexion automatiques,
                      trafic forcé sur le Wi-Fi (le point d'accès de l'ESP32 n'a pas internet)
```

## Photos

Pilotées depuis l'onglet **Photo** de l'interface web. Elles sont enregistrées dans
`Android/data/io.github.seguierjonathan.astropointer.phone/files/Pictures/AstroPointer/`
(accessible en USB depuis un PC) sous la forme `M31_L_20261212-223015_001_2000ms_ISO800.jpg`
(`L` = brute, `D` = noire), et servies sur `http://<ip du téléphone>:8181/photos`.

La pose maximale dépend du téléphone (Camera2 `SENSOR_INFO_EXPOSURE_TIME_RANGE`) : souvent
entre 0,5 et 30 s. L'interface affiche les limites du téléphone connecté.

## Construire

```bash
gradlew assembleDebug     # → app/build/outputs/apk/debug/app-debug.apk
```

Ou ouvrir le dossier `phone/` dans Android Studio.

## Utilisation

1. Connecter le téléphone au Wi-Fi `AstroPointer` (ou au réseau maison si l'ESP32 y est).
2. Lancer l'app, accepter la localisation et la caméra. Le voyant ESP32 passe au vert.
3. Fixer le téléphone, caméra arrière vers le ciel, puis **Écran noir** (toucher l'écran pour réveiller).

L'app doit rester ouverte : elle garde l'écran allumé (Android coupe les capteurs des apps en arrière-plan).
