// Transforme une phrase en français en ordres pour le pilote.
// Règle de prudence : chaque partie de la phrase doit être comprise EN ENTIER
// (un mot inconnu, une négation ou une unité étrange font refuser), sauf l'arrêt,
// qui gagne toujours.

const NOMBRE_MAX = 1000;

// Large exprès : un faux arrêt coûte peu. Se lit sur un texte sans accents, en minuscules.
// « stoppeur » n'en est pas un ; « arête » est ce que Safari entend parfois pour « arrête ».
const MOT_ARRET =
  /(?:^|[^a-z])(?:stop(?!p?eu[rs])[a-z]*|arret[a-z]*|aretes?|halte?s?|pause[a-z]*|annul[a-z]*|bouge[a-z]*[^a-z]+plus)(?![a-z])/g;
const SEPARATEUR = /\b(?:et )?(?:puis|ensuite|apres)\b/;
const LENTEMENT = /\b(?:(?:tres|tout|plus) )?(?:lentement|doucement)\b/g;
const SANS_EFFET = /\b(?:jarvis|s il (?:te|vous) plait|merci|maintenant|euh|un peu|environ|le drone)\b/g;

// ---------- Texte ----------
const serrer = (texte) => texte.replace(/\s+/g, ' ').trim();

// Minuscules, sans accents ni ponctuation ; garde « 2.5 » et transforme « -5 » en « moins 5 ».
function normaliser(texte) {
  return serrer(
    String(texte ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/(\d)[.,](?=\d)/g, '$1_')
      .replace(/[-\u2010-\u2015\u2212]\s*(?=\d)/g, ' moins ')
      .replace(/[°º]/g, ' degres ')
      .replace(/[^a-z0-9_%]+/g, ' ')
      .replace(/_/g, '.')
      .replace(/(\d)(?=[a-z%])/g, '$1 ')
      .replace(/([a-z%])(?=\d)/g, '$1 '),
  );
}

// Nombre de mots d'arrêt, et ce qui est dit après le dernier (tout le texte s'il n'y en a aucun).
export function decouperArrets(texte) {
  const entier = String(texte ?? '');
  const compose = entier.normalize('NFC');
  // Même longueur que `compose`, pour retrouver la position dans le texte d'origine
  const simple = Array.from({ length: compose.length }, (_, i) => compose[i].normalize('NFD')[0].toLowerCase()[0]).join('');
  const arrets = [...simple.matchAll(MOT_ARRET)];
  if (arrets.length === 0) return { nombre: 0, reste: entier };
  const dernier = arrets.at(-1);
  return { nombre: arrets.length, reste: compose.slice(dernier.index + dernier[0].length).trim() };
}

// ---------- Nombres en lettres ----------
const PETITS = new Map(
  ['zero', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
    'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'].map((mot, valeur) => [mot, valeur]),
).set('une', 1);
const DIZAINES = new Map(Object.entries({
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, nonante: 90,
}));

// Les trois lecteurs renvoient [valeur, position suivante], ou null si aucun nombre ne commence en i.
function lireMoinsDeVingt(mots, i) {
  if (!PETITS.has(mots[i])) return null;
  const valeur = PETITS.get(mots[i]);
  const suite = PETITS.get(mots[i + 1]);
  return valeur === 10 && suite >= 7 && suite <= 9 ? [10 + suite, i + 2] : [valeur, i + 1];
}

function lireMoinsDeCent(mots, i) {
  const quatreVingt = mots[i] === 'quatre' && /^vingts?$/.test(mots[i + 1] ?? '');
  const dizaine = quatreVingt ? 80 : DIZAINES.get(mots[i]);
  if (!dizaine) return lireMoinsDeVingt(mots, i);

  const fin = i + (quatreVingt ? 2 : 1);
  const resteMax = quatreVingt || dizaine === 60 ? 19 : 9;
  const et = mots[fin] === 'et';
  const reste = lireMoinsDeVingt(mots, et ? fin + 1 : fin);
  const valable = reste && reste[0] >= 1 && reste[0] <= resteMax && (!et || reste[0] === 1 || reste[0] === 11);
  return valable ? [dizaine + reste[0], reste[1]] : [dizaine, fin];
}

