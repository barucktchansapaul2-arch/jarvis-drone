// Le vrai drone à travers l'application Android, imité par un faux DroneNatif :
// décollage automatique à 1,2 m, atterrissage automatique, main donnée ou reprise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LienDji, codecDe } from '../public/src/natif.js';
import { DroneVirtuel } from '../public/src/simulateur.js';
import { Poste } from '../public/src/poste.js';
import { analyser } from '../public/src/commandes.js';

class FauxMini3 {
  drone = new DroneVirtuel();
  main = true;
  refuse = null; // raison d'un décollage refusé
  probleme = null;
  auto = null; // 'monte' | 'descend'
  v = {};
  appels = [];

  lire() {
    if (this.muet) return '{}';
    const d = this.drone.lire();
    return JSON.stringify({ ...d, main: this.main, atterrissage: this.auto === 'descend', ...(this.probleme && { probleme: this.probleme }), ...(this.echec && { echec: this.echec }) });
  }
  decoller() {
    this.appels.push('decoller');
    if (this.refuse) { this.echec = this.refuse; return; }
    this.echec = null;
    if (this.sourd) return;
    this.drone.demarrer();
    this.auto = 'monte';
  }
  atterrir() { if (this.auto !== 'descend') { this.appels.push('atterrir'); this.auto = 'descend'; } }
  interrompre() { this.appels.push('interrompre'); this.auto = null; }
  envois = 0;
  envoyer(vx, vy, vz, vcap, vnacelle) { this.envois++; this.v = { vx, vy, vz, vcap, vnacelle }; }
  tick(dt) {
    const { z, moteurs } = this.drone.lire();
    if (this.auto === 'monte') {
      this.drone.envoyer({ vz: 0.8 });
      if (z >= 1.2) this.auto = null;
    } else if (this.auto === 'descend') {
      this.drone.envoyer({ vz: -0.5 });
      if (z < 0.05) { this.drone.couper(); this.auto = null; }
    } else this.drone.envoyer(this.main && moteurs ? this.v : {});
    this.drone.tick(dt);
  }
}

function banc() {
  const b = { t: 0, mini: new FauxMini3() };
  const vue = { sujets: [], tick() {}, rendre() {}, cadrer: () => null, toucher: () => null, chercher: () => [] };
  b.poste = new Poste({ lien: new LienDji(b.mini, () => b.t), vue });
  b.avancer = (s) => {
    for (let i = 0; i < s / 0.05; i++) { b.t += 50; b.poste.tick(0.05, true); b.mini.tick(0.05); }
  };
  b.dire = (phrase) => b.poste.executer(analyser(phrase).ordres);
  b.lire = () => b.mini.drone.lire();
  b.vitesse = () => { const d = b.lire(); return Math.hypot(d.vx, d.vy, d.vz); };
  b.avancer(0.2);
  return b;
}

test('D-01 décolle, monte, avance, revient et se pose avec l’atterrissage du drone', () => {
  const b = banc();
  assert.equal(b.dire('monte à 10 mètres puis avance de 15 mètres').accepte, true);
  b.avancer(40);
  assert.ok(Math.abs(b.lire().z - 10) < 0.35);
  assert.ok(Math.abs(b.lire().y - 15) < 0.5);
  assert.deepEqual(b.mini.appels.filter((a) => a === 'decoller').length, 1, 'un seul ordre de décollage');
  assert.equal(b.dire('retourne au décollage puis atterris').accepte, true);
  b.avancer(80);
  assert.equal(b.lire().moteurs, false);
  assert.equal(b.mini.appels.filter((a) => a === 'atterrir').length, 1);
  assert.equal(b.poste.instantane().etat.message, 'Je suis posé');
  assert.equal(b.poste.prendreAlerte(), null);
});

