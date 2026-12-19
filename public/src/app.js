import { analyser } from './commandes.js';
import { DroneVirtuel } from './simulateur.js';
import { Poste } from './poste.js';
import { PosteDistant } from './distant.js';
import { lireInvitation, rejoindre } from './liaison.js';
import { Vue } from './scene.js';
import { Voix } from './voix.js';

const $ = (id) => document.getElementById(id);
let vue;
try {
  vue = new Vue($('camera'));
} catch (erreur) { // pas de 3D : l'écran Voix et STOP restent utilisables
  console.error(erreur);
  vue = { sujets: [], tick() {}, rendre() {}, cadrer: () => null, toucher: () => null, chercher: () => [] };
}
let poste = new Poste({ lien: new DroneVirtuel(), vue }); // remplacé par un PosteDistant une fois relié
let dernier = poste.instantane(); // ce que l'écran affiche
let arrets = 0; // pour ignorer la réponse d'un ordre donné avant un STOP
let refus = null; // { texte, fin } : message de refus affiché quelques secondes

// ---------- Ordres ----------
function refuser(texte, parler) {
  refus = { texte, fin: performance.now() + 6000 };
  if (parler) voix.dire(texte);
  return { accepte: false, message: texte };
}

async function commander(texte, { parler = true } = {}) {
  garderEcran();
  const lu = analyser(texte);
  if (!lu.ok) return refuser(lu.message, parler);
  const avantArret = arrets;
  const reponse = await poste.executer(lu.ordres);
  if (avantArret !== arrets) return { accepte: false, message: '' };
  if (!reponse.accepte) return refuser(reponse.message, parler);
  refus = null;
  if (parler) voix.dire(reponse.message);
  return reponse;
}

function immobiliser() {
  arrets++;
  poste.arreter();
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
      if (dernier.etat.mode === 'mouvement') immobiliser();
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
async function toucherImage(u, v) {
  const r = await poste.toucher(u, v);
  if (!r.accepte) refuser(r.message, false);
}
// Le flux du relais remplit l'écran en étant recadré : on retrouve la partie visible.
function recadrage(video) {
  const { clientWidth: l, clientHeight: h, videoWidth: vl, videoHeight: vh } = video;
  if (!vl || !vh) return null;
  const echelle = Math.max(l / vl, h / vh);
  return { largeur: vl * echelle, hauteur: vh * echelle, x: (l - vl * echelle) / 2, y: (h - vh * echelle) / 2 };
}
$('camera').addEventListener('pointerup', (e) => {
  const z = $('camera').getBoundingClientRect();
  toucherImage((e.clientX - z.left) / z.width, (e.clientY - z.top) / z.height);
});
$('flux').addEventListener('pointerup', (e) => {
  const z = $('flux').getBoundingClientRect();
  const c = recadrage($('flux'));
  if (c) toucherImage((e.clientX - z.left - c.x) / c.largeur, (e.clientY - z.top - c.y) / c.hauteur);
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
  $('liste-ordres').append(h, ...ordres.map((o) => boutonOrdre(o, async () => {
    const r = await commander(o);
    if (r.accepte) $('ordres').close();
    else $('saisie-reponse').textContent = r.message;
  })));
}
$('ouvrir-ordres').addEventListener('click', () => { $('saisie-reponse').textContent = ''; $('ordres').showModal(); });
$('fermer-ordres').addEventListener('click', () => $('ordres').close());
$('saisie').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await commander($('texte').value);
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
    dernier.objectif ? 'Tourne autour de l’objectif' : 'Suis la personne au polo rouge',
    e.mode === 'attente' && e.file.length > 0 ? 'Continue' : 'Avance lentement',
    'Retourne au décollage',
  ];
}

let cleIdees = '';
function ecrire(el, texte) { if (el.textContent !== texte) el.textContent = texte; }

