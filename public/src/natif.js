// Le vrai drone, vu de la page du relais dans l'application Android (objet DroneNatif).
const DELAI_DECOLLAGE = 10000; // ms pour que les moteurs démarrent

const nombre = (v) => (typeof v === 'number' ? v : NaN);

// Même interface que DroneVirtuel.
export class LienDji {
  #natif;
  #maintenant;
  #dernier = {};
  #demande = null; // heure du décollage demandé
  #envoye = false;

  constructor(natif, maintenant = () => performance.now()) {
    this.#natif = natif;
    this.#maintenant = maintenant;
    this.reel = true;
    this.echec = null;
  }

  // Une mesure absente devient NaN : le pilote immobilise alors le drone.
  lire() {
    let j = {};
    try { j = JSON.parse(this.#natif.lire()) ?? {}; } catch { /* illisible */ }
    this.#dernier = j;
    const moteurs = j.moteurs === true;
    this.cameraIllisible = !Number.isFinite(j.nacelle); // ne doit bloquer que les ordres de caméra
    if (moteurs) this.#demande = null;
    else if (this.#demande !== null) {
      if (j.echec) this.#rater(String(j.echec));
      else if (this.#maintenant() - this.#demande > DELAI_DECOLLAGE) this.#rater('Le drone n’a pas décollé');
    }
    return {
      x: nombre(j.x), y: nombre(j.y), z: nombre(j.z), vx: nombre(j.vx), vy: nombre(j.vy), vz: nombre(j.vz),
      cap: nombre(j.cap), nacelle: this.cameraIllisible ? 0 : Math.min(0, Math.max(-90, j.nacelle)), zoom: 1, batterie: nombre(j.batterie), moteurs,
    };
  }

  #rater(raison) {
    this.#demande = null;
    this.#natif.interrompre(); // l'ordre est peut-être encore en route
    this.echec = raison;
  }

  autorite() {
    this.lire(); // sinon, sans la main, plus rien ne lirait l'état
    return this.#dernier.main === true;
  }

  // Raison de refuser un ordre, ou null
  empechement() {
    return this.#dernier.probleme ? String(this.#dernier.probleme) : null;
  }

  // Appelé à chaque instant par le pilote tant que les moteurs ne tournent pas.
  demarrer() {
    if (this.#demande !== null || this.echec) return;
    this.#demande = this.#maintenant();
    this.#natif.decoller();
  }

  couper() {
    if (this.#dernier.moteurs !== true) return true;
    this.#natif.atterrir();
    return false;
  }

  // Atterrissage automatique de DJI. Renvoie false s'il n'y a rien à poser.
  poser() {
    if (this.#dernier.moteurs === false) return false;
    this.#natif.atterrir();
    return true;
  }

  // La main a changé : oublier l'ordre en cours sans rien demander au drone.
  oublier() {
    this.#demande = null;
    this.echec = null;
  }

  interrompre() {
    this.#demande = null;
    this.echec = null;
    this.#natif.interrompre();
  }

  envoyer({ vx = 0, vy = 0, vz = 0, vcap = 0, vnacelle = 0 } = {}) {
    this.#natif.envoyer(vx, vy, vz, vcap, vnacelle);
    this.#envoye = true;
  }

  // À chaque instant, même au sol : sans nouvelles de la page, l'application rend la main.
  tick() {
    if (!this.#envoye) this.#natif.envoyer(0, 0, 0, 0, 0);
    this.#envoye = false;
  }
}

// ---------- Caméra ----------
// Profil H.264 lu dans l'image clé (SPS), sinon un profil courant.
export function codecDe(octets, h265) {
  if (h265) return 'hev1.1.6.L120.B0';
  for (let i = 0; i + 6 < octets.length && i < 200; i++) {
    if (octets[i] === 0 && octets[i + 1] === 0 && octets[i + 2] === 1 && (octets[i + 3] & 31) === 7) {
      return `avc1.${[octets[i + 4], octets[i + 5], octets[i + 6]].map((o) => o.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return 'avc1.640028';
}

// Même interface que Vue, sans sujets : Jarvis ne sait pas encore reconnaître une vraie personne.
export class VueDji {
  sujets = [];
  #decodeur = null;
  #codec = null;

  constructor(canvas, flux, demanderImageCle) {
    this.image = canvas.getContext('2d', { alpha: false });
    this.canvas = canvas;
    this.demanderImageCle = demanderImageCle;
    if (!flux || !globalThis.VideoDecoder) { // le pilotage marche, l'image non
      this.image.fillStyle = '#fff';
      this.image.font = '600 44px sans-serif';
      this.image.fillText('Pas d’image : mets à jour Android System WebView', 80, canvas.height / 2);
      return;
    }
    flux.onmessage = (e) => { if (e.data instanceof ArrayBuffer) this.recevoir(e.data); };
    flux.postMessage('pret');
    demanderImageCle();
  }

  // En-tête de 2 octets (image clé, H.265), puis l'image compressée
  recevoir(tampon) {
    const octets = new Uint8Array(tampon);
    const [cle, h265] = octets;
    const donnees = octets.subarray(2);
    if (cle) this.#preparer(codecDe(donnees, h265 === 1));
    if (this.#decodeur?.state !== 'configured') return;
    if (this.#decodeur.decodeQueueSize > 8 && !cle) return this.#abandonner(); // en retard : on repart d'une image neuve
    try {
      this.#decodeur.decode(new EncodedVideoChunk({ type: cle ? 'key' : 'delta', timestamp: performance.now() * 1000, data: donnees }));
    } catch (erreur) {
      this.#abandonner(erreur);
    }
  }

  #preparer(codec) {
    if (this.#codec === codec && this.#decodeur?.state === 'configured') return;
    this.#abandonner();
    const decodeur = new VideoDecoder({
      output: (image) => {
        this.image.drawImage(image, 0, 0, this.canvas.width, this.canvas.height);
        image.close();
      },
      error: (erreur) => { if (this.#decodeur === decodeur) this.#abandonner(erreur); },
    });
    decodeur.configure({ codec, optimizeForLatency: true });
    this.#decodeur = decodeur;
    this.#codec = codec;
  }

  #abandonner(erreur) {
    if (erreur) console.warn('caméra', erreur);
    if (this.#decodeur && this.#decodeur.state !== 'closed') this.#decodeur.close();
    const avait = this.#decodeur !== null;
    this.#decodeur = null;
    this.#codec = null;
    if (avait) this.demanderImageCle();
  }

  tick() {}
  rendre() {}
  cadrer() { return null; }
  toucher() { return null; }
  chercher() { return []; }
}
