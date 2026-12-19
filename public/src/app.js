import { analyser } from './commandes.js';
import { DroneVirtuel } from './simulateur.js';
import { Pilote } from './pilote.js';
import { Vue } from './scene.js';
import { Voix } from './voix.js';

const $ = (id) => document.getElementById(id);
const drone = new DroneVirtuel();
const pilote = new Pilote({ lien: drone });
let vue;
try {
  vue = new Vue($('camera'));
} catch (erreur) { // pas de 3D : l'écran Voix et STOP restent utilisables
  console.error(erreur);
  vue = { sujets: [], tick() {}, rendre() {}, cadrer: () => null, toucher: () => null, chercher: () => [] };
}
let objectif = null;
let refus = null; // { texte, fin } : message de refus affiché quelques secondes

// ---------- Ordres ----------
const cible = () => objectif && { x: objectif.x, y: objectif.y, vx: objectif.vx, vy: objectif.vy };

function cocher(sujet) {
  if (sujet === objectif) return;
  objectif = sujet;
  pilote.definirCible(Boolean(sujet));
  // Donne tout de suite la nouvelle position : l'ordre qui suit se calcule dessus.
  pilote.tick(0, { cible: cible(), contact: true });
}

function choisirPersonne(ordre) {
  if (!ordre.haut && !ordre.bas) return objectif ? null : 'Touche d’abord une personne sur l’image';
  const trouves = vue.chercher(ordre);
  if (trouves.length === 0) return 'Je ne vois personne habillé comme ça';
  if (trouves.length > 1) return 'Plusieurs personnes correspondent, précise le haut et le bas';
  cocher(trouves[0]);
  return null;
}

function refuser(texte, parler) {
  refus = { texte, fin: performance.now() + 6000 };
  if (parler) voix.dire(texte);
  return { accepte: false, message: texte };
}

function commander(texte, { parler = true } = {}) {
  garderEcran();
  const lu = analyser(texte);
  if (!lu.ok) return refuser(lu.message, parler);
  const avant = objectif;
  for (const ordre of lu.ordres) {
    const souci = ordre.type === 'suivre' ? choisirPersonne(ordre) : null;
    if (souci) { cocher(avant); return refuser(souci, parler); }
  }
  const reponse = pilote.executer(lu.ordres);
  if (!reponse.accepte) { cocher(avant); return refuser(reponse.message, parler); }
  refus = null;
  if (parler) voix.dire(reponse.message);
  return reponse;
}

function immobiliser() {
  pilote.executer([{ type: 'stop' }]);
  refus = null;
  globalThis.speechSynthesis?.cancel();
}

// STOP au doigt : périme aussi l'ordre que le micro était en train d'entendre.
function arreter() {
  immobiliser();
  voix.oublier();
}

// ---------- Voix ----------
let entendu = null; // { texte, fin } : derniers mots compris par le micro
const MICRO = {
  attente: 'J’ouvre le micro…',
  coupe: 'Activer le micro',
  ecoute: 'Jarvis écoute',
  refuse: 'Micro refusé',
  indisponible: 'Micro absent ici',
  reprise: 'Je n’entends plus',
  panne: 'Relancer le micro',
};
const voix = new Voix({
  surPhrase: (texte) => commander(texte),
  surEntendu: (texte) => { entendu = { texte, fin: performance.now() + 8000 }; },
  surSansNom: () => refuser('Dis « Jarvis » avant ton ordre', false),
  surArret: immobiliser,
  surEtat: (etat) => {
    if (etat === 'muet') return refuser('Je n’entends rien. Active la dictée : Réglages, Général, Clavier', false);
    $('micro').setAttribute('aria-pressed', String(etat === 'ecoute'));
    $('micro-texte').textContent = MICRO[etat];
    if (etat === 'refuse') refuser('Autorise le micro dans les réglages de Safari, ou touche les ordres', false);
    if (etat === 'refuse' || etat === 'panne') {
      // Sans micro, « stop » ne marche plus à la voix : on n'achève pas un mouvement sans contrôle.
      if (pilote.etat().mode === 'mouvement') immobiliser();
      if (etat === 'panne') refuser('Je n’entends plus ta voix, relance le micro', true);
    }
    if (etat === 'indisponible') refuser('Ouvre Jarvis dans Safari pour parler, ou touche les ordres', false);
  },
});
$('micro').addEventListener('click', () => {
  if (!voix.active) $('micro-texte').textContent = MICRO.attente;
  voix.basculer();
  garderEcran();
});

// ---------- Boutons ----------
for (const b of document.querySelectorAll('[data-stop]')) {
  b.addEventListener('pointerdown', arreter);
  b.addEventListener('click', arreter); // clavier, VoiceOver
}
for (const b of document.querySelectorAll('[data-ordre]')) {
  b.addEventListener('click', () => commander(b.dataset.ordre));
}

