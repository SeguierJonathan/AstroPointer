# Protocole

Un seul point d'entrée : le **WebSocket `/ws` de l'ESP32** (port 80), messages JSON texte.
Le serveur http du même port sert l'interface de pilotage (`web/`).

Angles en degrés décimaux. Azimut 0 = nord, 90 = est. Hauteur 0 = horizon, 90 = zénith.

## Identification

Premier message de chaque client :

```json
{"type":"hello","role":"phone","name":"Google Pixel 8"}
{"type":"hello","role":"controller","name":"Win32"}
```

Un client qui envoie une commande sans s'être identifié est traité comme un pilote.

## Téléphone capteur → ESP32 (relayé tel quel aux pilotes)

| Message | Fréquence |
|---------|-----------|
| `{"type":"orient","q":[x,y,z,w],"acc":3}` | 10 fois/s |
| `{"type":"gps","lat":48.85,"lon":2.35,"alt":35,"acc":5}` | à chaque position (~2 s) |

- `q` : quaternion du capteur Android `TYPE_ROTATION_VECTOR`, repère téléphone → repère monde
  (x = est, y = nord, z = zénith). L'interface en déduit la direction visée selon l'axe choisi
  (caméra arrière ou bord supérieur) et ajoute la déclinaison magnétique.
- `acc` : précision de la boussole, 0 (non fiable) à 3 (haute).
- L'ESP32 garde le dernier `gps` et l'envoie à chaque nouveau pilote.

## Pilote → ESP32

| Message | Effet |
|---------|-------|
| `{"cmd":"goto","az":123.4,"alt":45.6}` | Aller à la position absolue |
| `{"cmd":"jog","axis":"az","deg":-1.5}` | Déplacement relatif d'un axe |
| `{"cmd":"speed","axis":"alt","dps":0.004}` | Vitesse continue, °/s |
| `{"cmd":"stop"}` | Arrêt immédiat |
| `{"cmd":"sync","az":123.4,"alt":45.6}` | Déclarer la position actuelle (alignement) |
| `{"cmd":"release"}` | Couper le courant des bobines |
| `{"cmd":"status"}` | Demander l'état |
| `{"cmd":"info"}` | Demander les informations réseau |
| `{"cmd":"wifi","mode":"sta","ssid":"MaBox","pass":"…"}` | Enregistrer le mode Wi-Fi et redémarrer (`pass` absent = inchangé) |
| `{"cmd":"wifi","mode":"ap"}` | Revenir en point d'accès et redémarrer |
| `{"cmd":"restart"}` | Redémarrer l'ESP32 |

## ESP32 → clients

```json
{"type":"status","az":123.40,"alt":45.60,"moving":false,"phone":true,"controllers":2}
{"type":"info","version":"0.2.0","mode":"ap","ssid":"AstroPointer","ip":"192.168.4.1",
 "host":"astropointer.local","savedMode":"ap","savedSsid":""}
{"type":"restarting","mode":"sta"}
{"type":"error","msg":"hauteur hors limites"}
```

- `status` : à tous, 1 fois/s, 5 fois/s pendant un mouvement, et après chaque commande.
- `info` : au pilote, après son `hello` ou sur demande.

## Découverte

- Point d'accès : l'ESP32 est toujours en `192.168.4.1`.
- Réseau maison : mDNS `astropointer.local` et service `_astropointer._tcp` (utilisé par l'app du téléphone).
