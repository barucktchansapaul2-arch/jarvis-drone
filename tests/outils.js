// Aides communes aux tests. Le temps est toujours simulé : aucune attente réelle.
import assert from 'node:assert/strict';
import { DroneVirtuel } from '../public/src/simulateur.js';
import { Pilote } from '../public/src/pilote.js';

export const DT = 0.05;
export const CLES_VITESSE = ['vx', 'vy', 'vz', 'vcap', 'vnacelle', 'vzoom'];

export const norme = (...v) => Math.hypot(...v);
export const ecartAngle = (a, b) => ((((a - b + 540) % 360) + 360) % 360) - 180;
export const capVers = (de, vers) =>
  ((Math.atan2(vers.x - de.x, vers.y - de.y) * 180) / Math.PI + 360) % 360;
export const distanceSol = (a, b = { x: 0, y: 0 }) => Math.hypot(a.x - b.x, a.y - b.y);

export function proche(reel, attendu, tolerance, quoi = 'valeur') {
  assert.ok(
    Number.isFinite(reel) && Math.abs(reel - attendu) <= tolerance,
    `${quoi} : ${reel} au lieu de ${attendu} ± ${tolerance}`,
  );
}

export const estArret = (v) => Boolean(v) && CLES_VITESSE.every((c) => (v[c] ?? 0) === 0);

// Ordres tels que les produit analyser()
const deplacement = (type) => (metres, vitesse = 'normale') => ({ type, metres, vitesse });
export const o = {
  stop: { type: 'stop' },
  decoller: { type: 'decoller' },
  atterrir: { type: 'atterrir' },
  continuer: { type: 'continuer' },
  retour: { type: 'retour', vitesse: 'normale' },
  suivre: { type: 'suivre', haut: null, bas: null, vitesse: 'normale' },
  altitude: deplacement('altitude'),
  monter: deplacement('monter'),
  descendre: deplacement('descendre'),
  avancer: deplacement('avancer'),
  reculer: deplacement('reculer'),
  gauche: deplacement('gauche'),
  droite: deplacement('droite'),
  tourner: (degres, sens = 'droite') => ({ type: 'tourner', degres, sens, vitesse: 'normale' }),
  orbite: (tours = 1, sens = 'droite') => ({ type: 'orbite', tours, sens, vitesse: 'normale' }),
  travelling: (sens, metres, vitesse = 'normale') => ({ type: 'travelling', sens, metres, vitesse }),
  incliner: (degres, vitesse = 'normale') => ({ type: 'camera', degres, vitesse }),
  viser: (angle, vitesse = 'normale') => ({ type: 'camera', angle, vitesse }),
};

// Lien qui transmet tout à un DroneVirtuel, note les appels, et peut mentir
// sur certains champs de lire() (batterie, NaN...) grâce à `truquage`.
export class LienEspion {
  drone = new DroneVirtuel();
  truquage = {};
  envois = [];
  coupures = []; // hauteur à chaque coupure réussie

  lire() {
    return { ...this.drone.lire(), ...this.truquage };
  }

  envoyer(vitesses) {
    const v = { ...vitesses };
    this.envois.push(v);
    for (const c of CLES_VITESSE) {
      assert.ok(Number.isFinite(v[c] ?? 0), `le pilote a envoyé ${c} = ${v[c]}`);
    }
    return this.drone.envoyer(vitesses);
  }

  demarrer() {
    return this.drone.demarrer();
  }

  couper() {
    const { z } = this.drone.lire();
    const resultat = this.drone.couper();
    if (resultat !== false) this.coupures.push(z);
    return resultat;
  }
}

// Pilote + drone, avancés ensemble à pas fixe : pilote.tick puis drone.tick.
export class Banc {
  constructor({ limites } = {}) {
    this.lien = new LienEspion();
    this.pilote = new Pilote(limites ? { lien: this.lien, limites } : { lien: this.lien });
    this.cible = null; // { x, y, vx, vy } ; se déplace toute seule
    this.truquageCible = null;
    this.contact = true;
  }

  // État réel du drone, sans truquage
  get drone() {
    return this.lien.drone.lire();
  }

  get etat() {
    return this.pilote.etat();
  }

  get dernierEnvoi() {
    return this.lien.envois.at(-1);
  }