function montrer(nom) {
  document.body.dataset.vue = nom;
  $('vue-voix').hidden = nom !== 'voix';
  $('vue-image').hidden = nom !== 'image';
}
$('ouvrir-image').addEventListener('click', () => montrer('image'));
$('fermer-image').addEventListener('click', () => montrer('voix'));
$('camera').addEventListener('pointerup', (e) => {
  const r = $('camera').getBoundingClientRect();
  const sujet = vue.toucher(e.clientX - r.left, e.clientY - r.top);
  const occupe = ['orbite', 'travelling', 'suivre'].includes(pilote.etat().ordre?.type) && pilote.etat().mode === 'mouvement';
  if (occupe) return refuser('Arrête d’abord le mouvement pour changer d’objectif', false);
  cocher(sujet);
});

const LISTE = [
  ['Décoller et revenir', ['Décolle', 'Monte à 25 mètres', 'Retourne au décollage', 'Atterris']],
  ['Se déplacer', ['Avance lentement de 20 mètres', 'Recule de 10 mètres', 'Va à gauche de 5 mètres', 'Va à droite de 5 mètres', 'Monte de 5 mètres', 'Descends de 5 mètres', 'Tourne lentement sur toi-même']],
  ['Avec un objectif', ['Suis la personne au polo rouge et pantalon noir', 'Tourne autour de l’objectif lentement', 'Avance en dézoomant', 'Recule en zoomant']],
  ['Caméra', ['Baisse la caméra', 'Lève la caméra', 'Regarde en bas', 'Regarde devant']],
  ['Enchaîner', ['Monte à 15 mètres puis avance de 10 mètres puis tourne sur toi-même', 'Continue']],
];
function boutonOrdre(texte, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = `« ${texte} »`;
  b.addEventListener('click', action);
  return b;
}
for (const [titre, ordres] of LISTE) {
  const h = document.createElement('h3');
  h.textContent = titre;
  $('liste-ordres').append(h, ...ordres.map((o) => boutonOrdre(o, () => {
    const r = commander(o);
    if (r.accepte) $('ordres').close();
    else $('saisie-reponse').textContent = r.message;
  })));
}
$('ouvrir-ordres').addEventListener('click', () => { $('saisie-reponse').textContent = ''; $('ordres').showModal(); });
$('fermer-ordres').addEventListener('click', () => $('ordres').close());
$('saisie').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = commander($('texte').value);
  $('saisie-reponse').textContent = r.message;
  if (r.accepte) { $('texte').value = ''; $('ordres').close(); }
});

// ---------- Affichage ----------
const TITRES = {
  decoller: 'Je décolle', monter: 'Je monte', descendre: 'Je descends',
  avancer: 'J’avance', reculer: 'Je recule', gauche: 'À gauche', droite: 'À droite', tourner: 'Je tourne',
  orbite: 'En orbite', travelling: 'Zoom ciné', suivre: 'En suivi', retour: 'Je reviens', atterrir: 'J’atterris', camera: 'Je cadre',
};
const EN_METRES = new Set(['altitude', 'monter', 'descendre', 'avancer', 'reculer', 'gauche', 'droite', 'travelling']);

function titre(e, d) {
  if (e.mode === 'sol') return 'Au sol';
  if (e.mode === 'attente') return 'J’attends';
  if (e.mode === 'decollage') return TITRES.decoller;
  if (e.mode === 'retour') return TITRES.retour;
  if (e.mode === 'atterrissage') return TITRES.atterrir;
  if (e.ordre?.type === 'altitude') return e.ordre.metres < d.z ? TITRES.descendre : TITRES.monter;
  return TITRES[e.ordre?.type] ?? 'En vol';
}

// Toujours trois ordres, chacun à une place stable : rien ne glisse sous le doigt.
function idees(e) {
  if (e.mode === 'sol') return ['Décolle', 'Monte à 25 mètres', 'Monte à 15 mètres puis avance'];
  return [
    objectif ? 'Tourne autour de l’objectif' : 'Suis la personne au polo rouge',
    e.mode === 'attente' && e.file.length > 0 ? 'Continue' : 'Avance lentement',
    'Retourne au décollage',
  ];
}

let cleIdees = '';
function ecrire(el, texte) { if (el.textContent !== texte) el.textContent = texte; }

