# Protocole Wi-Fi téléphone ↔ ESP32

Transport : **WebSocket**, port `81`, messages JSON texte.

Mode Wi-Fi par défaut : l'ESP32 crée un point d'accès (`AstroPointer` / `astropointer`, IP `192.168.4.1`).
Pratique sur le terrain, sans box. Un mode station (rejoindre un réseau existant) pourra être ajouté.

Angles en degrés (décimaux). Azimut 0 = nord, 90 = est. Hauteur 0 = horizon, 90 = zénith.

## Téléphone → ESP32

| Message | Effet |
|---------|-------|
| `{"cmd":"goto","az":123.4,"alt":45.6}` | Aller à la position absolue |
| `{"cmd":"jog","axis":"az","deg":-1.5}` | Déplacement relatif d'un axe |
| `{"cmd":"speed","axis":"alt","dps":0.004}` | Vitesse continue (suivi), °/s |
| `{"cmd":"stop"}` | Arrêt immédiat des deux axes |
| `{"cmd":"sync","az":123.4,"alt":45.6}` | Déclarer la position actuelle (alignement) |
| `{"cmd":"release"}` | Couper le courant des bobines |
| `{"cmd":"status"}` | Demander l'état |

## ESP32 → téléphone

```json
{"type":"status","az":123.40,"alt":45.60,"moving":false}
{"type":"error","msg":"alt hors limites"}
```

Le statut est envoyé à la demande et automatiquement ~5 fois/s pendant un mouvement.
