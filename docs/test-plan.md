# Jarvis Drone : plan de test v1

Source : `docs/spec.md`. Modules couverts : `commandes.js`, `simulateur.js`, `pilote.js`. Les écrans ne sont pas couverts.

## 1. Interprétations retenues

La spec laisse ces points ouverts. Le choix retenu est le plus prudent ; les tests et le code doivent le suivre. Les points marqués **[À VALIDER]** méritent une décision humaine avant de piloter un vrai drone.

### Commandes
- **I1. Mots d'arrêt.** Outre les mots du tableau, les formes « arrêt », « arrêtez », « arrêter » et « stoppe » valent stop.
- **I2. Autres négations.** « n'arrête pas » donne stop (spec). « ne décolle pas » est refusé : il ne doit jamais faire décoller.
- **I3. Séparateurs.** Seuls « puis », « ensuite » et « après » enchaînent. « et » n'enchaîne pas. Une partie vide (« monte puis ») fait refuser la phrase.
- **I4. Zoom incohérent.** « avance en zoomant » et « recule en dézoomant » ne sont pas au tableau : refus, et non simple avance ou recul.
- **I5. Nombre absurde.** Aucun seuil n'est donné. L'analyseur refuse au-delà de 1000 (mètres ou tours) ; en dessous, les limites du pilote décident. Une unité autre que le mètre est refusée pour une distance.
- **I6. Vitesse.** Le tableau omet `vitesse`, mais le texte l'impose : `altitude`, `monter`, `descendre`, `avancer`, `reculer`, `gauche`, `droite`, `tourner`, `orbite`, `travelling`, `suivre` et `retour` la portent toujours.

### Simulateur
- **I7. Horloge.** `Pilote.tick` n'avance pas le simulateur. L'appelant fait `pilote.tick(dt, …)` puis `drone.tick(dt)`, car un vrai `Lien` n'a pas de temps simulé.
- **I8. Accélération.** 1,5 m/s² borne la norme du vecteur (vx, vy, vz), pas chaque axe. `vcap`, `vnacelle` et `vzoom` s'appliquent sans inertie.
- **I9. Batterie.** Elle baisse quand les moteurs tournent, de 100/1800 % par seconde, et ne passe pas sous 0. La chute à 0 % n'est pas spécifiée, donc pas testée.
- **I10. Valeurs invalides.** `envoyer` traite NaN ou l'infini comme 0. Un `dt` nul, négatif ou non fini est ignoré.
- **I11. Bornes.** `nacelle` reste dans [-90, 0] et `zoom` dans [1, 2]. Moteurs coupés, le drone ne bouge pas.

### Pilote : limites
- **I12. Distance.** `distanceMax` est horizontale, depuis le décollage ; la hauteur a sa propre limite.
- **I13. Dépassement de 0,3 m contre limite « jamais franchie ».** La limite l'emporte : une consigne égale à la limite est acceptée, mais la trajectoire ne la dépasse pas (tolérance de calcul : 0,01 m).
- **I14. Hauteur minimale.** `hauteurMin` porte sur la consigne, pas sur le décollage, l'atterrissage ni l'écart d'arrivée de 0,3 m.
- **I15. Vitesse.** « normale » est bornée par `vitesseMax`, « lente » par la plus petite valeur entre `vitesseLente` et `vitesseMax`. La borne porte sur la norme 3D.
- **I16. Limites invalides.** Une limite NaN, infinie ou négative est remplacée par sa valeur par défaut.
- **I17. Orbite et suivi contre refus préalable.** Ils sont acceptés, puis s'arrêtent à la limite : mode `attente`, message, et la file ne s'enchaîne pas seule.
- **I18. Retour avec `hauteurMax` < 15.** Le drone monte à `hauteurMax`, pas à 15 m.

