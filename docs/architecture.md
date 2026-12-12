# Architecture

## Trois éléments

| Téléphone capteur (`phone/`, Kotlin) | ESP32 (`firmware/`) | Pilotage (`web/`, navigateur) |
|---|---|---|
| Fixé sur la monture, écran inaccessible | Point central, toujours allumé | PC, tablette ou autre téléphone |
| Envoie orientation (10×/s) et GPS | Relaie le téléphone vers les pilotes | Carte du ciel, catalogue, calculs astro |
| Retrouve l'ESP32 tout seul | Sert l'interface en http | Pointage, suivi, alignement, croix manuelle |
| Mode « écran noir » | Pilote les moteurs, limites, arrêt | Réglages Wi-Fi de l'ESP32 |

**Pourquoi l'ESP32 sert l'interface :** une page chargée depuis l'ESP32 en `http://` peut ouvrir le
WebSocket `ws://` sans blocage du navigateur (le problème du https disparaît), et il n'y a rien à
installer sur l'appareil de pilotage. Plusieurs pilotes peuvent être connectés en même temps.

**Pourquoi Kotlin pour le téléphone :** accès direct aux capteurs Android (`TYPE_ROTATION_VECTOR`),
au GPS et au réseau, sans les restrictions d'une page web ; l'app garde l'écran allumé.

## Capteurs du téléphone

- `TYPE_ROTATION_VECTOR` : fusion gyroscope + accéléromètre + magnétomètre faite par Android.
  Le téléphone envoie le quaternion brut ; l'interface calcule la direction visée selon l'axe choisi
  (caméra arrière par défaut) et la déclinaison magnétique (France ≈ +1 à +2° est).
- **Le magnétomètre est perturbé par les moteurs et l'acier** à proximité. D'où l'alignement :
  1. *Caler sur les capteurs* : la monture prend la direction mesurée par le téléphone ;
  2. *Affiner sur une étoile* : on centre une étoile connue avec les flèches, puis on valide.
  Ensuite on se fie aux pas comptés par l'ESP32 ; le téléphone sert de contrôle.
- L'app doit rester au premier plan (Android coupe les capteurs des apps en arrière-plan) :
  elle garde l'écran allumé et propose un écran noir à luminosité minimale.

## Calcul astronomique

Dans `web/js/astro.js` (formules de Meeus, éléments planétaires JPL), vérifié sur des évènements
connus (équinoxe, pleine/nouvelle lune, oppositions de Jupiter et Mars) :

1. Coordonnées de l'objet : RA/Dec (catalogue) ou position calculée (Soleil, Lune, planètes).
2. Temps sidéral local à partir de l'heure UTC et de la longitude (GPS du téléphone).
3. Angle horaire → azimut / hauteur via la latitude, + réfraction, + parallaxe pour la Lune.

## Suivi de la rotation terrestre — 2 axes suffisent

Une monture alt-azimutale à 2 axes suit un astre en recalculant az/alt régulièrement (toutes les
2 s par défaut). Ce qu'elle ne compense pas, c'est la **rotation de champ** (l'image tourne
lentement) : gênant seulement en photo pose longue. Un 3ᵉ axe servirait alors de dérotateur.

Aujourd'hui le suivi tourne dans l'interface de pilotage : le navigateur doit rester ouvert.
Évolution possible : envoyer RA/Dec à l'ESP32 pour qu'il suive seul.

## Limites du 28BYJ-48

- ~4076 demi-pas/tour → ≈ 0,088°/demi-pas : largement suffisant pour viser.
- Jeu mécanique 1 à 3° : approcher la cible toujours dans le même sens, ou rattrapage configurable.
- Couple faible : équilibrer le téléphone ; une démultiplication (courroie GT2, engrenages)
  améliore couple et précision (`AZ_GEAR_RATIO` / `ALT_GEAR_RATIO` dans `firmware/include/config.h`).
