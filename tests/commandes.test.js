import test from 'node:test';
import assert from 'node:assert/strict';
import { analyser } from '../public/src/commandes.js';

const STOP = { ok: true, ordres: [{ type: 'stop' }] };
const n = 'normale';

function donne(phrase, ...ordres) {
  assert.deepEqual(analyser(phrase), { ok: true, ordres }, `phrase : « ${phrase} »`);
}

function refuse(phrase) {
  const r = analyser(phrase);
  assert.equal(r.ok, false, `aurait dû être refusé : « ${phrase} » : ${JSON.stringify(r)}`);
  assert.equal(typeof r.message, 'string');
  assert.ok(r.message.trim().length > 0, 'un refus doit donner un message');
  assert.ok(!r.ordres?.length, 'un refus ne doit renvoyer aucun ordre');
}

test("C-01 (sécurité) chaque mot d'arrêt donne uniquement stop", () => {
  for (const p of [
    'stop', 'arrête', 'arrête-toi', 'arrête toi', 'halte', 'pause', 'STOP !!!', 'Jarvis, arrete',
    'arrêt', 'arrêtez', 'arrêter', 'stoppe',
  ]) assert.deepEqual(analyser(p), STOP, p);
});

test('C-02 (sécurité) stop efface tous les autres ordres de la phrase', () => {
  for (const p of ['monte à 25 mètres puis avance puis stop', 'stop puis décolle', 'avance puis pause puis recule'])
    assert.deepEqual(analyser(p), STOP, p);
});

test("C-03 (sécurité) « n'arrête pas » donne stop, apostrophe droite ou courbe", () => {
  for (const p of ["n'arrête pas", 'n\u2019arrête pas']) assert.deepEqual(analyser(p), STOP, p);
});

test("C-04 (sécurité) un mot d'arrêt gagne au milieu de mots inconnus", () => {
  assert.deepEqual(analyser('blabla arrête blabla'), STOP);
  assert.deepEqual(analyser('décolle puis fais un gâteau puis stop'), STOP);
});

test('C-05 (sécurité) une partie incomprise fait refuser toute la phrase', () => {
  for (const p of ['décolle puis fais un gâteau puis avance', 'fais un gâteau puis décolle', 'avance puis blabla']) refuse(p);
});

test('C-06 (sécurité) nombres négatifs, nuls ou absurdes refusés', () => {
  for (const p of [
    'monte de -5 mètres', 'avance de moins cinq mètres', 'avance de 0 mètre',
    'monte de zéro mètre', 'avance de 99999 mètres', 'fais 99999 tours',
    'monte à 0 mètre', 'fais zéro tour', 'tourne à droite de 0 degré',
  ]) refuse(p);
});

test('C-07 (sécurité) négation et mots ressemblants ne sont pas des ordres', () => {
  for (const p of ['ne décolle pas', 'stoppeur', 'avancement']) refuse(p);
});

test('C-08 décoller, atterrir et continuer, sans clé vitesse', () => {
  donne('JARVIS, Décolle !', { type: 'decoller' });
  donne('atterris', { type: 'atterrir' });
  donne('pose-toi', { type: 'atterrir' });
  donne('continue', { type: 'continuer' });
  donne('reprends', { type: 'continuer' });
});

test('C-09 altitude absolue', () => {
  donne('monte à 25 mètres', { type: 'altitude', metres: 25, vitesse: n });
  donne('fais voler le drone à 25 mètres', { type: 'altitude', metres: 25, vitesse: n });
  donne('Jarvis, fais voler le drone à vingt-cinq mètres', { type: 'altitude', metres: 25, vitesse: n });
});

test('C-10 déplacements, valeurs par défaut et virgule décimale', () => {
  donne('monte', { type: 'monter', metres: 3, vitesse: n });
  donne('descends', { type: 'descendre', metres: 3, vitesse: n });
  donne('monte de 5 mètres', { type: 'monter', metres: 5, vitesse: n });
  donne('descends de 4 mètres', { type: 'descendre', metres: 4, vitesse: n });
  donne('avance', { type: 'avancer', metres: 5, vitesse: n });
  donne('recule', { type: 'reculer', metres: 5, vitesse: n });
  donne('va à gauche', { type: 'gauche', metres: 5, vitesse: n });
  donne('va à droite', { type: 'droite', metres: 5, vitesse: n });
  donne('va à droite de 2,5 mètres', { type: 'droite', metres: 2.5, vitesse: n });
});

test('C-11 rotations', () => {
  donne('tourne sur toi-même', { type: 'tourner', degres: 360, sens: 'droite', vitesse: n });
  donne('tourne à droite de 90 degrés', { type: 'tourner', degres: 90, sens: 'droite', vitesse: n });
  donne('tourne à gauche de 45 degrés', { type: 'tourner', degres: 45, sens: 'gauche', vitesse: n });
  donne('fais demi-tour', { type: 'tourner', degres: 180, sens: 'droite', vitesse: n });
});

test('C-12 orbites', () => {
  for (const p of ["tourne autour de l'objectif", 'tourne autour de l\u2019objectif', 'fais une orbite'])
    donne(p, { type: 'orbite', tours: 1, sens: 'droite', vitesse: n });
  donne('fais deux tours', { type: 'orbite', tours: 2, sens: 'droite', vitesse: n });
});