function afficher() {
  const { etat: e, mesures: d, objectif } = dernier;
  if (refus && performance.now() > refus.fin) refus = null;
  const suivi = e.mode === 'mouvement' && e.ordre?.type === 'suivre' && objectif;
  const detail = dernier.perdu ? 'Liaison perdue avec le drone' : refus?.texte ?? (suivi ? `Je garde dans l’image : ${objectif}` : e.message || (objectif ? `Objectif : ${objectif}` : 'Prêt'));
  for (const suffixe of ['', '-image']) {
    ecrire($(`action${suffixe}`), dernier.perdu ? 'Coupé' : titre(e, d));
    if (suffixe === '' || refus || objectif || e.mode !== 'attente') ecrire($(`detail${suffixe}`), detail);
  }
  if (!refus && !objectif && e.mode === 'attente' && document.body.dataset.vue === 'image') {
    ecrire($('detail-image'), dernier.reel ? 'Je reste sur place' : dernier.sujetVisible ? 'Touche une personne ou un objet' : 'Baisse la caméra pour voir le sol');
  }
  $('action').classList.toggle('long', $('action').textContent.length > 8);
  document.querySelector('.action').classList.toggle('refus', Boolean(refus || dernier.perdu));
  $('detail-image').classList.toggle('refus', Boolean(refus || dernier.perdu));

  const enCours = !['sol', 'attente'].includes(e.mode) && e.ordre?.type !== 'suivre';
  $('avance').classList.toggle('visible', enCours);
  if (enCours) {
    $('plein').style.transform = `scaleX(${e.progression})`;
    ecrire($('fait'), `${Math.round(e.progression * 100)} %`);
    ecrire($('reste'), EN_METRES.has(e.ordre?.type) && Number.isFinite(e.reste) ? `encore ${Math.ceil(e.reste)} m` : '');
  }

  // Une mesure illisible arrive vide du relais : ne pas l'afficher comme un zéro.
  const lue = (v, texte) => (Number.isFinite(v) ? texte(v) : '–');
  const valeurs = {
    hauteur: lue(d.z, (z) => `${Math.round(z)} m`),
    distance: lue(d.x, () => `${Math.round(Math.hypot(d.x, d.y))} m`),
    batterie: lue(d.batterie, (b) => `${Math.ceil(b)} %`),
  };
  const nature = poste.distant ? (dernier.reel ? 'Drone réel' : 'Relais, drone virtuel') : 'Drone virtuel';
  for (const el of document.querySelectorAll('.virtuel')) { ecrire(el, nature); el.classList.toggle('reel', Boolean(dernier.reel)); }
  for (const el of document.querySelectorAll('[data-mesure]')) {
    ecrire(el, valeurs[el.dataset.mesure]);
    if (el.dataset.mesure === 'batterie') el.classList.toggle('alerte', Number.isFinite(d.batterie) && d.batterie <= 25);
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
  const c = !dernier.perdu && dernier.cadre;
  const { clientWidth, clientHeight } = $('camera');
  const zone = poste.distant ? recadrage($('flux')) : { x: 0, y: 0, largeur: clientWidth, hauteur: clientHeight };
  $('cadre').hidden = !c || !zone;
  if (!c || !zone) return;
  Object.assign($('cadre').style, {
    transform: `translate(${zone.x + c.x * zone.largeur}px, ${zone.y + c.y * zone.hauteur}px)`,
    width: `${c.largeur * zone.largeur}px`,
    height: `${c.hauteur * zone.hauteur}px`,
  });
  ecrire($('cadre-nom'), dernier.objectif);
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
    poste.tick(dt, !document.hidden);
    const alerte = poste.prendreAlerte();
    if (alerte) voix.dire(alerte);
  } catch (erreur) {
    signaler(erreur);
  }
}

