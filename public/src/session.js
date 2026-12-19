// Côté relais : traduit les messages de l'iPhone en ordres pour le poste, et surveille le contact.
// Tous les âges se mesurent avec la seule horloge du relais : il l'envoie dans chaque état,
// et l'iPhone renvoie la dernière reçue (h) dans chaque message.
const AGE_CONTACT = 700; // ms : au-delà, le contact est perdu
const ECART_POULS = 500; // ms entre deux pouls réguliers
const POULS_REGULIERS = 3; // avant de (re)déclarer le contact
const AGE_ORDRE = 1500; // ms : un ordre plus vieux ne part plus
const GEL = 500; // ms sans boucle : le relais a été gelé
const PERIODE_ETAT = 100; // ms
const TAILLE_MAX = 8192;

const nombre = (v) => typeof v === 'number' && Number.isFinite(v);

export class Session {
  #arrets = 0; // STOP de l'iPhone déjà appliqués
  #arretLocal = -Infinity; // dernier arrêt décidé ici
  #h = -Infinity; // heure la plus récente renvoyée par l'iPhone
  #recu = -Infinity;
  #reguliers = 0;
  #dernierTick = null;
  #dernierEtat = -Infinity;
  #dernierId = 0;

  constructor({ poste, envoyer, maintenant = () => performance.now() }) {
    this.poste = poste;
    this.envoyer = envoyer;
    this.maintenant = maintenant;
  }

  get contact() {
    return this.#reguliers >= POULS_REGULIERS && this.maintenant() - this.#h < AGE_CONTACT;
  }

  // STOP du relais, gel ou télécommande reprise : les ordres déjà en route sont périmés.
  arreter() {
    this.#arretLocal = this.maintenant();
    return this.poste.arreter();
  }

  recevoir(texte) {
    if (typeof texte !== 'string' || texte.length > TAILLE_MAX) return;
    let m;
    try { m = JSON.parse(texte); } catch { return; }
    if (!m || !Number.isInteger(m.arrets) || m.arrets < 0) return;

    // Un STOP compte toujours, même en retard.
    if (m.arrets > this.#arrets) {
      this.#arrets = m.arrets;
      this.poste.arreter();
    }
    if (m.n === 'masque') { this.#reguliers = 0; return; }
    const t = this.maintenant();
    if (!nombre(m.h) || m.h > t) return;
    if (m.n === 'pouls') {
      this.#reguliers = t - this.#recu < ECART_POULS ? this.#reguliers + 1 : 1;
      this.#recu = t;
      this.#h = Math.max(this.#h, m.h);
      return;
    }
    if (!Number.isInteger(m.id) || m.id <= this.#dernierId) return;
    this.#dernierId = m.id;
    if (m.n === 'ordres') this.#repondre(m, () => this.poste.executer(m.ordres));
    else if (m.n === 'toucher' && nombre(m.u) && nombre(m.v)) this.#repondre(m, () => this.poste.toucher(m.u, m.v));
  }

  #repondre(m, agir) {
    const { accepte, message } = this.#refus(m) ?? agir();
    this.envoyer(JSON.stringify({ n: 'reponse', id: m.id, accepte, message }));
  }

  #refus(m) {
    if (!this.poste.main) return null; // le poste refuse et dit pourquoi
    if (m.arrets < this.#arrets || m.h < this.#arretLocal) return { accepte: false, message: 'Ordre annulé par l’arrêt' };
    if (!this.contact || this.maintenant() - m.h > AGE_ORDRE) return { accepte: false, message: 'Liaison trop lente, répète ton ordre' };
    return null;
  }

  tick(dt) {
    const t = this.maintenant();
    if (this.#dernierTick !== null && t - this.#dernierTick > GEL) this.arreter();
    this.#dernierTick = t;
    if (!this.poste.main) this.#arretLocal = t;
    this.poste.tick(dt, this.contact);
    if (t - this.#dernierEtat < PERIODE_ETAT) return;
    this.#dernierEtat = t;
    this.envoyer(JSON.stringify({ n: 'etat', h: t, arrets: this.#arrets, ...this.poste.instantane(), alerte: this.poste.prendreAlerte() }));
  }
}
