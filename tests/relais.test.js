// Liaison iPhone ↔ relais : arrêts, vieux ordres, contact perdu, appairage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Poste } from '../public/src/poste.js';
import { Session } from '../public/src/session.js';
import { PosteDistant } from '../public/src/distant.js';
import { DroneVirtuel } from '../public/src/simulateur.js';
import { analyser } from '../public/src/commandes.js';
import { compresser, decompresser, lireInvitation, nouveauJeton, preparerSdp } from '../public/src/liaison.js';
import { adresseLocale, creerServeurs } from '../serveur.js';

const personne = { nom: 'Polo rouge', haut: 'rouge', bas: 'noir', x: 0, y: 20, vx: 0, vy: 0 };
const fausseVue = () => ({
  sujets: [personne], tick() {}, rendre() {}, cadrer: () => ({ x: 0.4, y: 0.4, largeur: 0.1, hauteur: 0.1 }),
  toucher: (u) => (u > 0.4 && u < 0.6 ? personne : null), chercher: ({ haut }) => (haut === 'rouge' ? [personne] : []),
});

// Les deux côtés, avec une horloge et un réseau simulés.
function banc(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const b = { t: 1000, reseau: true, retenus: null, retard: 0, enRoute: [], gel: false };
  const acheminer = (m) => { if (b.retard || b.gel) b.enRoute.push([b.t + b.retard, m]); else b.session.recevoir(m); };
  const maintenant = () => b.t;
  const horlogeIphone = () => b.t + 987654; // les deux horloges ne sont pas à la même heure, et ce n'est pas grave
  b.lien = new DroneVirtuel();
  b.poste = new Poste({ lien: b.lien, vue: fausseVue() });
  b.session = new Session({ poste: b.poste, maintenant, envoyer: (m) => { if (b.reseau) b.iphone.recevoir(m); } });
  b.iphone = new PosteDistant({
    maintenant: horlogeIphone,
    envoyerPouls: (m) => { if (b.reseau) acheminer(m); },
    envoyerOrdre: (m) => { if (b.retenus) b.retenus.push(m); else if (b.reseau) acheminer(m); },
  });
  b.avancer = (s) => {
    for (let i = 0; i < Math.round(s / 0.05); i++) {
      b.t += 50;
      t.mock.timers.tick(50);
      if (!b.gel) {
        while (b.enRoute.length && b.enRoute[0][0] <= b.t) b.session.recevoir(b.enRoute.shift()[1]);
        b.session.tick(0.05);
      }
      b.iphone.tick();
    }
  };
  b.dire = (phrase) => b.iphone.executer(analyser(phrase).ordres);
  b.vitesse = () => { const d = b.lien.lire(); return Math.hypot(d.vx, d.vy, d.vz); };
  b.avancer(0.5);
  return b;
}

async function enVol(t, suite = 'avance de 60 mètres') {
  const b = banc(t);
  assert.equal((await b.dire('monte à 12 mètres')).accepte, true);
  b.avancer(20);
  if (suite) {
    assert.equal((await b.dire(suite)).accepte, true);
    b.avancer(4);
    assert.ok(b.vitesse() > 2);
  }
  return b;
}

test('L-01 un ordre traverse la liaison et l’état revient à l’iPhone', async (t) => {
  const b = await enVol(t, null);
  const i = b.iphone.instantane();
  assert.equal(i.perdu, false);
  assert.ok(Math.abs(i.mesures.z - 12) < 0.3);
  assert.equal(i.etat.mode, 'attente');
});

test('L-02 (sécurité) STOP passe par les pouls même si le canal des ordres est bloqué', async (t) => {
  const b = await enVol(t);
  b.retenus = [];
  b.iphone.arreter();
  b.avancer(3.5);
  assert.ok(b.vitesse() < 0.1);
});

test('L-03 (sécurité) un ordre donné avant STOP mais reçu après ne part pas', async (t) => {
  const b = await enVol(t, null);
  b.retenus = [];
  const reponse = b.dire('avance de 60 mètres');
  b.iphone.arreter();
  b.avancer(0.3);
  for (const m of b.retenus) b.session.recevoir(m);
  assert.equal((await reponse).accepte, false);
  b.avancer(3);
  assert.ok(b.vitesse() < 0.1);
});