function afficher(d, e) {
  if (refus && performance.now() > refus.fin) refus = null;
  const suivi = e.mode === 'mouvement' && e.ordre?.type === 'suivre' && objectif;
  const detail = refus?.texte ?? (suivi ? `Je garde dans l’image : ${objectif.nom}` : e.message || (objectif ? `Objectif : ${objectif.nom}` : 'Prêt'));
  for (const suffixe of ['', '-image']) {
    ecrire($(`action${suffixe}`), titre(e, d));
    if (suffixe === '' || refus || objectif || e.mode !== 'attente') ecrire($(`detail${suffixe}`), detail);
  }
  if (!refus && !objectif && e.mode === 'attente' && document.body.dataset.vue === 'image') {
    const visible = vue.sujets.some((s) => vue.cadrer(s));
    ecrire($('detail-image'), visible ? 'Touche une personne ou un objet' : 'Baisse la caméra pour voir le sol');
  }
  $('action').classList.toggle('long', $('action').textContent.length > 8);
  document.querySelector('.action').classList.toggle('refus', Boolean(refus));
  $('detail-image').classList.toggle('refus', Boolean(refus));

  const enCours = !['sol', 'attente'].includes(e.mode) && e.ordre?.type !== 'suivre';
  $('avance').classList.toggle('visible', enCours);
  if (enCours) {
    $('plein').style.transform = `scaleX(${e.progression})`;
    ecrire($('fait'), `${Math.round(e.progression * 100)} %`);
    ecrire($('reste'), EN_METRES.has(e.ordre?.type) && Number.isFinite(e.reste) ? `encore ${Math.ceil(e.reste)} m` : '');
  }

  const valeurs = { hauteur: `${Math.round(d.z)} m`, distance: `${Math.round(Math.hypot(d.x, d.y))} m`, batterie: `${Math.ceil(d.batterie)} %` };
  for (const el of document.querySelectorAll('[data-mesure]')) {
    ecrire(el, valeurs[el.dataset.mesure]);
    if (el.dataset.mesure === 'batterie') el.classList.toggle('alerte', d.batterie <= 25);
  }

  for (const b of document.querySelectorAll('.gestes button')) {
    const type = { Suivre: 'suivre', Orbite: 'orbite', 'Zoom ciné': 'travelling', Retour: 'retour' }[b.textContent.trim()];
    b.classList.toggle('actif', enCoursDe(e, type));
  }

  if (entendu && performance.now() > entendu.fin) entendu = null;
  // Les mots les plus récents restent visibles.
  const court = entendu && (entendu.texte.length > 34 ? `…${entendu.texte.slice(-33)}` : entendu.texte);
  ecrire($('entendu'), court ? `J’entends : ${court}` : 'Dis « Jarvis », puis');
  $('entendu').classList.toggle('actif', Boolean(court));
  const liste = idees(e);
  if (liste.join() !== cleIdees) {
    cleIdees = liste.join();
    $('idees').replaceChildren(...liste.map((t) => boutonOrdre(t, () => commander(t))));
  }
}
const enCoursDe = (e, type) => !['sol', 'attente'].includes(e.mode) && e.ordre?.type === type;

function afficherCadre() {
  const c = objectif && vue.cadrer(objectif);
  $('cadre').hidden = !c;
  if (!c) return;
  Object.assign($('cadre').style, { transform: `translate(${c.x}px, ${c.y}px)`, width: `${c.largeur}px`, height: `${c.hauteur}px` });
  ecrire($('cadre-nom'), objectif.nom);
}

// ---------- Boucle ----------
let avant = performance.now();
let derniereErreur = '';
function signaler(erreur) {
  if (derniereErreur === String(erreur)) return;
  derniereErreur = String(erreur);
  console.error(erreur);
}

// Le pilotage et l'affichage sont séparés : un écran en panne n'empêche pas les sécurités de tourner.
function piloter(dt) {
  try {
    vue.tick(dt);
    pilote.tick(dt, { cible: cible(), contact: !document.hidden });
    const alerte = pilote.prendreAlerte();
    if (alerte) voix.dire(alerte);
  } catch (erreur) {
    signaler(erreur);
    immobiliser();
    drone.envoyer({});
  }
  drone.tick(dt);
}

function boucle(maintenant) {
  requestAnimationFrame(boucle);
  // Téléphone lent : on rattrape le temps réel par petits pas, au lieu de ralentir le drone.
  const dt = Math.min(Math.max((maintenant - avant) / 1000, 0), 0.6);
  avant = maintenant;
  const pas = Math.max(1, Math.ceil(dt / 0.05));
  for (let i = 0; i < pas; i++) piloter(dt / pas);
  try {
    const d = drone.lire();
    afficher(d, pilote.etat());
    if (document.body.dataset.vue === 'image') { vue.rendre(d); afficherCadre(); }
  } catch (erreur) {
    signaler(erreur);
  }
}
requestAnimationFrame(boucle);

// ---------- Téléphone ----------
let verrou = null;
async function garderEcran() {
  try { verrou ??= await navigator.wakeLock?.request('screen'); verrou?.addEventListener('release', () => { verrou = null; }, { once: true }); } catch { verrou = null; }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return garderEcran();
  // Écran éteint ou autre appli : Safari gèle la page. On joue tout de suite la perte de contact.
  voix.oublier();
  for (let i = 0; i < 40; i++) piloter(0.1);
});
