# App du téléphone capteur (Kotlin)

Le téléphone fixé sur la monture envoie son orientation (10×/s) et sa position GPS à l'ESP32.
Aucune action n'est nécessaire une fois lancé : il retrouve l'ESP32 tout seul
(adresse manuelle > annonce mDNS `_astropointer._tcp` > `192.168.4.1`).

```
app/src/main/java/.../phone/
├── MainActivity.kt   écran d'état, écran noir, envoi des données
├── SensorSource.kt   capteur TYPE_ROTATION_VECTOR + précision boussole
├── GpsSource.kt      LocationManager (sans services Google)
└── HubClient.kt      WebSocket (OkHttp), recherche et reconnexion automatiques
```

## Construire

```bash
gradlew assembleDebug     # → app/build/outputs/apk/debug/app-debug.apk
```

Ou ouvrir le dossier `phone/` dans Android Studio.

## Utilisation

1. Connecter le téléphone au Wi-Fi `AstroPointer` (ou au réseau maison si l'ESP32 y est).
2. Lancer l'app, accepter la localisation. Le voyant ESP32 passe au vert.
3. Fixer le téléphone, caméra arrière vers le ciel, puis **Écran noir** (toucher l'écran pour réveiller).

L'app doit rester ouverte : elle garde l'écran allumé (Android coupe les capteurs des apps en arrière-plan).
