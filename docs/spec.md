# Jarvis Drone — spécification v1 (drone virtuel)

## But
Application web pour iPhone (Safari) qui commande un drone **à la voix, en français**, pendant que le vidéaste filme avec sa propre caméra. La v1 pilote un **drone virtuel**. Plus tard, un pont Android + télécommande RC-N1 remplacera le simulateur sans changer le reste : tout passe par l'interface `Lien`.

## Technique
- JavaScript pur, modules ES, aucune compilation. Tests : `node --test` (Node 24), fichiers `tests/*.test.js`.
- `package.json` avec `"type": "module"`, aucune dépendance d'exécution, sauf three.js copié dans `public/vendor/`.
- La logique (`public/src/`) ne touche ni au DOM ni à l'horloge : le temps arrive par `tick(dt)` en secondes.
- Code et messages en français.

## Repère et unités
Mètres, secondes, degrés. `x` = est, `y` = nord, `z` = hauteur au-dessus du décollage. `cap` : 0 = nord, 90 = est, dans [0, 360[. `nacelle` : 0 = horizon, -90 = vers le bas. `zoom` : de 1 à 2. Le décollage est en (0, 0, 0).

## Module `commandes.js`
`analyser(texte)` → `{ ok: true, ordres: Ordre[] }` ou `{ ok: false, message }`.

| Phrase (exemples) | Ordre |
|---|---|
| stop, arrête, arrête-toi, halte, pause | `{type:'stop'}` |
| décolle | `{type:'decoller'}` |
| atterris, pose-toi | `{type:'atterrir'}` |
| monte à 25 mètres, fais voler le drone à 25 mètres | `{type:'altitude', metres:25}` |
| monte (de 5 mètres) / descends (de 5 mètres) | `{type:'monter'\|'descendre', metres}` (défaut 3) |
| avance / recule / va à gauche / va à droite (de N mètres) | `{type:'avancer'\|'reculer'\|'gauche'\|'droite', metres}` (défaut 5) |
| tourne sur toi-même, tourne à droite de 90 degrés, fais demi-tour | `{type:'tourner', degres, sens:'droite'\|'gauche'}` (défaut 360, droite ; demi-tour 180) |
| tourne autour de l'objectif, fais une orbite, fais deux tours | `{type:'orbite', tours, sens}` (défaut 1, droite) |
| avance en dézoomant, avance en zoomant en arrière | `{type:'travelling', sens:'avant', metres}` (défaut 10) |
| recule en zoomant | `{type:'travelling', sens:'arriere', metres}` (défaut 10) |
| suis-la, suis la personne au polo rouge et pantalon noir | `{type:'suivre', haut:'rouge'\|null, bas:'noir'\|null}` |
| reviens, retourne au décollage, rentre | `{type:'retour'}` |
| continue, reprends | `{type:'continuer'}` |

- « lentement » / « doucement » ajoute `vitesse:'lente'` à l'ordre ; sinon `vitesse:'normale'`, pour tous les ordres de mouvement (pas stop, decoller, atterrir, continuer).
- Insensible à la casse, aux accents, à la ponctuation, aux apostrophes droites ou courbes et au mot « Jarvis ».
- Nombres en chiffres (virgule décimale admise) ou en lettres de zéro à deux cents (« vingt-cinq », « soixante et onze », « quatre-vingt-dix »).
- Enchaînement avec « puis », « ensuite », « après » : plusieurs ordres, dans l'ordre. **Si une partie n'est pas comprise, toute la phrase est refusée.**
- **Priorité sécurité : si un mot d'arrêt est présent n'importe où, le résultat est uniquement `[{type:'stop'}]`**, même dans « n'arrête pas ».
- Un mot qui contient seulement ces lettres n'est pas un ordre (« avancement », « stoppeur »).
- Nombre négatif, nul ou absurde : refus avec message. Texte vide : refus.

## Module `simulateur.js` — `class DroneVirtuel`, première implémentation de `Lien`
- `lire()` → copie `{x, y, z, cap, nacelle, zoom, vx, vy, vz, batterie, moteurs}`.
- `envoyer({vx, vy, vz, vcap, vnacelle, vzoom})` : vitesses **cibles** dans le repère monde ; clés absentes = 0.
- `demarrer()` / `couper()` : moteurs. `couper()` est refusé (retourne false) si z > 0,3.
- `tick(dt)` : intègre la position ; accélération limitée à 1,5 m/s² ; z ne passe jamais sous 0 ; batterie 100 → 0 en 30 minutes de vol. Un `dt` > 0,25 est découpé.

## Module `pilote.js` — `class Pilote({lien, limites})`
- `executer(ordres)` → `{accepte, message}`. Vérifie **toute** la suite avant de commencer. Une nouvelle suite remplace celle en cours.
- `tick(dt, {cible, contact})` : `cible` = `{x, y, vx, vy}` ou `null` ; `contact` = false si l'iPhone ne répond plus.
- `definirCible(bool)` : indique qu'un objectif est coché.
- `etat()` → `{mode, ordre, progression (0..1), reste, file, message}`, `mode` ∈ `sol | decollage | attente | mouvement | retour | atterrissage`.
- Décollage : monte à 2 m puis attend. Un ordre `altitude` au sol décolle d'abord ; les autres mouvements au sol sont refusés (« Dis d'abord : décolle »).
- Profil doux : accélération puis freinage, sans dépassement de plus de 0,3 m ; arrivée à 0,3 m près.
- `stop` : vitesse nulle demandée dans le même appel, la file est gardée pour `continuer`. `continuer` reprend ce qui **restait** à faire, une seule fois ; sans rien à reprendre : refus.
- `orbite` : garde le rayon (distance au moment de l'ordre, 5 m minimum), la hauteur, et l'objectif au centre de l'image (cap et nacelle). Sans objectif : refus « Coche d'abord un objectif ».
- `travelling` : le zoom compense la distance pour que l'objectif garde la même taille (zoom proportionnel à la distance). Avant = dézoome, arrière = zoome. Comme le zoom reste entre 1 et 2, le pilote prépare d'abord le zoom voulu ; si la course demandée n'est pas possible, elle est réduite et le message le dit. Objectif obligatoire.
- `suivre` : reste derrière à la distance de l'ordre (6 m minimum) avec l'objectif centré. Objectif perdu plus de 1 s : arrêt sur place et message.
- `retour` : monte à 15 m si plus bas, revient au-dessus du décollage, **attend sans atterrir**, puis la file continue.
- `atterrir` : descend à 0,5 m/s sous 3 m et coupe les moteurs au sol.

## Sécurité (dans `pilote.js`, jamais contournable par un ordre)
`limites` par défaut : `{hauteurMax:60, hauteurMin:2, distanceMax:100, vitesseMax:4, vitesseLente:1.2}`. `hauteurMax` est plafonnée à 120 quoi qu'on demande.
- Un ordre qui dépasse une limite est **refusé** avec la limite dans le message, avant tout mouvement.
- En orbite ou en suivi, le drone s'arrête à la limite au lieu de la franchir.
- `contact: false` plus de 1 s : arrêt sur place.
- Batterie ≤ 25 % : avertissement. Batterie ≤ 15 % : retour automatique ; seuls `stop` et `atterrir` restent acceptés ensuite.
- Toute valeur NaN ou infinie venue du lien ou de la cible : arrêt sur place, jamais transmise à `envoyer`.

## Écrans (hors tests unitaires)
1. **Voix** (principal) : action en très grand, progression, hauteur / distance / batterie, phrases possibles, STOP de 160 px.
2. **Image** : vue 3D de la caméra du drone ; toucher une personne ou un objet la coche ; boutons Suivre, Orbite, Zoom ciné, Retour ; STOP.
« Drone virtuel » reste toujours affiché. Jarvis répète l'ordre à voix haute. Les commandes marchent aussi au toucher si le micro est refusé.

## Ajout : inclinaison de la caméra
Ordres supplémentaires de `commandes.js` :
- « baisse la caméra » → `{type:'camera', degres:-20}` ; « lève la caméra » → `{type:'camera', degres:20}` (angle relatif, « de N degrés » possible).
- « regarde en bas » → `{type:'camera', angle:-90}` ; « regarde devant » → `{type:'camera', angle:0}` (angle absolu).

`vitesse` est ajoutée comme pour les mouvements. Dans `pilote.js` : accepté dès que le drone vole, nacelle bornée à [-90, 0], 30 °/s au plus (10 °/s si lente), le drone reste sur place pendant l'ordre. « baisse » et « lève » sans le mot « caméra » ne sont pas des ordres.

## Décisions après le plan de tests (prioritaires sur le reste)
- Les interprétations I1 à I35 de `docs/test-plan.md` sont retenues, sauf ce qui suit.
- **Retour automatique (batterie ≤ 15 %)** : arrivé au-dessus du décollage, le drone **atterrit** tout seul (au contraire du `retour` demandé, qui attend).
- `stop` pendant ce retour arrête le drone sur place ; le retour ne se relance pas seul, `atterrir` reste accepté.
- **Batterie ≤ 5 % en vol** : atterrissage automatique sur place, dans tous les cas, même après un `stop` ou sans contact.
- `etat().file` est le tableau des ordres en attente. `etat().reste` : mètres pour les déplacements, degrés pour `tourner`, `orbite` et `camera`, sinon null.

## Corrections après la revue (prioritaires sur tout ce qui précède)
**commandes.js**
- `decouperArrets(texte)` → `{ nombre, reste }` : nombre de mots d'arrêt, et texte après le dernier (tout le texte si aucun).
- Mots d'arrêt élargis : stopp, stoppe, « arrêt… » sous toutes ses formes verbales, « stop5 », « ne bouge plus », « annule ». Un faux arrêt coûte peu ; « stoppeur » reste ignoré.
- « avance d'un mètre », « d'1 mètre », « d'une dizaine de mètres » sont acceptés.
- « tourne à droite / à gauche » sans angle = 90° ; « tourne », « tourne sur toi-même » = 360°.

**pilote.js**
- `continuer` reprend aussi une file dont aucun ordre n'avait commencé.
- Suivi et orbite : `lente` limite le mouvement **relatif** à l'objectif ; `vitesseMax` reste la borne absolue. Le drone ne s'approche jamais à moins de 5 m (horizontal) de l'objectif par son propre mouvement ; si l'objectif vient vers lui, il s'écarte, ou à défaut s'immobilise avec une alerte.
- Sous `hauteurMin` : déplacements horizontaux, orbite, suivi et travelling refusés (« Monte d'abord »). Une suite qui monte d'abord est acceptée.
- `definirCible(...)` avec un nouvel objectif efface la mise de côté si elle contient orbite, travelling ou suivre.
- `prendreAlerte()` → texte ou null : dernière alerte spontanée non lue (contact ou objectif perdu, limite, batterie 25 %, retour ou atterrissage automatique, valeur illisible), puis l'efface.

**Écran masqué ou téléphone verrouillé** : traité comme une perte de contact, pas comme un `stop`.

## Écoute sur iPhone
- Safari ne déclare pas toujours une phrase définitive : un ordre part après 1,2 s sans nouveau mot (2,8 s si la phrase semble incomplète), une seule fois.
- « Jarvis » dit seul laisse 6 s pour donner l'ordre. Un arrêt annule cet appel.
- L'écran affiche ce que le micro entend, et signale un ordre valable dit sans « Jarvis » (sans l'exécuter).
- Rien entendu pendant 12 s : conseil d'activer la dictée.
