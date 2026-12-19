// Côté iPhone : même usage qu'un Poste, mais le pilotage se fait sur le relais.
const PERIODE_POULS = 150; // ms
const DELAI_REPONSE = 2500; // ms, au-delà de l'âge maximal d'un ordre côté relais
const DELAI_ARRET = 700; // ms pour que le relais confirme un STOP
const ETAT_VIEUX = 1200; // ms sans nouvelles : liaison perdue
const refuser = (message) => ({ accepte: false, message });

export class PosteDistant {
  #arrets = 0;
  #h = null; // dernière heure du relais reçue
  #id = 0;
  #attentes = new Map();
  #dernier = null;
  #recu = -Infinity;
  #alerte = null;
  #perdu = false;
  #masque = false;

  constructor({ envoyerOrdre, envoyerPouls, maintenant = () => performance.now() }) {
    Object.assign(this, { envoyerOrdre, envoyerPouls, maintenant });
    this.distant = true;
    this.minuteur = setInterval(() => this.#pouls(), PERIODE_POULS);
  }

  get relie() {
    return this.maintenant() - this.#recu < ETAT_VIEUX;
  }

  #pouls(n = 'pouls') {
    if (this.#masque && n === 'pouls') return;
    this.envoyerPouls(JSON.stringify({ n, h: this.#h, arrets: this.#arrets }));
  }

  // Écran éteint ou autre appli : personne ne surveille, le relais doit le savoir tout de suite.
  masquer(oui) {
    this.#masque = oui;
    if (oui) this.#partout('masque');
    else this.#pouls();
  }

  #partout(n) {
    this.envoyerOrdre(JSON.stringify({ n, h: this.#h, arrets: this.#arrets }));
    for (let i = 0; i < 3; i++) this.#pouls(n);
  }

  recevoir(texte) {
    let m;
    try { m = JSON.parse(texte); } catch { return; }
    if (m?.n === 'reponse') {
      this.#attentes.get(m.id)?.({ accepte: m.accepte === true, message: String(m.message ?? '') });
    } else if (m?.n === 'etat' && m.etat && m.mesures) {
      if (m.alerte) this.#alerte = String(m.alerte);
      this.#dernier = m;
      this.#h = m.h;
      this.#recu = this.maintenant();
    }
  }

  #demander(corps) {
    if (!this.relie) return Promise.resolve(refuser('Liaison perdue avec le drone'));
    const id = ++this.#id;
    return new Promise((finir) => {
      const minuteur = setTimeout(() => fin(refuser('Pas de confirmation, regarde le drone')), DELAI_REPONSE);
      const fin = (reponse) => { clearTimeout(minuteur); this.#attentes.delete(id); finir(reponse); };
      this.#attentes.set(id, fin);
      this.envoyerOrdre(JSON.stringify({ ...corps, id, h: this.#h, arrets: this.#arrets }));
    });
  }

  executer(ordres) {
    if (ordres.some((o) => o.type === 'stop')) return Promise.resolve(this.arreter());
    return this.#demander({ n: 'ordres', ordres });
  }

  toucher(u, v) {
    return this.#demander({ n: 'toucher', u, v });
  }

  // Part tout de suite sur les deux canaux, puis avec chaque pouls, jusqu'à confirmation.
  arreter() {
    const numero = ++this.#arrets;
    this.#partout('stop');
    setTimeout(() => {
      if ((this.#dernier?.arrets ?? 0) < numero) this.#alerte = 'Le drone n’a pas confirmé, prends la télécommande';
    }, DELAI_ARRET);
    return { accepte: true, message: 'Je reste sur place' };
  }

  tick() {
    const perdu = this.#dernier !== null && !this.relie;
    if (perdu && !this.#perdu) this.#alerte = 'Liaison perdue, surveille le drone';
    this.#perdu = perdu;
  }

  prendreAlerte() {
    const alerte = this.#alerte;
    this.#alerte = null;
    return alerte;
  }

  rendre() {}

  instantane() {
    return this.#dernier && { ...this.#dernier, perdu: !this.relie };
  }

  fermer() {
    clearInterval(this.minuteur);
    for (const fin of [...this.#attentes.values()]) fin(refuser('Liaison fermée'));
  }
}