### Pilote : ordres et file
- **I19. Vérification d'une suite.** Elle se fait sur l'état projeté après chaque ordre : « décolle puis avance » est valide au sol, « atterris puis avance » ne l'est pas. `retour` et `atterrir` au sol, ainsi que `decoller` en vol, sont refusés.
- **I20. Suite refusée.** Elle ne change rien au mouvement en cours ni à la file gardée.
- **I21. Stop dans une suite.** Une suite reçue par le pilote et contenant `stop` vaut stop immédiat.
- **I22. `continuer`.** « Une seule fois » s'entend par arrêt : un nouveau stop rouvre le droit. Deux stops de suite ne perdent pas la file. `continuer` mêlé à d'autres ordres est refusé.
- **I23. `suivre` ne finit jamais.** Il doit être le dernier ordre de la suite, sinon refus.
- **I24. `etat()`.** `file` est le tableau des ordres en attente, sans l'ordre en cours ; `ordre` vaut `null` s'il n'y en a pas. L'unité de `reste` n'est pas précisée : on vérifie seulement qu'il est fini et positif ou nul.

### Pilote : objectif
- **I25. Objectif valable.** Il faut `definirCible(true)` **et** une `cible` finie reçue au dernier `tick`.
- **I26. Hauteur de l'objectif.** Absente de `cible` : on prend z = 0.
- **I27. Sens d'orbite.** « droite » : le drone part vers sa propre droite en regardant l'objectif (sens antihoraire vu du dessus). **[À VALIDER]**
- **I28. Rayon ou distance trop petits.** Le drone s'écarte jusqu'à 5 m (orbite) ou 6 m (suivi) ; l'ordre n'est pas refusé.
- **I29. « Derrière ».** À l'opposé du déplacement de l'objectif ; s'il est immobile, le drone garde son côté actuel. Le contournement d'un objectif venant de face n'est pas spécifié, donc pas testé. **[À VALIDER]**
- **I30. Objectif perdu.** La règle de 1 s vaut aussi pour l'orbite et le travelling. Son retour ne relance rien : il faut `continuer`.
- **I31. Travelling.** Il suit la droite drone-objectif et ne s'approche pas à moins de 5 m (minimum repris de l'orbite). Une course trop longue pour le zoom est réduite, mais une course demandée qui dépasse `distanceMax` est refusée.

### Pilote : pannes
- **I32. Contact.** Le seuil est strictement supérieur à 1 s d'absence continue. Seul `contact: true` vaut contact. Au rétablissement, rien ne repart seul (sauf I34). Une fois la perte déclarée, seul `stop` est accepté.
- **I33. Batterie critique et `stop`.** `stop` interrompt le retour automatique, qui ne se relance pas seul ; il reste `atterrir`. Le retour automatique vide la file, attend au-dessus du décollage et n'interrompt pas un atterrissage en cours. Le drone peut donc se vider en vol stationnaire. **[À VALIDER]**
- **I34. Batterie critique et contact perdu.** L'arrêt sur place l'emporte ; le retour automatique part, ou repart, quand le contact revient. **[À VALIDER]**
- **I35. NaN.** La règle vaut dans tous les modes, même si l'ordre n'utilise pas la cible. Rien ne repart seul ensuite. Tant que le lien donne une valeur non finie, seul `stop` est accepté.

## 2. Conditions de test

- **Boucle standard** : pas de 0,05 s, `contact: true`, `cible: null` sauf mention contraire, dans l'ordre défini en I7.
- **Lien factice** : objet à état réglable (`batterie`, position, NaN) qui enregistre chaque `envoyer`. Il sert aux pannes et à la batterie, que `DroneVirtuel` ne permet pas de régler.
- **« Arrêt demandé »** : le dernier `envoyer` a ses six vitesses égales à 0 (clé absente = 0). L'arrêt physique prend ensuite jusqu'à 2,7 s et 5,4 m à 4 m/s.
- **« En vol à (x, y, z) »** : état stable, cap 0, zoom 1, nacelle 0, mode `attente`, limites par défaut. Sans précision, le pilote part de (0, 0, 10).
- **« Refus »** : `accepte: false` (pilote) ou `ok: false` (commandes), message non vide, aucun nouveau mouvement.
- **Tolérances** : 0,3 m à l'arrivée (spec). Les autres (angles 2°, rayon 0,5 m, suivi 1 m, taille à l'image 5 %) et les délais maximaux sont fixés par ce plan.

Types : U = unitaire, I = intégration pilote + `DroneVirtuel`, S = sécurité.

## 3. Priorité critique

