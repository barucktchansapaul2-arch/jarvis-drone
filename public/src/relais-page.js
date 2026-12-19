// Page du relais : pilote le drone, montre le QR et envoie l'image à l'iPhone.
import { DroneVirtuel } from './simulateur.js';
import { Poste } from './poste.js';
import { Session } from './session.js';
import { inviter } from './liaison.js';
import { Vue } from './scene.js';
import { LienDji, VueDji } from './natif.js';
import qrcode from '../vendor/qrcode.js';

const $ = (id) => document.getElementById(id);
const JARVIS = 'https://barucktchansapaul2-arch.github.io/jarvis-drone/';
const PAS = 50; // ms
const DELAI_LIAISON = 30000; // ms entre la réponse de l'iPhone et l'ouverture de la liaison
// Essais sur ce PC seulement : le code ne peut jamais envoyer l'iPhone vers un autre site.
const local = new URLSearchParams(location.search).has('essai') && location.hostname === 'localhost';
const pause = (ms) => new Promise((suite) => setTimeout(suite, ms));

// Dans l'application Android, DroneNatif donne accès au réseau et, avec ?reel, au vrai drone.
const natif = globalThis.DroneNatif;
const reel = Boolean(natif) && new URLSearchParams(location.search).has('reel');
if (reel) Object.assign($('image'), { width: 1280, height: 720 });
const vue = reel ? new VueDji($('image'), globalThis.FluxNatif, () => natif.imageCle()) : new Vue($('image'), { taille: [960, 540] });
const poste = new Poste({ lien: reel ? new LienDji(natif) : new DroneVirtuel(), vue });

const reseau = natif ? {
  adresse: async () => JSON.parse(natif.adresse()),
  attendre: async (jeton) => natif.jeton(jeton),
  // Texte de la réponse, '' si elle n'est pas encore là, null si le code est périmé
  reponse: async (jeton) => natif.reponse(jeton),
} : {
  adresse: async () => (await fetch('/local/adresse')).json(),
  attendre: (jeton) => fetch('/local/jeton', { method: 'POST', body: jeton }),
  reponse: async (jeton) => {
    const r = await fetch(`/local/reponse?j=${jeton}`);
    return r.status === 200 ? r.text() : r.status === 204 ? '' : null;
  },
};
const flux = $('image').captureStream(20);
const MODES = { sol: 'Au sol', decollage: 'Décolle', attente: 'Sur place', mouvement: 'Bouge', retour: 'Revient', atterrissage: 'Atterrit' };

let session = null; // iPhone relié
let invitation = null; // code affiché
let numero = 0; // un nouveau code annule la préparation du précédent

async function preparer() {
  const moi = ++numero;
  const { ip, port } = await reseau.adresse();
  if (!ip) {
    $('titre').textContent = 'Pas de Wi-Fi';
    $('message').textContent = 'Connecte ce téléphone au même Wi-Fi que l’iPhone, puis touche « Nouveau code ».';
    return;
  }
  invitation?.pc.close();
  const essai = await inviter({ flux, ip, port, adresseJarvis: local ? `${location.origin}/` : JARVIS });
  if (moi !== numero) return essai.pc.close();
  invitation = essai;
  const qr = qrcode(0, 'L');
  qr.addData(essai.lien);
  qr.make();
  $('qr').src = qr.createDataURL(4, 16);
  $('qr').hidden = false;
  if (!session) {
    $('titre').textContent = 'Scanne ce code';
    $('message').textContent = 'Avec l’appareil photo de l’iPhone, sur le même Wi-Fi.';
  }
  globalThis.lienInvitation = essai.lien; // pour les essais

  essai.ordres.onopen = () => relie(essai);
  essai.pc.onconnectionstatechange = () => { if (invitation === essai && essai.pc.connectionState === 'failed') recommencer(); };
  await reseau.attendre(essai.jeton);
  while (invitation === essai && !essai.reponse) {
    const r = await reseau.reponse(essai.jeton);
    if (r) {
      essai.reponse = r;
      await essai.accepter(essai.reponse);
      setTimeout(() => { if (invitation === essai) recommencer(); }, DELAI_LIAISON);
    } else if (r === null || r === undefined) {
      $('qr').hidden = true;
      $('titre').textContent = 'Code périmé';
      $('message').textContent = 'Un autre relais est peut-être ouvert. Touche « Nouveau code ».';
      return;
    } else await pause(200);
  }
}

function relie(essai) {
  const moi = new Session({ poste, envoyer: (t) => { if (essai.ordres.readyState === 'open' && essai.ordres.bufferedAmount < 65536) essai.ordres.send(t); } });
  poste.arreter(); // un nouvel iPhone part toujours d'un drone immobile
  session?.pc.close();
  session = { moi, pc: essai.pc };
  invitation = null;
  essai.ordres.onmessage = (e) => { if (session?.moi === moi) moi.recevoir(e.data); };
  essai.pouls.onmessage = essai.ordres.onmessage;
  $('qr').hidden = true;
  essai.pc.onconnectionstatechange = () => {
    if (essai.pc.connectionState === 'failed' && session?.moi === moi) {
      session = null;
      essai.pc.close();
      recommencer();
    }
  };
}

function recommencer() {
  preparer().catch((erreur) => {
    console.error(erreur);
    $('titre').textContent = 'Le relais a un problème';
    $('message').textContent = 'Touche « Nouveau code » pour réessayer.';
  });
}

function ecrire(id, texte) { if ($(id).textContent !== texte) $(id).textContent = texte; }

let avant = performance.now();
let tour = 0;
function avancer() {
  const t = performance.now();
  const dt = Math.min((t - avant) / 1000, 0.6);
  avant = t;
  const pas = Math.max(1, Math.ceil(dt / (PAS / 1000)));
  for (let i = 0; i < pas; i++) {
    try {
      if (session) session.moi.tick(dt / pas);
      else poste.tick(dt / pas, !poste.lien.lire().moteurs); // sans iPhone, seul un drone au sol est « en contact »
    } catch (erreur) { console.error(erreur); }
  }
  try { poste.rendre(); } catch (erreur) { console.error(erreur); }
  if (tour++ % 5) return;
  const { etat, mesures } = poste.instantane();
  ecrire('hauteur', Number.isFinite(mesures.z) ? `${Math.round(mesures.z)} m` : '–');
  ecrire('batterie', Number.isFinite(mesures.batterie) ? `${Math.ceil(mesures.batterie)} %` : '–');
  ecrire('mode', MODES[etat.mode]);
  if (session) {
    ecrire('titre', session.moi.contact ? 'iPhone relié' : 'iPhone perdu');
    ecrire('message', session.moi.contact ? etat.message || 'Prêt' : 'Le drone reste sur place en attendant l’iPhone.');
  }
}
// Horloge dans un « worker » : elle ne ralentit pas quand la page est cachée.
if (reel) $('stop').hidden = true; // le STOP natif, sous la page, le remplace
const horloge = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${PAS})`], { type: 'text/javascript' })));
horloge.onmessage = avancer;

const arreter = () => (session ? session.moi.arreter() : poste.arreter());
// STOP natif : le drone attend cette confirmation avant d'accepter de nouvelles vitesses.
globalThis.arretNatif = (numero, laisserAtterrir) => {
  if (!laisserAtterrir || poste.pilote.etat().mode !== 'atterrissage') arreter();
  natif.arretPris(numero);
};
$('stop').addEventListener('pointerdown', arreter);
$('stop').addEventListener('click', arreter);
$('nouveau').addEventListener('click', recommencer);
recommencer();
