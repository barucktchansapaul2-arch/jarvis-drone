// Poste de pilotage : le pilote, son drone et ce que voit la caméra.
// Utilisé par l'iPhone seul (drone virtuel) et par le relais (virtuel ou réel).
import { Pilote } from './pilote.js';

const AUTOUR = new Set(['orbite', 'travelling', 'suivre']);
const refuser = (message) => ({ accepte: false, message });

export class Poste {
  #cibleChoisie = null;
  #erreurVue = false;
  #alerte = null; // dite par le drone, pas par le pilote
  main = true; // faux : la télécommande a repris le contrôle

  constructor({ lien, vue, limites }) {
    this.lien = lien;
    this.vue = vue;
    this.pilote = new Pilote({ lien, limites });
  }

  #cible() {
    const s = this.#cibleChoisie;
    return s && { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
  }

  #cocher(sujet) {
    if (sujet === this.#cibleChoisie) return;
    this.#cibleChoisie = sujet;
    this.pilote.definirCible(Boolean(sujet));
    // Donne tout de suite la nouvelle position : l'ordre qui suit se calcule dessus.
    this.pilote.tick(0, { cible: this.#cible(), contact: true });
  }

  #choisirPersonne(ordre) {
    if (!ordre.haut && !ordre.bas) return this.#cibleChoisie ? null : 'Touche d’abord une personne sur l’image';
    const trouves = this.vue.chercher(ordre);
    if (trouves.length === 0) return 'Je ne vois personne habillé comme ça';
    if (trouves.length > 1) return 'Plusieurs personnes correspondent, précise le haut et le bas';
    this.#cocher(trouves[0]);
    return null;
  }

  executer(ordres) {
    if (!Array.isArray(ordres)) return refuser('Je n’ai pas compris cet ordre');
    if (ordres.some((o) => o?.type === 'stop')) return this.arreter();
    if (!this.main) return refuser('La télécommande a la main, rends-la sur le téléphone Android');
    // Se poser doit rester possible même si le drone est mal lu ou le pilote bloqué.
    if (this.lien.poser && ordres.length === 1 && ordres[0]?.type === 'atterrir') {
      const r = this.pilote.executer(ordres);
      return r.accepte || !this.lien.poser() ? r : { accepte: true, message: 'J’atterris' };
    }
    const souciDrone = this.lien.empechement?.();
    if (souciDrone) return refuser(souciDrone);
    if (this.lien.reel && ordres.some((o) => AUTOUR.has(o?.type))) return refuser('Sur le vrai drone, je ne sais pas encore reconnaître une personne');
    if (this.lien.cameraIllisible && ordres.some((o) => o?.type === 'camera')) return refuser('Je ne connais pas l’angle de la caméra');
    const avant = this.#cibleChoisie;
    for (const ordre of ordres) {
      const souci = ordre?.type === 'suivre' ? this.#choisirPersonne(ordre) : null;
      if (souci) { this.#cocher(avant); return refuser(souci); }
    }
    const reponse = this.pilote.executer(ordres);
    if (!reponse.accepte) this.#cocher(avant);
    return reponse;
  }

  arreter() {
    this.lien.interrompre?.();
    return this.pilote.executer([{ type: 'stop' }]);
  }

  // Coche ce qui se trouve à la position (u, v) de l'image, entre 0 et 1.
  toucher(u, v) {
    if (this.lien.reel) return refuser('Sur le vrai drone, je ne sais pas encore reconnaître une personne');
    const { mode, ordre } = this.pilote.etat();
    if (mode === 'mouvement' && AUTOUR.has(ordre?.type)) return refuser('Finis d’abord le mouvement pour changer d’objectif');
    this.#cocher(this.vue.toucher(u, v));
    return { accepte: true, message: this.#cibleChoisie ? `Objectif : ${this.#cibleChoisie.nom}` : '' };
  }

  tick(dt, contact = true) {
    // Une image en panne ne doit empêcher ni la surveillance, ni l'atterrissage.
    let cible = null;
    try {
      this.vue.tick(dt);
      cible = this.#cible();
      this.#erreurVue = false;
    } catch (erreur) {
      if (!this.#erreurVue) console.error(erreur);
      this.#erreurVue = true;
    }
    try {
      // Dans le doute, la télécommande a la main.
      const main = this.lien.autorite ? this.lien.autorite() === true : true;
      if (main !== this.main) {
        // Sans toucher au drone : un atterrissage en cours doit pouvoir finir.
        this.lien.oublier?.();
        this.pilote.executer([{ type: 'stop' }]);
        if (main) this.pilote.reprendreLaMain();
      }
      this.main = main;
      if (main) this.pilote.tick(dt, { cible, contact });
      else this.lien.envoyer({});
      if (this.lien.echec) {
        this.#alerte = this.lien.echec;
        this.arreter();
      }
    } catch (erreur) {
      this.arreter();
      this.lien.envoyer({});
      throw erreur;
    } finally {
      this.lien.tick?.(dt);
    }
  }

  prendreAlerte() {
    const alerte = this.#alerte ?? this.pilote.prendreAlerte();
    this.#alerte = null;
    return alerte;
  }

  rendre() {
    this.vue.rendre(this.lien.lire());
  }

  // Tout ce que l'écran affiche, en données simples
  instantane() {
    const { x, y, z, batterie } = this.lien.lire();
    const s = this.#cibleChoisie;
    return {
      etat: this.pilote.etat(),
      mesures: { x, y, z, batterie },
      objectif: s ? s.nom : null,
      cadre: s ? this.vue.cadrer(s) : null,
      sujetVisible: this.vue.sujets.some((sujet) => this.vue.cadrer(sujet)),
      main: this.main,
      reel: this.lien.reel === true,
    };
  }
}
