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

## Appareil photo du téléphone

Les commandes portent `"to":"phone"` : l'ESP32 les transmet telles quelles au téléphone
(ou répond `{"type":"error","msg":"téléphone non connecté"}`).

| Pilote → téléphone | Effet |
|--------------------|-------|
| `{"to":"phone","cmd":"capture","exp":2000,"iso":800,"count":20,"interval":1,"frame":"light","label":"M31","raw":false}` | Série de poses (`exp` en ms, `interval` en s, `frame` : `light` ou `dark`) |
| `{"to":"phone","cmd":"captureStop"}` | Arrêt après la pose en cours |
| `{"to":"phone","cmd":"deletePhotos","names":["…jpg"]}` | Supprimer des photos |
| `{"to":"phone","cmd":"camera"}` | Redemander les capacités |

| Téléphone → pilotes (relayé) | Quand |
|------------------------------|-------|
| `{"type":"camera","ok":true,"permission":true,"manual":true,"raw":true,"expMin":0.001,"expMax":30000,"isoMin":50,"isoMax":3200,"width":4000,"height":3000,"busy":false,"ip":"192.168.4.2","port":8181}` | À la connexion (gardé par l'ESP32 pour les nouveaux pilotes) |
| `{"type":"seq","state":"started\|done\|stopped\|error","index":3,"count":20,"msg":"…"}` | Début et fin de série |
| `{"type":"shot","state":"exposing","index":3,"count":20,"exp":2000,"iso":800,"dark":false}` | Début de pose (la monture ne bouge pas pendant la pose) |
| `{"type":"shot","state":"saved","index":3,"count":20,"name":"M31_L_20261212-223015_003_2000ms_ISO800.jpg","dng":false}` | Photo enregistrée |
| `{"type":"deleted","count":2}` | Après suppression |

Les photos ne passent pas par l'ESP32 : l'appareil de pilotage les télécharge directement sur le
mini serveur http du téléphone (`http://<ip>:<port>`, en-tête CORS `*`) :

| Requête | Réponse |
|---------|---------|
| `GET /photos` | `[{"name":"…jpg","size":123456,"time":1765578615000,"dng":true}]`, plus récentes d'abord |
| `GET /photos/<nom>` | Le fichier (`.jpg`, ou `.dng` du même nom) |
| `GET /thumbs/<nom>.jpg` | Vignette ~480 px |

## Découverte

- Point d'accès : l'ESP32 est toujours en `192.168.4.1`.
- Réseau maison : mDNS `astropointer.local` et service `_astropointer._tcp` (utilisé par l'app du téléphone).
