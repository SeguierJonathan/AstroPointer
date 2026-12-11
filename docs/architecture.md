# Architecture

## Répartition des rôles

**Le téléphone est le cerveau, l'ESP32 est les muscles.**

| Téléphone (HTML/JS + Capacitor)                     | ESP32                                     |
|-----------------------------------------------------|-------------------------------------------|
| GPS, heure, catalogue d'objets                      | Réception des consignes Wi-Fi             |
| Calcul RA/Dec → azimut/hauteur (temps sidéral)      | Conversion degrés → pas                   |
| Lecture de l'orientation réelle (capteurs fusionnés)| Mouvement des moteurs (accélération)      |
| Boucle de correction (consigne − mesure)            | Limites, arrêt d'urgence, rattrapage de jeu|
| Interface utilisateur                               | Retour de position                        |

Garder les calculs astronomiques côté téléphone : plus de puissance, plus simple à mettre à jour.

## Capteurs du téléphone

- Évènement web `deviceorientationabsolute` (basé sur `TYPE_ROTATION_VECTOR` d'Android : fusion
  gyro + accéléro + magnétomètre déjà faite par le système). On en tire azimut (cap) et hauteur
  (inclinaison) de l'axe de visée — voir `app/www/js/sensors.js`.
- **Attention** : le magnétomètre est perturbé par les moteurs et l'acier à proximité. Prévoir :
  - un alignement sur 1 ou 2 étoiles connues (on pointe à la main, on valide → offset corrigé) ;
  - ensuite, se fier surtout aux pas comptés par l'ESP32, le téléphone servant de vérification.
- Déclinaison magnétique : réglage manuel dans l'app (France ≈ +1 à +2° est) pour passer au nord vrai.

## Calcul astronomique

1. Coordonnées de l'objet : RA/Dec (catalogue Messier, étoiles brillantes) ou éphémérides (Lune, planètes).
2. Temps sidéral local à partir de l'heure UTC et de la longitude.
3. Angle horaire → azimut / hauteur via la latitude.
4. Implémentation maison dans `app/www/js/astro.js` (formules de Meeus, éléments planétaires JPL),
   vérifiée sur des évènements connus (équinoxe, pleine/nouvelle lune, oppositions de Jupiter et Mars).

## Suivi de la rotation terrestre — 2 axes suffisent

Une monture **alt-azimutale à 2 axes peut suivre un astre** : il suffit de recalculer az/alt
régulièrement (ex. toutes les secondes) et de bouger les deux moteurs. C'est ce que font
la plupart des télescopes « GoTo » grand public.

Ce que 2 axes ne compensent pas, c'est la **rotation de champ** : l'image tourne lentement
autour du centre. Ça ne gêne pas pour viser ou regarder, seulement pour la photo en pose longue.
Le 3ᵉ axe servirait alors de **dérotateur** (rotation du téléphone autour de son axe de visée),
ou bien on passe à une **monture équatoriale** (un seul axe à faire tourner à vitesse sidérale).

## Limites du 28BYJ-48

- 2048 pas/tour en pas entier, 4096 en demi-pas (rapport réel ≈ 1:63,68 → ~4076 demi-pas).
  ≈ 0,088°/demi-pas : largement suffisant pour viser.
- Jeu mécanique (backlash) notable, ~1 à 3° : à compenser en approchant toujours la cible
  dans le même sens, ou par une valeur de rattrapage configurable.
- Couple faible : bien équilibrer le téléphone, ajouter une démultiplication (poulie/courroie
  GT2 ou engrenages) améliore à la fois le couple et la précision.
- Vitesse max ≈ 10–15 tr/min.