test('D-02 décollage refusé par le drone : expliqué, puis possible plus tard', () => {
  const b = banc();
  b.mini.refuse = 'Le drone refuse de décoller : hélices';
  assert.equal(b.dire('décolle').accepte, true);
  b.avancer(1);
  assert.match(b.poste.prendreAlerte(), /hélices/);
  assert.equal(b.poste.instantane().etat.mode, 'sol');
  b.mini.refuse = null;
  b.mini.echec = null;
  assert.equal(b.dire('décolle').accepte, true);
  b.avancer(6);
  assert.ok(b.lire().z > 1.5);
});

test('D-03 décollage sans effet : abandon après 10 s, sans insister', () => {
  const b = banc();
  b.mini.sourd = true;
  b.dire('décolle');
  b.avancer(12);
  assert.match(b.poste.prendreAlerte(), /pas décollé/);
  assert.equal(b.mini.appels.filter((a) => a === 'decoller').length, 1);
});

test('D-04 (sécurité) GPS faible : décollage refusé avec la raison', () => {
  const b = banc();
  b.mini.probleme = 'J’attends un bon signal GPS';
  b.avancer(0.1);
  const r = b.dire('décolle');
  assert.equal(r.accepte, false);
  assert.match(r.message, /GPS/);
  assert.deepEqual(b.mini.appels.filter((a) => a === 'decoller'), []);
});

test('D-05 (sécurité) manettes reprises : plus aucune vitesse, et rien ne repart en rendant la main', () => {
  const b = banc();
  b.dire('monte à 10 mètres puis avance de 60 mètres');
  b.avancer(18);
  assert.ok(b.vitesse() > 2);
  b.mini.main = false;
  b.avancer(1);
  assert.ok(Object.values(b.mini.v).every((v) => v === 0));
  assert.equal(b.dire('avance').accepte, false);
  b.avancer(3);
  b.mini.main = true;
  b.avancer(3);
  assert.ok(b.vitesse() < 0.1);
  assert.equal(b.dire('avance').accepte, true);
});

test('D-06 (sécurité) STOP pendant l’atterrissage automatique : le drone reste en l’air', () => {
  const b = banc();
  b.dire('monte à 5 mètres');
  b.avancer(12);
  b.dire('atterris');
  while (b.mini.auto !== 'descend') b.avancer(0.05);
  b.poste.arreter();
  b.avancer(4);
  assert.equal(b.lire().moteurs, true);
  assert.ok(b.vitesse() < 0.1);
});

test('D-07 (sécurité) mesures perdues en vol : sur place', () => {
  const b = banc();
  b.dire('monte à 10 mètres puis avance de 60 mètres');
  b.avancer(18);
  // Les moteurs tournent, mais la position n'est plus lisible.
  const lire = b.mini.lire.bind(b.mini);
  b.mini.lire = () => JSON.stringify({ ...JSON.parse(lire()), x: undefined, y: undefined });
  b.avancer(4);
  assert.ok(b.vitesse() < 0.1);
});

test('D-08 suivre et orbite : refusés clairement sur le vrai drone', () => {
  const b = banc();
  b.dire('monte à 10 mètres');
  b.avancer(15);
  for (const phrase of ['suis la personne au polo rouge', 'tourne autour de l’objectif', 'recule en zoomant']) {
    assert.match(b.dire(phrase).message, /reconnaître/, phrase);
  }
  assert.equal(b.poste.toucher(0.5, 0.5).accepte, false);
});

test('D-10 (sécurité) la page donne signe de vie à chaque instant, au sol, en vol ou sans la main', () => {
  const b = banc();
  const compter = (s) => { const avant = b.mini.envois; b.avancer(s); return b.mini.envois - avant; };
  assert.equal(compter(10), 200, 'au sol');
  b.dire('monte à 5 mètres');
  assert.ok(compter(10) >= 200, 'en vol');
  b.mini.main = false;
  assert.ok(compter(5) >= 100, 'télécommande en main');
});

