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

## À garantir dans l'application Android
1. Chien de garde natif, hors WebView : sans commande fraîche depuis 400 ms, vitesses nulles, puis fin du « virtual stick ». Ne jamais répéter la dernière vitesse.
2. STOP natif à l'écran, indépendant du JavaScript. Arrêt sur `onPause`, mort de la WebView, perte du kit DJI ou de la télécommande. Service au premier plan, écran allumé.
3. Bornes de vitesse, hauteur et distance revérifiées en natif ; valeurs non finies refusées.
4. Autorité = `isVirtualStickEnable` (seul indicateur fiable sur Mini 3). Reprise seulement par un geste sur l'Android.
5. Jamais couper les moteurs en vol. Garder les sécurités DJI (retour, batterie). Pas de décollage sans GPS ni point de départ.
6. Mesures datées : une télémétrie figée compte comme illisible.
7. Pont natif réservé aux pages embarquées, aucune navigation externe, débogage WebView coupé.
