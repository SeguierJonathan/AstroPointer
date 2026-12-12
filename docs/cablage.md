# Câblage

| ULN2003 | Axe azimut (AZ) | Axe hauteur (ALT) |
|---------|-----------------|-------------------|
| IN1     | GPIO 16         | GPIO 25           |
| IN2     | GPIO 17         | GPIO 26           |
| IN3     | GPIO 18         | GPIO 27           |
| IN4     | GPIO 19         | GPIO 14           |
| +       | 5 V alim moteurs| 5 V alim moteurs  |
| −       | GND commun      | GND commun        |

Broches choisies pour éviter les broches de démarrage (0, 2, 12, 15) et les entrées seules (34–39).
Un 3ᵉ axe éventuel : GPIO 32, 33, 13, 4.

Le bouton **BOOT** (GPIO 0) maintenu à la mise sous tension force le mode point d'accès Wi-Fi.

## Alimentation

- Chaque 28BYJ-48 tire ~240 mA. **Ne pas alimenter les moteurs par la broche 5 V/VIN de l'ESP32 via l'USB**
  si les deux tournent ensemble : utiliser une alim 5 V ≥ 1 A.
- Relier les masses (GND) de l'alim moteurs et de l'ESP32.
- Les entrées du ULN2003 acceptent les 3,3 V de l'ESP32 sans problème.

## Ordre des bobines

Le firmware utilise AccelStepper en `HALF4WIRE` avec l'ordre `IN1, IN3, IN2, IN4`
(ordre nécessaire pour le 28BYJ-48). Si un moteur vibre sans tourner, vérifier cet ordre.