test('L-04 (sécurité) un ordre resté coincé 2 s dans le réseau ne part pas', async (t) => {
  const b = await enVol(t, null);
  b.retenus = [];
  const reponse = b.dire('avance de 60 mètres');
  b.avancer(2);
  for (const m of b.retenus) b.session.recevoir(m);
  assert.equal((await reponse).accepte, false);
  b.avancer(2);
  assert.ok(b.vitesse() < 0.1);
});

test('L-05 (sécurité) liaison coupée en plein mouvement : arrêt, et rien ne repart tout seul', async (t) => {
  const b = await enVol(t);
  const avant = b.lien.lire();
  b.reseau = false;
  b.avancer(6);
  assert.ok(b.vitesse() < 0.1);
  assert.ok(Math.hypot(b.lien.lire().x - avant.x, b.lien.lire().y - avant.y) < 13, 's’arrête en moins de 13 m');
  assert.equal(b.iphone.instantane().perdu, true);
  assert.match(b.iphone.prendreAlerte(), /Liaison perdue/);
  assert.equal((await b.dire('avance')).accepte, false, 'ordre refusé sans liaison');
  b.reseau = true;
  b.avancer(4);
  assert.ok(b.vitesse() < 0.1);
  assert.equal(b.iphone.instantane().perdu, false);
  assert.equal((await b.dire('continue')).accepte, true);
  b.avancer(4);
  assert.ok(b.vitesse() > 1);
});

test('L-06 (sécurité) messages invalides ou rejoués : ignorés', async (t) => {
  const b = await enVol(t, null);
  for (const m of ['', '{', 'null', '[]', '{"n":"ordres"}', '{"n":"pouls","h":"x","arrets":0}', '{"n":"pouls","h":1e12,"arrets":0}', `{"n":"pouls","h":1,"arrets":0,"z":"${'a'.repeat(9000)}"}`, undefined, 12]) b.session.recevoir(m);
  const faux = JSON.stringify({ n: 'ordres', id: 1, h: b.t, arrets: 0, ordres: [{ type: 'avancer', metres: 50, vitesse: 'normale' }] });
  b.session.recevoir(faux); // numéro déjà utilisé
  b.session.recevoir(JSON.stringify({ n: 'ordres', id: 500, h: b.t, arrets: 0, ordres: [{ type: 'avancer', metres: 1e9, vitesse: 'normale' }, null] }));
  b.session.recevoir(JSON.stringify({ n: 'ordres', id: 501, h: b.t, arrets: 0, ordres: 'avance' }));
  b.avancer(3);
  assert.ok(b.vitesse() < 0.1);
});

test('L-07 cocher une personne à distance, puis tourner autour', async (t) => {
  const b = await enVol(t, null);
  assert.deepEqual(await b.iphone.toucher(0.5, 0.5), { accepte: true, message: 'Objectif : Polo rouge' });
  b.avancer(0.2);
  assert.equal(b.iphone.instantane().objectif, 'Polo rouge');
  assert.equal((await b.dire('tourne autour de l’objectif')).accepte, true);
  b.avancer(2);
  assert.equal((await b.iphone.toucher(0.1, 0.1)).accepte, false);
});

test('L-08 (sécurité) télécommande reprise en main : arrêt et refus, jusqu’à la rendre', async (t) => {
  const b = await enVol(t);
  let main = false;
  b.lien.autorite = () => main;
  b.avancer(4);
  assert.ok(b.vitesse() < 0.1);
  assert.match((await b.dire('avance')).message, /télécommande/);
  main = true;
  b.avancer(2);
  assert.ok(b.vitesse() < 0.1, 'rien ne repart tout seul');
  assert.equal((await b.dire('avance')).accepte, true);
});

test('L-09 relais muet : l’iPhone n’attend pas indéfiniment', async (t) => {
  const b = await enVol(t, null);
  b.retenus = [];
  const reponse = b.dire('avance');
  b.avancer(3);
  assert.equal((await reponse).accepte, false);
});