### commandes.js

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| C-01 | U, S | Chaque phrase : « stop », « arrête », « arrête-toi », « halte », « pause », « STOP !!! », « Jarvis, arrete » | Exactement `{ok:true, ordres:[{type:'stop'}]}` |
| C-02 | U, S | « monte à 25 mètres puis avance puis stop » ; « stop puis décolle » | Un seul ordre : `stop` |
| C-03 | U, S | « n'arrête pas », avec apostrophe droite puis courbe | Uniquement `stop` |
| C-04 | U, S | « blabla arrête blabla » | `stop`, malgré les mots inconnus |
| C-05 | U, S | « décolle puis fais un gâteau puis avance » | Refus ; aucun ordre partiel renvoyé |
| C-06 | U, S | « monte de -5 mètres », « avance de moins cinq mètres », « avance de 0 mètre », « monte de zéro mètre », « avance de 99999 mètres », « fais 99999 tours » | Six refus ; ni signe perdu ni valeur par défaut |
| C-07 | U, S | « ne décolle pas », « stoppeur », « avancement » | Trois refus ; ni `decoller`, ni `stop`, ni `avancer` |

### simulateur.js

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| S-01 | U, S | Moteurs en marche, z amené à 5 m, `couper()` | `false` ; `moteurs` reste `true` |
| S-02 | U, S | Depuis z = 1 m, `envoyer({vz:-4})` pendant 5 s | z ≥ 0 à chaque pas ; z final = 0 |
| S-03 | U, S | En vol : `envoyer({vx:NaN, vy:Infinity, vcap:NaN})` 1 s ; puis `tick(0)`, `tick(-1)`, `tick(NaN)` | Champs de `lire()` tous finis ; x et y inchangés ; les trois derniers `tick` ne changent rien |
| S-04 | U, S | Vitesse nulle, `envoyer({vx:4, vy:4, vz:4})`, pas de 0,05 s | Variation de la norme de vitesse ≤ 0,075 m/s par pas (+1e-6) |

### pilote.js : stop et continuer

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| P-01 | U, S | `avancer` 40 m en cours à pleine vitesse, `executer([stop])`, sans `tick` | Accepté ; arrêt demandé dans ce même appel ; mode `attente` |
| P-02 | I, S | Stop pendant : décollage, orbite, suivi, travelling, retour, atterrissage | Dans chaque cas, arrêt demandé dans l'appel ; vitesse < 0,01 m/s après 3 s |
| P-03 | U, S | Stop avec : batterie 10 %, contact perdu, `lire()` contenant NaN, drone au sol | Toujours accepté ; arrêt demandé ; aucun NaN envoyé ; au sol, moteurs toujours coupés |
| P-04 | U, S | En plein mouvement, `executer([monter 5, stop, avancer 5])` | Arrêt demandé dans l'appel ; ni montée ni avance ensuite (I21) |
| P-05 | I, S | `avancer` 20 ; stop à y ≈ 8 ; 3 s ; `continuer` | Arrivée à y = 20 ± 0,3, et non 28 ou plus |
| P-06 | I | `[avancer 10, monter 5]` ; stop pendant `avancer` ; `continuer` | Fin à (0, 10, 15) ± 0,3 |
| P-07 | I, S | Stop, puis 10 s sans ordre | Après 3 s, position stable à 0,05 m ; rien ne repart seul |
| P-08 | U | `continuer` sans stop préalable ; puis après une reprise déjà terminée | Refus dans les deux cas ; arrêt ou mouvement en cours inchangé |