test('D-09 caméra : profil lu dans l’image clé', () => {
  assert.equal(codecDe(Uint8Array.from([0, 0, 0, 1, 9, 16, 0, 0, 0, 1, 0x67, 0x4d, 0x40, 0x1f, 0]), false), 'avc1.4d401f');
  assert.equal(codecDe(new Uint8Array(40), false), 'avc1.640028');
  assert.match(codecDe(new Uint8Array(40), true), /^hev1/);
});

test('D-11 (sécurité) « atterris » marche même sans mesures ni GPS', () => {
  const b = banc();
  b.dire('monte à 10 mètres');
  b.avancer(15);
  b.mini.probleme = 'Le drone ne part pas dans le bon sens';
  const lire = b.mini.lire.bind(b.mini);
  b.mini.lire = () => JSON.stringify({ ...JSON.parse(lire()), x: undefined, z: undefined });
  b.avancer(0.2);
  assert.equal(b.dire('avance').accepte, false);
  assert.equal(b.dire('atterris').accepte, true);
  b.avancer(40);
  assert.equal(b.lire().moteurs, false);
});

test('D-12 (sécurité) altitude lue trop basse : l’atterrissage est quand même demandé au drone', () => {
  const b = banc();
  b.dire('monte à 2 mètres');
  b.avancer(8);
  const lire = b.mini.lire.bind(b.mini);
  b.mini.lire = () => { const j = JSON.parse(lire()); return JSON.stringify({ ...j, z: j.z - 2.3 }); };
  assert.equal(b.dire('atterris').accepte, true);
  b.avancer(15);
  assert.equal(b.lire().moteurs, false);
});

test('D-13 (sécurité) batterie critique en reprenant la main : aucun trajet ne part seul', () => {
  const b = banc();
  b.dire('monte à 10 mètres puis avance de 20 mètres');
  b.avancer(35);
  b.mini.main = false;
  b.avancer(1);
  const lire = b.mini.lire.bind(b.mini);
  b.mini.lire = () => JSON.stringify({ ...JSON.parse(lire()), batterie: 14 });
  b.avancer(1);
  b.mini.main = true;
  const avant = b.lire();
  b.avancer(8);
  assert.ok(Math.hypot(b.lire().x - avant.x, b.lire().y - avant.y, b.lire().z - avant.z) < 0.3);
  assert.match(b.poste.prendreAlerte(), /Batterie/);
  assert.equal(b.dire('atterris').accepte, true);
  b.avancer(40);
  assert.equal(b.lire().moteurs, false);
});

test('D-14 angle de caméra inconnu : seuls les ordres de caméra sont refusés', () => {
  const b = banc();
  const lire = b.mini.lire.bind(b.mini);
  b.mini.lire = () => JSON.stringify({ ...JSON.parse(lire()), nacelle: undefined });
  b.avancer(0.1);
  assert.equal(b.dire('monte à 5 mètres').accepte, true);
  b.avancer(12);
  assert.match(b.dire('baisse la caméra').message, /caméra/);
  assert.equal(b.dire('avance').accepte, true);
});

test('D-15 (sécurité) décollage abandonné : l’ordre encore en route est annulé', () => {
  const b = banc();
  b.mini.sourd = true;
  b.dire('décolle');
  b.avancer(11);
  assert.ok(b.mini.appels.lastIndexOf('interrompre') > b.mini.appels.lastIndexOf('decoller'));
});

test('D-16 (sécurité) main perdue pendant l’atterrissage : le drone finit de se poser', () => {
  const b = banc();
  b.dire('monte à 10 mètres');
  b.avancer(15);
  b.dire('atterris');
  b.avancer(2);
  const avant = b.mini.appels.filter((a) => a === 'interrompre').length;
  b.mini.main = false;
  b.avancer(40);
  assert.equal(b.mini.appels.filter((a) => a === 'interrompre').length, avant);
  assert.equal(b.lire().moteurs, false);
});