function lireNombre(mots, i) {
  const estCent = (mot) => mot === 'cent' || mot === 'cents';
  let centaines = 0;
  let fin = i;
  if (estCent(mots[i])) [centaines, fin] = [1, i + 1];
  else if (PETITS.get(mots[i]) >= 2 && PETITS.get(mots[i]) <= 9 && estCent(mots[i + 1])) {
    [centaines, fin] = [PETITS.get(mots[i]), i + 2];
  }
  const reste = lireMoinsDeCent(mots, fin);
  if (!centaines) return reste;
  return reste && reste[0] > 0 ? [centaines * 100 + reste[0], reste[1]] : [centaines * 100, fin];
}

const COLLECTIFS = new Map(Object.entries({
  dizaine: 10, quinzaine: 15, vingtaine: 20, trentaine: 30, quarantaine: 40, cinquantaine: 50, centaine: 100,
}));

function chiffrer(texte) {
  const mots = texte.split(' ');
  const sortie = [];
  for (let i = 0; i < mots.length;) {
    const lu = lireNombre(mots, i);
    sortie.push(lu ? String(lu[0]) : mots[i]);
    i = lu ? lu[1] : i + 1;
  }
  // « une dizaine de mètres » → « 10 metres »
  return sortie.join(' ').replace(/\b1 ([a-z]+aine) (?:de|d)\b/g, (tout, nom) => COLLECTIFS.get(nom) ?? tout);
}

// ---------- Quantité : « de 5 mètres », « à 25 m », « deux tours » ----------
const QUANTITE = /(?:\b(de|d|jusqu a|a) )?\b(\d+(?:\.\d+)?)(?![\d.])(?: (m|metres?|degres?|tours?|orbites?|fois)\b)?/;

function nomUnite(mot) {
  if (!mot) return null;
  if (mot.startsWith('m')) return 'metres';
  return mot.startsWith('degre') ? 'degres' : 'tours';
}

// Sépare la quantité du reste de la phrase. Un second nombre reste dans `reste` et la fera refuser.
function extraireQuantite(texte) {
  const m = QUANTITE.exec(texte);
  if (!m) return { reste: texte, quantite: null };
  return {
    reste: serrer(texte.replace(m[0], ' ')),
    quantite: { valeur: Number(m[2]), unite: nomUnite(m[3]), absolue: Boolean(m[1]?.endsWith('a')) },
  };
}

// ---------- Phrases ----------
const er = (racine) => `${racine}(?:e|es|ez|er)`; // avance, avances, avancez, avancer
const MONTER = er('mont');
const DESCENDRE = 'descend(?:s|ez|re)?';
const AVANCER = er('avanc');
const RECULER = er('recul');
const TOURNER = er('tourn');
const ATTERRIR = 'at+er+i(?:s|t|r|ssez)?';
const ALLER = '(?:va|vas|allez|aller)';
const FAIRE = '(?:fais|fait|faites|faire)';
const COTE = '(?:a|vers la|sur la) (gauche|droite)';
const OBJECTIF = '(?:de l objectif|de la personne|du sujet|de l objet|d elle|de lui)';
const DECOLLAGE = '(?:au (?:point de )?(?:decollage|depart)|a la base|a la maison)';

const INFINITIF = /^(?:fais|fait|faites) (?=(?:monter|descendre|avancer|reculer|tourner|decoller|atterrir)\b)/;

const metres = (q, defaut) => q?.valeur ?? defaut;