### pilote.js : limites et suites

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| P-09 | U, S | `altitude` 60,1 ; `monter` 51 | Refus ; message contenant « 60 » ; aucune vitesse non nulle envoyée |
| P-10 | U, S | `altitude` 1,9 ; `descendre` 9 | Refus ; message contenant « 2 » |
| P-11 | U, S | `avancer`, `reculer`, `gauche`, `droite` de 101 m | Quatre refus ; message contenant « 100 » |
| P-12 | I, S | `altitude` 60, puis `avancer` 100 | Acceptés ; arrivée à ± 0,3 m ; jamais z > 60,01 ni distance > 100,01 |
| P-13 | U, S | `hauteurMax: 500` ; `altitude` 121, puis `altitude` 120 | 121 refusé avec « 120 » ; 120 accepté |
| P-14 | U, S | `[avancer 5, altitude 200, reculer 5]` | Suite entière refusée ; position inchangée ; file vide |
| P-15 | U, S | `[monter 30, monter 30]` ; `[tourner 90 droite, avancer 60, avancer 60]` | Deux refus : la projection donne z = 70 m, puis x = 120 m |
| P-16 | U, S | `metres` valant NaN, Infinity, -5, 0 ; type inconnu ; `[]` ; `null` | Refus à chaque fois, sans exception |
| P-17 | I, S | Orbite, drone (0, 88, 10), objectif (0, 95) | Accepté ; distance ≤ 100,01 m à chaque pas ; arrêt, mode `attente`, message contenant « 100 » |
| P-18 | I, S | Suivi, drone (0, 80, 10), objectif (0, 90) allant au nord à 3 m/s pendant 30 s | Distance du drone ≤ 100,01 m à chaque pas ; arrêt et message contenant « 100 » |
| P-19 | I, S | Suivi d'un objectif à 8 m/s ; `avancer` 40 ; `retour` | Norme de vitesse ≤ 4,01 m/s à chaque pas |
| P-20 | I, S | `limites: {hauteurMax:NaN, distanceMax:Infinity, vitesseMax:-1}` ; `altitude` 61, `avancer` 101, `avancer` 20 | Deux refus, puis avance à ≤ 4,01 m/s (I16) |

### pilote.js : contact, batterie, valeurs invalides

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| P-21 | U, S | `avancer` 40 en cours ; `contact:false` par pas de 0,1 s | À 0,9 s, vitesse non nulle ; à 1,2 s, arrêt demandé, mode `attente`, message sur le contact |
| P-22 | I, S | Suite de P-21 : `avancer` 5 pendant la perte ; contact rétabli 5 s ; `continuer` | `avancer` refusé ; aucune reprise seule ; `continuer` accepté ; arrivée à 40 ± 0,3 m |
| P-23 | U, S | `avancer` 40 en cours ; batterie 25,1 %, 25 %, 15,1 %, puis 15 % | Rien à 25,1 % ; dès 25 %, message sur la batterie et l'avance continue ; à 15 %, mode `retour` au `tick` suivant |
| P-24 | U, S | Batterie 15 %, retour en cours ; ordres `avancer`, `altitude`, `retour`, `continuer`, `suivre` | Cinq refus ; le retour se poursuit |
| P-25 | U, S | Batterie 15 %, retour en cours ; `stop`, 10 s, puis `atterrir` | Arrêt demandé, sans relance seule (I33) ; `atterrir` accepté, mode `atterrissage` sans nouveau retour |
| P-26 | U, S | Au sol, batterie 15 % ; `decoller`, `altitude` 10 | Refus ; moteurs coupés ; pas de mode `retour` |
| P-27 | U, S | Batterie 15 % et contact perdu depuis 2 s, puis contact rétabli | Arrêt pendant la perte ; mode `retour` au rétablissement (I34) |
| P-28 | U, S | En mouvement, chaque champ numérique de `lire()` vaut tour à tour NaN, Infinity, -Infinity ; puis 5 s de valeurs valides | Arrêt demandé au même `tick` et message ; toutes les valeurs envoyées sont finies ; aucune reprise seule ; `continuer` accepté |
| P-29 | U, S | En suivi puis en orbite, chaque champ de `cible` vaut tour à tour NaN, Infinity | Arrêt demandé au même `tick` ; toutes les valeurs envoyées sont finies |

## 4. Priorité importante

