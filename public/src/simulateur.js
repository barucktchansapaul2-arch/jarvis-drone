// Drone virtuel : première implémentation de l'interface `Lien`
// (lire, envoyer, demarrer, couper). Un vrai drone offrira les mêmes méthodes, sans tick().
const ACCELERATION = 1.5; // m/s², sur la norme du vecteur vitesse
const PAS_MAX = 0.25; // s
const AUTONOMIE = 30 * 60; // s
const HAUTEUR_COUPURE = 0.3; // m
const IMMOBILE = { vx: 0, vy: 0, vz: 0, vcap: 0, vnacelle: 0, vzoom: 0 };

const borner = (v, min, max) => Math.min(max, Math.max(min, v));

export class DroneVirtuel {
  #etat = {
    x: 0, y: 0, z: 0, cap: 0, nacelle: 0, zoom: 1,
    vx: 0, vy: 0, vz: 0, batterie: 100, moteurs: false,
  };
  #cible = { ...IMMOBILE };

  lire() {
    return { ...this.#etat };
  }

  // Vitesses cibles ; clé absente ou valeur non finie = 0
  envoyer(vitesses) {
    for (const cle of Object.keys(IMMOBILE)) {
      const v = vitesses?.[cle];
      this.#cible[cle] = Number.isFinite(v) ? v : 0;
    }
  }

  demarrer() {
    if (!this.#etat.moteurs) this.#cible = { ...IMMOBILE };
    this.#etat.moteurs = true;
    return true;
  }

  couper() {
    if (this.#etat.z > HAUTEUR_COUPURE) return false;
    Object.assign(this.#etat, { z: 0, vx: 0, vy: 0, vz: 0, moteurs: false });
    this.#cible = { ...IMMOBILE };
    return true;
  }

  tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || !this.#etat.moteurs) return;
    const n = Math.ceil(dt / PAS_MAX);
    for (let i = 0; i < n; i++) this.#pas(dt / n);
  }

  #pas(dt) {
    const e = this.#etat;
    const c = this.#cible;
    const avant = { vx: e.vx, vy: e.vy, vz: e.vz };

    const ecart = Math.hypot(c.vx - e.vx, c.vy - e.vy, c.vz - e.vz);
    const part = ecart > ACCELERATION * dt ? (ACCELERATION * dt) / ecart : 1;
    for (const cle of ['vx', 'vy', 'vz']) e[cle] += (c[cle] - e[cle]) * part;

    e.x += ((avant.vx + e.vx) / 2) * dt;
    e.y += ((avant.vy + e.vy) / 2) * dt;
    e.z += ((avant.vz + e.vz) / 2) * dt;
    if (e.z <= 0) {
      e.z = 0;
      e.vz = Math.max(0, e.vz);
    }

    e.cap = (((e.cap + c.vcap * dt) % 360) + 360) % 360;
    if (e.cap === 360) e.cap = 0; // arrondi d'un angle négatif minuscule
    e.nacelle = borner(e.nacelle + c.vnacelle * dt, -90, 0);
    e.zoom = borner(e.zoom + c.vzoom * dt, 1, 2);
    e.batterie = Math.max(0, e.batterie - (100 / AUTONOMIE) * dt);
  }
}