test('L-10 (sécurité) relais gelé 5 s : arrêt au réveil, et les ordres accumulés ne partent pas', async (t) => {
  const b = await enVol(t);
  b.gel = true;
  b.avancer(0.5);
  const reponse = b.dire('monte à 40 mètres');
  b.avancer(4.5);
  b.gel = false;
  b.avancer(4);
  assert.notEqual((await reponse).accepte, true);
  assert.ok(b.vitesse() < 0.1);
  assert.ok(b.lien.lire().z < 13);
});

test('L-11 (sécurité) tout arrive avec 3 s de retard : contact perdu, ordre refusé', async (t) => {
  const b = await enVol(t);
  b.retard = 3000;
  const reponse = b.dire('monte à 40 mètres');
  b.avancer(8);
  assert.equal(b.session.contact, false);
  assert.ok(b.vitesse() < 0.1);
  assert.notEqual((await reponse).accepte, true);
  assert.ok(b.lien.lire().z < 13);
});

test('L-12 (sécurité) iPhone masqué : le drone s’arrête, même si des pouls rares passent encore', async (t) => {
  const b = await enVol(t);
  b.iphone.masquer(true);
  b.avancer(5);
  assert.ok(b.vitesse() < 0.1);
  b.iphone.masquer(false);
  b.avancer(2);
  assert.equal(b.session.contact, true);
  assert.ok(b.vitesse() < 0.1, 'rien ne repart tout seul');
});

test('L-13 (sécurité) pouls ralentis à un par seconde : contact perdu', async (t) => {
  const b = await enVol(t);
  const envoyer = b.iphone.envoyerPouls;
  let dernier = -Infinity;
  b.iphone.envoyerPouls = (m) => { if (b.t - dernier >= 1000) { dernier = b.t; envoyer(m); } };
  b.avancer(6);
  assert.ok(b.vitesse() < 0.1);
});

test('L-14 (sécurité) STOP du relais : un ordre déjà en route est périmé', async (t) => {
  const b = await enVol(t, null);
  b.retard = 400;
  const reponse = b.dire('avance de 60 mètres');
  b.avancer(0.2);
  b.session.arreter();
  b.avancer(3);
  assert.equal((await reponse).accepte, false);
  assert.ok(b.vitesse() < 0.1);
});

test('L-15 (sécurité) télécommande en main : aucune vitesse envoyée, même batterie critique', async (t) => {
  const b = await enVol(t, null);
  const lire = b.lien.lire.bind(b.lien);
  b.lien.lire = () => ({ ...lire(), batterie: 14 });
  b.lien.autorite = () => null; // état inconnu : la télécommande a la main
  let envois = 0;
  const envoyer = b.lien.envoyer.bind(b.lien);
  b.avancer(0.2);
  b.lien.envoyer = (v) => { if (Object.values(v).some((x) => x)) envois++; envoyer(v); };
  b.avancer(5);
  assert.equal(envois, 0);
  assert.equal((await b.dire('atterris')).accepte, false);
});

test('L-16 (sécurité) image en panne : l’atterrissage marche quand même', async (t) => {
  const b = await enVol(t, null);
  t.mock.method(console, 'error', () => {});
  b.poste.vue.tick = () => { throw new Error('3D'); };
  assert.equal((await b.dire('atterris')).accepte, true);
  b.avancer(30);
  assert.equal(b.lien.lire().moteurs, false);
});

test('L-17 (sécurité) STOP non confirmé : l’utilisateur est prévenu ; confirmé : silence', async (t) => {
  const b = await enVol(t, null);
  b.iphone.arreter();
  b.avancer(1);
  assert.equal(b.iphone.prendreAlerte(), null);
  b.reseau = false;
  b.iphone.arreter();
  b.avancer(0.8);
  assert.match(b.iphone.prendreAlerte(), /télécommande/);
});

// ---------- Appairage ----------
const code = async (o) => `#relais=${await compresser(JSON.stringify(o))}`;