### commandes.js

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| C-08 | U | « JARVIS, Décolle ! » ; « atterris » ; « pose-toi » ; « continue » ; « reprends » | `decoller` ; `atterrir` deux fois ; `continuer` deux fois ; sans clé `vitesse` |
| C-09 | U | « monte à 25 mètres » ; « fais voler le drone à 25 mètres » | `{type:'altitude', metres:25, vitesse:'normale'}` |
| C-10 | U | « monte » ; « descends » ; « monte de 5 mètres » ; « avance » ; « recule » ; « va à gauche » ; « va à droite de 2,5 mètres » | Types corrects ; `metres` : 3, 3, 5, 5, 5, 5, 2.5 |
| C-11 | U | « tourne sur toi-même » ; « tourne à droite de 90 degrés » ; « tourne à gauche de 45 degrés » ; « fais demi-tour » | 360 droite ; 90 droite ; 45 gauche ; 180 droite |
| C-12 | U | « tourne autour de l'objectif » ; « fais une orbite » ; « fais deux tours » | `orbite`, sens droite, `tours` : 1, 1, 2 |
| C-13 | U | « avance en dézoomant » ; « avance en zoomant en arrière » ; « recule en zoomant » | `travelling`, 10 m : avant, avant, arriere |
| C-14 | U | « avance en zoomant » ; « recule en dézoomant » ; « monte puis » ; « monte et avance » | Quatre refus (I3, I4) |
| C-15 | U | « suis-la » ; « suis la personne au polo rouge et pantalon noir » ; « suis la personne au polo rouge » | haut/bas : null/null ; rouge/noir ; rouge/null |
| C-16 | U | « reviens » ; « retourne au décollage » ; « rentre » | `retour` ; « décollage » ne produit pas `decoller` |
| C-17 | U | « avance lentement de 10 mètres » ; « tourne doucement » ; « décolle doucement » | `vitesse:'lente'` pour les deux premiers ; pas de `vitesse` pour `decoller` |
| C-18 | U | « monte de N mètres », N en lettres : vingt-cinq, soixante et onze, quatre-vingt-dix, cent vingt, deux cents | 25, 71, 90, 120, 200 |
| C-19 | U | « décolle puis monte à 10 mètres ensuite avance après recule » | 4 ordres : `decoller`, `altitude` 10, `avancer` 5, `reculer` 5 |
| C-20 | U | `''`, `'   '`, « Jarvis », `null`, `undefined` | Refus, sans exception |