// motif : la phrase entière, une fois retirées la quantité et la vitesse.
// unite : celle que l'ordre accepte (aucune : un nombre fait refuser).
// exigee : sans cette quantité, la phrase ne convient pas.
// absolue : true = « à N » exigé, false = « à N » interdit, absent = indifférent.
const PHRASES = [
  { motif: er('decoll'), ordre: () => ({ type: 'decoller' }), sansVitesse: true },
  {
    motif: `(?:${ATTERRIR}|pos(?:e|es|er)(?: toi)?|posez(?: vous)?)`,
    ordre: () => ({ type: 'atterrir' }), sansVitesse: true,
  },
  {
    motif: `(?:${er('continu')}|reprend(?:s|re)?|reprenez)`,
    ordre: () => ({ type: 'continuer' }), sansVitesse: true,
  },
  {
    motif: `(?:${MONTER}|${DESCENDRE}|${FAIRE} voler|${er('vol')})`, unite: 'metres', absolue: true,
    ordre: (q) => ({ type: 'altitude', metres: q.valeur }),
  },
  { motif: MONTER, unite: 'metres', absolue: false, ordre: (q) => ({ type: 'monter', metres: metres(q, 3) }) },
  { motif: DESCENDRE, unite: 'metres', absolue: false, ordre: (q) => ({ type: 'descendre', metres: metres(q, 3) }) },
  { motif: AVANCER, unite: 'metres', absolue: false, ordre: (q) => ({ type: 'avancer', metres: metres(q, 5) }) },
  { motif: RECULER, unite: 'metres', absolue: false, ordre: (q) => ({ type: 'reculer', metres: metres(q, 5) }) },
  {
    motif: `${ALLER} ${COTE}`, unite: 'metres', absolue: false,
    ordre: (q, [, cote]) => ({ type: cote, metres: metres(q, 5) }),
  },
  {
    // Safari coupe parfois « dézoomant » en deux mots
    motif: `${AVANCER} en (?:des? ?zoomant|zoomant en arriere)`, unite: 'metres', absolue: false,
    ordre: (q) => ({ type: 'travelling', sens: 'avant', metres: metres(q, 10) }),
  },
  {
    motif: `${RECULER} en zoomant(?: en avant)?`, unite: 'metres', absolue: false,
    ordre: (q) => ({ type: 'travelling', sens: 'arriere', metres: metres(q, 10) }),
  },
  {
    motif: `${FAIRE} demi tour`,
    ordre: () => ({ type: 'tourner', degres: 180, sens: 'droite' }),
  },
  {
    motif: `${TOURNER}( sur (?:toi|vous) memes?)?(?: ${COTE})?`, unite: 'degres',
    // « tourne à droite » : un quart de tour ; « tourne (sur toi-même) » : un tour complet
    ordre: (q, [, surPlace, sens]) => ({
      type: 'tourner', degres: q?.valeur ?? (sens && !surPlace ? 90 : 360), sens: sens ?? 'droite',
    }),
  },
  {
    motif: `(?:${FAIRE}|${TOURNER}) sur (?:toi|vous) memes?(?: ${COTE})?`, unite: 'tours', exigee: true,
    ordre: (q, [, sens]) => ({ type: 'tourner', degres: q.valeur * 360, sens: sens ?? 'droite' }),
  },
  {
    motif: `${TOURNER} autour ${OBJECTIF}(?: ${COTE})?`, unite: 'tours',
    ordre: (q, [, sens]) => ({ type: 'orbite', tours: q?.valeur ?? 1, sens: sens ?? 'droite' }),
  },
  {
    motif: `${FAIRE}(?: autour ${OBJECTIF})?(?: ${COTE})?`, unite: 'tours', exigee: true,
    ordre: (q, [, sens]) => ({ type: 'orbite', tours: q.valeur, sens: sens ?? 'droite' }),
  },
  {
    motif: `(?:(?:reviens|revient|revenez|revenir|${er('rentr')})(?: ${DECOLLAGE})?|${er('retourn')} ${DECOLLAGE})`,
    ordre: () => ({ type: 'retour' }),
  },
  {
    motif: `${er('baiss')} la camera`, unite: 'degres', absolue: false,
    ordre: (q) => ({ type: 'camera', degres: -(q?.valeur ?? 20) }),
  },
  {
    motif: `${er('lev')} la camera`, unite: 'degres', absolue: false,
    ordre: (q) => ({ type: 'camera', degres: q?.valeur ?? 20 }),
  },
  { motif: `${er('regard')} (?:en|vers le) bas`, ordre: () => ({ type: 'camera', angle: -90 }) },
  { motif: `${er('regard')} (?:devant(?: toi)?|l horizon)`, ordre: () => ({ type: 'camera', angle: 0 }) },
].map((phrase) => ({ ...phrase, motif: new RegExp(`^${phrase.motif}$`) }));