function boucle(maintenant) {
  requestAnimationFrame(boucle);
  // Téléphone lent : on rattrape le temps réel par petits pas, au lieu de ralentir le drone.
  const dt = Math.min(Math.max((maintenant - avant) / 1000, 0), 0.6);
  avant = maintenant;
  const pas = Math.max(1, Math.ceil(dt / 0.05));
  for (let i = 0; i < pas; i++) piloter(dt / pas);
  try {
    dernier = poste.instantane() ?? dernier;
    afficher();
    if (document.body.dataset.vue === 'image') { poste.rendre(); afficherCadre(); }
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
  if (poste.distant) poste.masquer(document.hidden);
  if (!document.hidden) return garderEcran();
  // Écran éteint ou autre appli : Safari gèle la page. On joue tout de suite la perte de contact.
  voix.oublier();
  if (poste.distant) return; // le relais vient d'être prévenu
  for (let i = 0; i < 40; i++) piloter(0.1);
});

// ---------- Relier au relais (QR scanné) ----------
async function proposerLiaison() {
  if (!location.hash.startsWith('#relais=')) return;
  const invitation = await lireInvitation(location.hash);
  history.replaceState(null, '', location.pathname); // le code ne sert qu'une fois
  $('relier-texte').textContent = invitation
    ? `Le téléphone de la télécommande propose de te relier (${new URL(invitation.url).hostname}). Les deux doivent être sur le même Wi-Fi.`
    : 'Ce code n’est pas valable. Scanne de nouveau celui du téléphone de la télécommande.';
  $('relier-oui').hidden = !invitation;
  $('relier').showModal();
  $('relier-oui').onclick = () => relier(invitation).catch((erreur) => { signaler(erreur); $('relier-texte').textContent = 'La liaison a échoué. Scanne un nouveau code.'; });
}

let annuler = () => {};
const DELAI_LIAISON = 30000; // ms

async function relier(invitation) {
  $('relier-oui').hidden = true;
  $('relier-texte').textContent = 'Je me relie…';
  const { pc, ouverts, adresseReponse } = await rejoindre(invitation, (flux) => { $('flux').srcObject = flux; $('flux').play().catch(() => {}); });
  let abandon = false;
  annuler = () => { abandon = true; pc.close(); };
  // Une page sécurisée ne peut pas parler directement au relais : une image suffit souvent, sinon un onglet.
  new Image().src = adresseReponse;
  $('relier-onglet').href = adresseReponse;
  const secours = setTimeout(() => {
    $('relier-onglet').hidden = false;
    $('relier-texte').textContent = 'Encore une étape : touche « Terminer », puis reviens sur cette page.';
  }, 4000);
  const canaux = await Promise.race([ouverts, new Promise((suite) => setTimeout(suite, DELAI_LIAISON))]);
  clearTimeout(secours);
  $('relier-onglet').hidden = true;
  if (abandon) return;
  annuler = () => {};
  if (!canaux) {
    pc.close();
    $('relier-texte').textContent = 'La liaison a échoué. Vérifie que les deux téléphones sont sur le même Wi-Fi, puis scanne un nouveau code.';
    return;
  }

  const ancien = poste;
  ancien.arreter();
  const distant = new PosteDistant({
    envoyerOrdre: (t) => { if (canaux.ordres.readyState === 'open') canaux.ordres.send(t); },
    envoyerPouls: (t) => { if (canaux.pouls.readyState === 'open') canaux.pouls.send(t); },
  });
  canaux.ordres.onmessage = (e) => distant.recevoir(e.data);
  ancien.fermer?.();
  poste = distant;
  $('camera').hidden = true;
  $('flux').hidden = false;
  $('relier').close();
  voix.dire('Je suis relié');
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') refuser('Liaison coupée. Scanne de nouveau le code du relais', false);
  };
}
$('relier-fermer').addEventListener('click', () => $('relier').close());
$('relier').addEventListener('close', () => annuler());
addEventListener('pagehide', () => { if (poste.distant) poste.masquer(true); });
addEventListener('hashchange', proposerLiaison);
proposerLiaison();
