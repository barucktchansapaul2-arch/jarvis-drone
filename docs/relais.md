# Relais iPhone ↔ drone

iPhone (voix, écran) ⇄ WebRTC en Wi-Fi ⇄ relais ⇄ drone. Le relais est une page web : dans un navigateur du PC avec le drone virtuel, ou dans l'application Android avec le vrai Mini 3 (RC-N1, kit DJI v5).

## Qui fait quoi
- **Le relais décide** : pilote, limites, batterie, perte de contact. L'iPhone n'envoie que des ordres, jamais des vitesses.
- `poste.js` réunit pilote + drone + scène. L'iPhone seul et le relais utilisent le même.
- `session.js` (relais) et `distant.js` (iPhone) parlent le protocole ci-dessous. `liaison.js` ouvre la connexion WebRTC.

## Appairage (sans serveur extérieur)
1. Le relais affiche un QR : adresse de Jarvis + `#relais=` + offre WebRTC compressée, adresse locale et jeton à usage unique.
2. L'iPhone le scanne ; l'utilisateur confirme « Relier ».
3. L'iPhone envoie sa réponse à `http://<ip locale>:8131/reponse` (image, sinon nouvel onglet : une page https ne peut pas faire de requête http ordinaire).
4. Seules les adresses IPv4 privées sont acceptées. Le port 8131 n'offre que `/reponse`, avec le jeton.

## Protocole (JSON)
Les âges se mesurent avec la seule horloge du relais : il met son heure `h` dans chaque état, l'iPhone renvoie la dernière reçue.

iPhone → relais : `{n, h, arrets, …}`, `arrets` = nombre de STOP depuis le début
- canal `pouls` (sans renvoi, toutes les 150 ms) : `pouls`, et aussi `stop` et `masque`.
- canal `ordres` (fiable) : `{n:'ordres', id, ordres}`, `{n:'toucher', id, u, v}` (position 0..1 dans l'image), `stop`, `masque` (écran éteint ou page quittée).

relais → iPhone (canal `ordres`)
- `{n:'etat', h, arrets, …instantané}` 10 fois par seconde, `{n:'reponse', id, accepte, message}`.

## Sécurité
- STOP part sur les deux canaux puis dans chaque pouls. Sans confirmation en 0,7 s, l'iPhone demande de prendre la télécommande. Wi-Fi saturé ou coupé : STOP peut arriver tard, c'est la perte de contact qui arrête le drone.
- Contact = 3 pouls réguliers (moins de 0,5 s d'écart) et une heure `h` de moins de 0,7 s. Sinon le pilote immobilise le drone 1 s plus tard. Rien ne repart tout seul.
- Un ordre est refusé s'il est antérieur au dernier arrêt (iPhone, relais, télécommande) ou vieux de plus de 1,5 s.
- Relais gelé plus de 0,5 s : arrêt au réveil.
- Un message invalide est ignoré. Un seul iPhone à la fois.
- Télécommande reprise en main, ou état inconnu : aucune vitesse envoyée, tout ordre refusé.
- Une image en panne n'empêche ni la surveillance ni l'atterrissage.

## Application Android (`android/`)
`Garde.kt` borne chaque vitesse ; `Vol.kt` décide (main, décollage, atterrissage, mesures) sans dépendre d'Android ni de DJI, donc testé seul ; `Drone.kt` traduit vers le kit ; `MainActivity.kt` est l'écran.
1. Page muette depuis 400 ms : vitesses nulles ; depuis 5 s : main rendue. La dernière vitesse n'est jamais répétée.
2. STOP natif : rien ne repart avant que la page l'ait pris en compte. Il annule un décollage ou un atterrissage, en insistant.
3. Main rendue = `disableVirtualStick` répété jusqu'à confirmation. « Tu as la main » ne s'affiche qu'ensuite ; sinon « Appuie sur PAUSE ».
4. La main ne se prend que par un geste sur l'Android. Manettes, PAUSE, retour, changement de mode, écran quitté : elle est rendue. Pas de service en arrière-plan, exprès.
5. Décollage refusé sans GPS, point de départ, boussole, moteurs connus ou 30 % de batterie.
6. Origine du vol = position au démarrage des moteurs, fixe. Position figée, saut de position, GPS faible ou liaison muette = illisible, donc sur place.
7. « Atterris » = atterrissage automatique DJI, possible même sans mesures. À 5 % de batterie il part seul, même après un STOP.
8. Mauvais sens pendant 1,2 s : arrêt et main rendue.

Construire : `sh construire.sh :app:assembleDebug` dans `android/`. La clé DJI va dans `android/local.properties` (`djiCle=…`), jamais dans le dépôt. Elle est lisible dans l'APK : ne pas le diffuser.

### À vérifier sur l'appareil, hélices retirées
- Application tuée ou câble débranché, Jarvis aux commandes : manettes et PAUSE répondent-elles ?
- Valeurs de `isVirtualStickEnable` et du mode de vol après la prise de main, et pendant le décollage (journal `JarvisDrone`).
- Format vidéo réel et décodage dans la WebView. Ensuite seulement, en terrain dégagé : sens des axes à basse vitesse.