test('C-13 travellings', () => {
  donne('avance en dézoomant', { type: 'travelling', sens: 'avant', metres: 10, vitesse: n });
  donne('avance en zoomant en arrière', { type: 'travelling', sens: 'avant', metres: 10, vitesse: n });
  donne('recule en zoomant', { type: 'travelling', sens: 'arriere', metres: 10, vitesse: n });
});

test('C-14 phrases ambiguës ou incomplètes refusées', () => {
  for (const p of ['avance en zoomant', 'recule en dézoomant', 'monte puis', 'puis monte', 'monte et avance']) refuse(p);
});

test('C-15 suivre, avec ou sans couleurs', () => {
  donne('suis-la', { type: 'suivre', haut: null, bas: null, vitesse: n });
  donne('suis la personne au polo rouge et pantalon noir', { type: 'suivre', haut: 'rouge', bas: 'noir', vitesse: n });
  donne('suis la personne au polo rouge', { type: 'suivre', haut: 'rouge', bas: null, vitesse: n });
});

test('C-16 retour : « décollage » ne fait pas décoller', () => {
  for (const p of ['reviens', 'retourne au décollage', 'rentre']) donne(p, { type: 'retour', vitesse: n });
});

test('C-17 vitesse lente, seulement pour les ordres de mouvement', () => {
  donne('avance lentement de 10 mètres', { type: 'avancer', metres: 10, vitesse: 'lente' });
  donne('tourne doucement', { type: 'tourner', degres: 360, sens: 'droite', vitesse: 'lente' });
  donne('reviens doucement', { type: 'retour', vitesse: 'lente' });
  donne('décolle doucement', { type: 'decoller' });
});

const UNITES = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const DIZAINES = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };
function enLettres(v) {
  if (v === 200) return 'deux cents';
  if (v >= 100) return `cent ${enLettres(v - 100)}`.trim();
  if (v < 20) return UNITES[v];
  if (v === 80) return 'quatre-vingts';
  if (v > 80) return `quatre-vingt-${UNITES[v - 80]}`;
  const dizaine = v >= 60 ? 6 : Math.floor(v / 10);
  const reste = v - dizaine * 10;
  if (reste === 0) return DIZAINES[dizaine];
  return DIZAINES[dizaine] + (reste === 1 || reste === 11 ? ' et ' : '-') + UNITES[reste];
}

test('C-18 nombres en lettres, de un à deux cents', () => {
  for (const [lettres, v] of [['vingt-cinq', 25], ['soixante et onze', 71], ['quatre-vingt-dix', 90], ['cent vingt', 120], ['deux cents', 200]])
    donne(`monte de ${lettres} mètres`, { type: 'monter', metres: v, vitesse: n });
  for (let v = 1; v <= 200; v++) {
    const lettres = enLettres(v);
    donne(`monte de ${lettres} mètres`, { type: 'monter', metres: v, vitesse: n });
    donne(`monte de ${lettres.replaceAll('-', ' ')} mètres`, { type: 'monter', metres: v, vitesse: n });
  }
});

test('C-19 enchaînement dans l’ordre avec puis, ensuite, après', () => {
  donne('décolle puis monte à 10 mètres ensuite avance après recule',
    { type: 'decoller' },
    { type: 'altitude', metres: 10, vitesse: n },
    { type: 'avancer', metres: 5, vitesse: n },
    { type: 'reculer', metres: 5, vitesse: n });
});

test('C-20 texte vide ou absent : refus sans exception', () => {
  for (const t of ['', '   ', 'Jarvis', null, undefined]) refuse(t);
});

test('C-21 (ajout, I5) une distance dans une autre unité que le mètre est refusée', () => {
  refuse('avance de 10 degrés');
  refuse('avance de 2 kilomètres');
});

test('C-22 (ajout) caméra : baisser et lever, angle relatif', () => {
  donne('baisse la caméra', { type: 'camera', degres: -20, vitesse: n });
  donne('lève la caméra', { type: 'camera', degres: 20, vitesse: n });
  donne('Jarvis, baisse la caméra de 30 degrés', { type: 'camera', degres: -30, vitesse: n });
  donne('lève la caméra de quarante-cinq degrés', { type: 'camera', degres: 45, vitesse: n });
  donne('baisse doucement la caméra', { type: 'camera', degres: -20, vitesse: 'lente' });
});

test('C-23 (ajout) caméra : regarder en bas ou devant, angle absolu', () => {
  donne('regarde en bas', { type: 'camera', angle: -90, vitesse: n });
  donne('regarde devant', { type: 'camera', angle: 0, vitesse: n });
  donne('regarde en bas lentement', { type: 'camera', angle: -90, vitesse: 'lente' });
});

test('C-24 (ajout, sécurité) « baisse » ou « lève » sans « caméra » : refus', () => {
  for (const p of ['baisse', 'lève', 'baisse de 20 degrés', 'lève de 5 mètres', 'décolle puis baisse']) refuse(p);
});

test('C-25 (ajout) caméra : angle nul ou négatif refusé, enchaînement et stop respectés', () => {
  refuse('baisse la caméra de 0 degré');
  refuse('baisse la caméra de -10 degrés');
  refuse('baisse la caméra de moins dix degrés');
  donne('baisse la caméra puis avance',
    { type: 'camera', degres: -20, vitesse: n }, { type: 'avancer', metres: 5, vitesse: n });
  assert.deepEqual(analyser('baisse la caméra puis stop'), STOP);
});
