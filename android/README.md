# Application Android

À générer avec Android Studio : **New Project → Empty Activity (Jetpack Compose)**, langage Kotlin,
emplacement = ce dossier `android/`.

## Briques prévues

- **Connexion** : client WebSocket (OkHttp) vers `ws://192.168.4.1:81/` — voir `../docs/protocole.md`.
- **Position** : `FusedLocationProviderClient` (permission `ACCESS_FINE_LOCATION`).
- **Orientation** : `Sensor.TYPE_ROTATION_VECTOR` + `SensorManager.getRotationMatrix/getOrientation`,
  correction nord vrai avec `GeomagneticField`.
- **Astronomie** : temps sidéral, conversion RA/Dec → az/alt, position Lune et planètes.
- **Catalogue** : étoiles brillantes, objets Messier, Lune, planètes (JSON embarqué).
- **Écrans** : connexion, alignement (1–2 étoiles), choix d'objet, pointage + suivi, contrôle manuel.