// ---------- « suis la personne au polo rouge et pantalon noir » ----------
const SUIVRE = /^(?:suis|suit|suivre|suivez) (?:la|le|l)\b(?: (?:personne|homme|femme|fille|garcon|objectif|sujet|objet)\b)?/;
const VETEMENT = /^ (?:(?:et|avec|au|a|en|la|le|un|une|son|sa) )*(?:(polo|t shirt|tee shirt|tshirt|chemise|chemisier|veste|pull|maillot|haut)|(pantalon|jean|short|jupe|bas)) ([a-z]+)/;
const COULEURS = new Map(Object.entries({
  rouge: 'rouge', noir: 'noir', noire: 'noir', blanc: 'blanc', blanche: 'blanc', bleu: 'bleu', bleue: 'bleu',
  vert: 'vert', verte: 'vert', jaune: 'jaune', orange: 'orange', rose: 'rose', gris: 'gris', grise: 'gris',
  violet: 'violet', violette: 'violet', marron: 'marron', beige: 'beige',
}));

function lireSuivre(texte) {
  const debut = SUIVRE.exec(texte);
  if (!debut) return null;
  const ordre = { type: 'suivre', haut: null, bas: null };
  let suite = texte.slice(debut[0].length);
  while (suite) {
    const m = VETEMENT.exec(suite);
    const couleur = m && COULEURS.get(m[3]);
    const place = m?.[1] ? 'haut' : 'bas';
    if (!couleur || ordre[place]) return null;
    ordre[place] = couleur;
    suite = suite.slice(m[0].length);
  }
  return ordre;
}

// ---------- Analyse ----------
const refus = (message) => ({ ok: false, message });

function uniteAcceptee(phrase, quantite) {
  if (!quantite) return !phrase.exigee && phrase.absolue !== true;
  if (!phrase.unite) return false;
  if (phrase.absolue !== undefined && phrase.absolue !== quantite.absolue) return false;
  if (phrase.exigee) return quantite.unite === phrase.unite;
  return quantite.unite === null || quantite.unite === phrase.unite;
}

// Renvoie { ordre } ou { erreur } (erreur vide : phrase inconnue)
function lirePartie(partie) {
  const vitesse = partie.replace(LENTEMENT, ' ') === partie ? 'normale' : 'lente';
  const texte = serrer(partie.replace(LENTEMENT, ' ')).replace(INFINITIF, '');

  const suivre = lireSuivre(texte);
  if (suivre) return { ordre: { ...suivre, vitesse } };

  const chiffres = chiffrer(texte.replace(/\bun demi tour\b/, 'demi tour'));
  if (/\bmoins \d/.test(chiffres)) return { erreur: 'Donne-moi un nombre positif' };
  const { reste, quantite } = extraireQuantite(chiffres);

  const connues = PHRASES.filter((p) => p.motif.test(reste));
  if (connues.length === 0) return { erreur: '' };
  if (quantite?.valeur === 0) return { erreur: 'Donne-moi un nombre plus grand que zéro' };
  if (quantite?.valeur > NOMBRE_MAX) return { erreur: 'Ce nombre est trop grand' };

  const phrase = connues.find((p) => uniteAcceptee(p, quantite));
  if (!phrase) return { erreur: '' };
  const ordre = phrase.ordre(quantite, phrase.motif.exec(reste));
  return { ordre: phrase.sansVitesse ? ordre : { ...ordre, vitesse } };
}

export function analyser(texte) {
  if (decouperArrets(texte).nombre > 0) return { ok: true, ordres: [{ type: 'stop' }] };

  const phrase = serrer(normaliser(texte).replace(SANS_EFFET, ' '));
  if (!phrase) return refus('Je n’ai rien entendu, répète');

  const parties = phrase.split(SEPARATEUR).map(serrer);
  const ordres = [];
  for (const [i, partie] of parties.entries()) {
    const { ordre, erreur } = lirePartie(partie);
    if (!ordre) {
      const ou = parties.length > 1 ? ` la partie ${i + 1}` : '';
      return refus(erreur || `Je n’ai pas compris${ou}, dis-le autrement`);
    }
    ordres.push(ordre);
  }
  return { ok: true, ordres };
}