test('A-01 invitation lue, et refusée si l’adresse n’est pas celle d’un Wi-Fi privé', async () => {
  const sdp = 'v=0\r\na=candidate:1 1 udp 2113937151 192.168.0.109 50000 typ host\r\n';
  const bon = { s: sdp, u: 'http://192.168.0.109:8131', j: nouveauJeton() };
  assert.deepEqual(await lireInvitation(await code(bon)), { sdp, url: bon.u, jeton: bon.j });
  for (const u of ['http://8.8.8.8:8131', 'https://mechant.example', 'http://192.168.0.1:8131/x?', 'http://172.32.0.1:80', 'javascript:alert(1)', 5]) {
    assert.equal(await lireInvitation(await code({ ...bon, u })), null, String(u));
  }
  assert.equal(await lireInvitation('#relais=AAAAAAAAAAAAAAAAAAAAAAAAAAAA'), null);
  assert.equal(await lireInvitation('#autre'), null);
  const ailleurs = `${sdp}a=candidate:2 1 udp 1 203.0.113.9 50000 typ host\r\n`;
  assert.equal(await lireInvitation(await code({ ...bon, s: ailleurs })), null, 'adresse cachée différente de celle affichée');
  assert.equal(await lireInvitation(await code({ ...bon, s: 'v=0' })), null);
});

test('A-02 SDP : adresse « .local » remplacée, TCP retiré', async () => {
  const sdp = ['v=0', 'a=candidate:1 1 udp 2113937151 8c4b1a-22.local 50000 typ host', 'a=candidate:2 1 tcp 1518280447 8c4b1a-22.local 9 typ host tcptype active', 'a=mid:0', ''].join('\r\n');
  assert.equal(preparerSdp(sdp, '192.168.0.9'), ['v=0', 'a=candidate:1 1 udp 2113937151 192.168.0.9 50000 typ host', 'a=mid:0', ''].join('\r\n'));
  assert.equal(await decompresser(await compresser(sdp)), sdp);
});

test('A-03 adresse locale : le Wi-Fi d’abord, jamais une adresse publique', () => {
  const a = (address, internal = false) => [{ address, internal, family: 'IPv4' }];
  assert.equal(adresseLocale({ 'vEthernet (WSL)': a('172.20.0.1'), Ethernet: a('10.0.0.4'), 'Wi-Fi 2': a('192.168.0.109') }), '192.168.0.109');
  assert.equal(adresseLocale({ lo: a('127.0.0.1', true), x: a('8.8.8.8') }), null);
});

test('A-04 (sécurité) le réseau ne peut que répondre, une fois, avec le bon jeton', async (t) => {
  const { local, reseau } = creerServeurs({ attente: 300 });
  const ecouter = (s) => new Promise((pret) => s.listen(0, '127.0.0.1', () => pret(`http://127.0.0.1:${s.address().port}`)));
  const [L, R] = [await ecouter(local), await ecouter(reseau)];
  t.after(() => { local.closeAllConnections(); local.close(); reseau.closeAllConnections(); reseau.close(); });
  const jeton = nouveauJeton();
  const reponse = 'r'.repeat(40);
  assert.equal((await fetch(`${R}/reponse?j=${jeton}&r=${reponse}`)).status, 404, 'aucun code affiché');
  assert.equal((await fetch(`${L}/local/jeton`, { method: 'POST', body: jeton })).status, 204);
  assert.equal((await fetch(`${L}/local/reponse?j=${jeton}`)).status, 204, 'pas encore de réponse');
  for (const chemin of ['/', '/index.html', '/local/adresse', '/local/reponse', `/reponse?j=${nouveauJeton()}&r=${reponse}`, `/reponse?j=${jeton}&r=<script>`]) {
    assert.equal((await fetch(R + chemin)).status, 404, chemin);
  }
  assert.equal((await fetch(`${R}/reponse?j=${jeton}&r=${reponse}`)).status, 200);
  await fetch(`${R}/reponse?j=${jeton}&r=${'z'.repeat(40)}`);
  assert.equal(await (await fetch(`${L}/local/reponse?j=${jeton}`)).text(), reponse, 'la première réponse gagne');
  assert.equal((await fetch(`${R}/reponse?j=${jeton}&r=${'z'.repeat(40)}`)).status, 409, 'un code déjà servi se signale');
  assert.equal((await fetch(`${L}/../serveur.js`)).status, 404);
  for (const headers of [{ Origin: 'https://mechant.example' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await fetch(`${L}/local/jeton`, { method: 'POST', body: nouveauJeton(), headers })).status, 403, 'autre site');
  }
});