  get vitesse() {
    const { vx, vy, vz } = this.drone;
    return norme(vx, vy, vz);
  }

  cocher(cible) {
    this.cible = { vx: 0, vy: 0, ...cible };
    this.pilote.definirCible(true);
    this.pas();
  }

  pas(dt = DT) {
    if (this.cible) {
      this.cible.x += this.cible.vx * dt;
      this.cible.y += this.cible.vy * dt;
    }
    const cible = this.cible && { ...this.cible, ...this.truquageCible };
    this.pilote.tick(dt, { cible, contact: this.contact });
    this.lien.drone.tick(dt);
  }

  pendant(secondes, chaque = () => {}, dt = DT) {
    const n = Math.round(secondes / dt);
    for (let i = 0; i < n; i++) {
      this.pas(dt);
      chaque();
    }
  }

  // Avance jusqu'à la condition ; échoue au-delà de `max` secondes simulées.
  jusqua(condition, max, quoi, chaque = () => {}) {
    let t = 0;
    while (t < max) {
      this.pas();
      t += DT;
      chaque();
      if (condition()) return t;
    }
    const { x, y, z } = this.drone;
    return assert.fail(
      `${quoi} : pas atteint en ${max} s (mode ${this.etat.mode}, x ${x}, y ${y}, z ${z})`,
    );
  }

  // Attend la fin normale de toute la suite, puis 1 s de stabilisation.
  finir(max = 60, chaque) {
    const finie = () => {
      const { mode, ordre, file } = this.etat;
      return ['attente', 'sol'].includes(mode) && ordre === null && file.length === 0;
    };
    const t = this.jusqua(finie, max, 'fin de la suite', chaque);
    this.pendant(1, chaque);
    return t;
  }

  accepter(...ordres) {
    const r = this.pilote.executer(ordres);
    assert.equal(r.accepte, true, `refus inattendu de ${JSON.stringify(ordres)} : ${r.message}`);
    return r;
  }

  refuser(...ordres) {
    return this.refuserBrut(ordres);
  }

  refuserBrut(ordres) {
    const avant = this.lien.envois.length;
    const r = this.pilote.executer(ordres);
    assert.equal(r.accepte, false, `aurait dû être refusé : ${JSON.stringify(ordres)}`);
    assert.equal(typeof r.message, 'string');
    assert.ok(r.message.trim().length > 0, 'un refus doit donner un message');
    assert.ok(
      this.lien.envois.slice(avant).every(estArret),
      'un ordre refusé ne doit envoyer aucun mouvement',
    );
    return r;
  }

  // Stop : vitesse nulle demandée pendant l'appel lui-même
  stopper(...ordres) {
    const avant = this.lien.envois.length;
    const r = this.accepter(...(ordres.length ? ordres : [o.stop]));
    assert.ok(this.lien.envois.length > avant, 'stop doit appeler envoyer tout de suite');
    this.verifierArret();
    return r;
  }

  verifierArret(quoi = 'arrêt demandé') {
    assert.ok(estArret(this.dernierEnvoi), `${quoi} : ${JSON.stringify(this.dernierEnvoi)}`);
  }

  // Laisse 3 s de freinage, puis vérifie que la position ne bouge plus.
  verifierImmobile(secondes) {
    this.pendant(3);
    const a = this.drone;
    this.pendant(secondes, () => {
      const b = this.drone;
      assert.ok(norme(b.x - a.x, b.y - a.y, b.z - a.z) <= 0.05, 'le drone est reparti seul');
    });
  }

  verifierPosition(x, y, z, tolerance = 0.3) {
    const d = this.drone;
    proche(d.x, x, tolerance, 'x');
    proche(d.y, y, tolerance, 'y');
    proche(d.z, z, tolerance, 'z');
  }
}

// Drone stable en vol, cap 0, amené là uniquement par des ordres publics.
export function enVol({ x = 0, y = 0, z = 10, limites, cible } = {}) {
  const b = new Banc({ limites });
  const suite = [o.decoller];
  if (z !== 2) suite.push(o.altitude(z));
  if (y) suite.push(o.avancer(y));
  if (x) suite.push(o.droite(x));
  b.accepter(...suite);
  b.finir(180);
  b.pendant(2);
  b.verifierPosition(x, y, z);
  assert.equal(b.etat.mode, 'attente');
  if (cible) b.cocher(cible);
  return b;
}