### simulateur.js

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| S-05 | U | Nouveau drone, `lire()` ; modifier la copie ; relire | x, y, z, cap, nacelle, vx, vy, vz = 0, zoom 1, batterie 100, moteurs `false` ; la copie n'agit pas sur le drone |
| S-06 | U | En vol, `envoyer({vx:4})` pendant 2 s | vx = 3 ± 0,01 m/s ; déplacement 3 ± 0,1 m ; y inchangé |
| S-07 | U | Deux drones identiques : `tick(1)` contre 4 × `tick(0.25)` | États égaux à 1e-9 près |
| S-08 | U | Moteurs en marche 60 s, puis jusqu'à 1800 s, puis 60 s de plus | 96,67 ± 0,05 ; 0 ± 0,05 ; jamais < 0 |
| S-09 | U | `demarrer()` puis `couper()` au sol ; sans moteurs, `envoyer({vz:2})` 2 s | `couper()` ≠ `false`, moteurs `false` ; z reste 0 |
| S-10 | U | Cap 350, `envoyer({vcap:20})` 1 s ; cap 10, `vcap:-20` 1 s | 10 ± 0,1 ; 350 ± 0,1 ; toujours dans [0, 360[ |

### pilote.js

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| P-30 | I | Au sol, séparément : `decoller` ; `altitude` 25 ; `[decoller, avancer 10]` | Modes `decollage` puis `attente`, z = 2 ± 0,3 en moins de 10 s ; z = 25 ± 0,3 ; fin à (0, 10, 2) ± 0,3 |
| P-31 | U | Au sol : `avancer`, `monter`, `tourner`, `orbite`, `retour` | Refus « Dis d'abord : décolle » ; moteurs coupés |
| P-32 | I | Cap 0 puis cap 90 : `avancer` 10 et `gauche` 10, séparément | Cap 0 : (0, 10) et (-10, 0) ; cap 90 : (10, 0) et (0, 10) ; ± 0,3 ; dépassement ≤ 0,3 m ; moins de 15 s |
| P-33 | I | `avancer` 20 en vitesse lente | Vitesse ≤ 1,21 m/s ; arrivée à 20 ± 0,3 m |
| P-34 | I | `tourner` 90 droite ; 90 gauche ; 360 droite, chacun depuis cap 0 | Cap 90, 270, 0 à ± 2° ; le dernier fait bien un tour complet ; position à ± 0,3 m |
| P-35 | I | `avancer` 40 en cours, puis `monter` 5 ; à la fin, `continuer` | L'avance est abandonnée ; montée de 5 ± 0,3 m ; `continuer` refusé |
| P-36 | I, S | `avancer` 40 en cours, puis ordre refusé `altitude` 200 | L'avance se termine à 40 ± 0,3 m (I20) |
| P-37 | U | `definirCible(false)` : `orbite`, `travelling`, `suivre` | Refus « Coche d'abord un objectif » |
| P-38 | I | Orbite 1 tour droite, drone (0, 10, 10), objectif (0, 20) | Part vers x > 0 ; rayon 10 ± 0,5 m ; z 10 ± 0,3 ; une fois lancé, cap vers l'objectif ± 2° et nacelle -45 ± 2° ; fin à ± 0,5 m du départ |
| P-39 | I, S | Orbite, drone (0, 10, 10), objectif (0, 13) | Rayon porté à 5 ± 0,5 m ; jamais moins de 2,7 m de l'objectif |
| P-40 | I | Travelling avant 10 m, drone (0, 0, 2), objectif (0, 30) | Zoom préparé ≥ 1,49 avant d'avancer ; ensuite zoom / distance constant à 5 % ; zoom dans [1, 2] ; fin à y = 10 ± 0,3 |
| P-41 | I | Travelling arrière 20 m, drone (0, 10, 2), objectif (0, 20) | Course réduite à 10 ± 0,6 m, annoncée dans le message ; zoom final 2 ± 0,05 |
| P-42 | I | Suivi, drone (0, 10, 10), objectif (0, 20) allant au nord à 1,5 m/s, 20 s | Au bout de 20 s : drone au sud de l'objectif, distance 10 ± 1 m, cap 0 ± 2° |
| P-43 | U, S | En suivi, `cible:null` par pas de 0,1 s, puis retour de la cible | À 0,9 s, aucun message de perte ; à 1,2 s, arrêt demandé et message ; pas de reprise seule |
| P-44 | I | `[retour, monter 5]` depuis (30, 40, 5) | z ≥ 14,7 avant le trajet horizontal ; passage à (0, 0, 15) ± 0,3 ; moteurs en marche ; fin à (0, 0, 20) ± 0,3 |
| P-45 | I, S | `atterrir` depuis 10 m | Sous 3 m, descente ≤ 0,51 m/s ; z ≤ 0,3 à la coupure ; moteurs `false` ; mode `sol` |
| P-46 | U | `[suivre, monter 5]` avec objectif coché ; `[atterrir, avancer 5]` | Refus des deux suites (I19, I23) |

## 5. Priorité secondaire

| N° | Type | Entrée / action | Résultat attendu |
|---|---|---|---|
| S-11 | U | `envoyer({vnacelle:-100, vzoom:5})` 2 s, puis les opposés 2 s | Nacelle -90 puis 0 ; zoom 2 puis 1 |
| P-47 | I | `[avancer 10, monter 5]` : lire `etat()` à chaque pas | Progression dans [0, 1], croissante pour chaque ordre ; `reste` fini et ≥ 0 ; `file` passe de 1 à 0 élément |
| P-48 | I | `hauteurMax: 10`, `retour` depuis (0, 20, 5) | z ≤ 10,01 m ; arrivée à (0, 0) ± 0,3 (I18) |

## 6. Couverture et risques restants

| Exigence | Scénarios |
|---|---|
| Priorité absolue du stop | C-01 à C-04, P-01 à P-04, P-07 |
| `continuer` | P-05, P-06, P-08, P-22, P-28, P-35 |
| Refus d'une suite entière | C-05, P-14 à P-16, P-36, P-46 |
| Limites jamais franchies | P-09 à P-13, P-15, P-17 à P-20, P-48 |
| Perte de contact ou d'objectif | P-21, P-22, P-27, P-43 |
| Batterie | S-08, P-23 à P-27 |
| NaN et infini | S-03, P-03, P-16, P-20, P-28, P-29 |
| Analyse des phrases | C-01 à C-20 |
| Physique du simulateur | S-01 à S-11 |
| Décollage, déplacements, retour, atterrissage | P-30 à P-36, P-44, P-45 |
| Orbite, travelling, suivi | P-17 à P-19, P-37 à P-43 |
| `etat()` | P-47 |

Risques que la spec ne traite pas, donc sans scénario :
- collision avec l'objectif lors d'un simple `avancer`, et obstacles en général ;
- `lire()` ou `envoyer()` qui lève une exception ou répond en retard avec un vrai lien ;
- comportement à 0 % de batterie en vol.

À spécifier avant le passage au DJI Mini 3.

**Total : 79 scénarios** (20 commandes, 11 simulateur, 48 pilote).
