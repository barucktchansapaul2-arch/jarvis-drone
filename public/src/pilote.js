// Pilote : vérifie les ordres, les enchaîne et les traduit en vitesses pour le `Lien`.
// SÉCURITÉ : toute vitesse passe par #envoyer(), seul endroit qui appelle lien.envoyer().
import { DISTANCE_SURE, approche, borner, ecartAngle, preparer } from './mouvements.js';

const LIMITES = { hauteurMax: 60, hauteurMin: 2, distanceMax: 100, vitesseMax: 4, vitesseLente: 1.2 };
const HAUTEUR_LEGALE = 120;
const DELAI_PERTE = 1; // s, contact ou objectif
const BATTERIE = { faible: 25, critique: 15, vide: 5 }; // %
const ACCELERATION = 1.2; // m/s², sous les 1,5 du drone pour qu'il suive sans retard
const FREINAGE = 1.5; // m/s², freinage du drone quand on demande l'arrêt
const ACCELERATION_ANGLE = 40; // °/s²
const VITESSE_ANGLE_MAX = 60; // °/s
const VITESSE_ZOOM_MAX = 1; // par seconde
const SOL = { hauteur: 3, marge: 0.3, vitesse: 0.5 }; // descente lente sous 3 m
const MARGE_LIMITE = 0.5; // m, orbite et suivi s'arrêtent à cette distance de la limite
const ARRET = Object.freeze({ vx: 0, vy: 0, vz: 0, vcap: 0, vnacelle: 0, vzoom: 0 });
const MESURES = ['x', 'y', 'z', 'cap', 'nacelle', 'zoom', 'vx', 'vy', 'vz', 'batterie'];
const CHAMPS_CIBLE = ['x', 'y', 'vx', 'vy'];
const MODES = { decoller: 'decollage', retour: 'retour', atterrir: 'atterrissage' };
const AVEC_OBJECTIF = new Set(['orbite', 'travelling', 'suivre']);
const AUTOUR = new Set(['orbite', 'suivre']); // mouvements relatifs à l'objectif
const CHANGE_HAUTEUR = new Set(['altitude', 'monter', 'descendre']);
const CHANGE_PLACE = new Set(['avancer', 'reculer', 'gauche', 'droite', 'travelling']);

const HORIZONTAL = new Set([...CHANGE_PLACE, ...AUTOUR]); // refusés sous hauteurMin
const ECART_ARRIVEE = 0.3; // m, précision d'arrivée admise
const VITESSE_POSEE = 0.2; // en dessous, le drone est considéré comme arrêté

const positif = (v) => Number.isFinite(v) && v > 0;
const metresValides = (o) => positif(o.metres);
const sensValide = (o) => o.sens === 'droite' || o.sens === 'gauche';
const toujours = () => true;
const VALIDES = new Map(Object.entries({
  decoller: toujours, atterrir: toujours, continuer: toujours, suivre: toujours, retour: toujours,
  altitude: metresValides, monter: metresValides, descendre: metresValides,
  avancer: metresValides, reculer: metresValides, gauche: metresValides, droite: metresValides,
  tourner: (o) => positif(o.degres) && sensValide(o),
  orbite: (o) => positif(o.tours) && sensValide(o),
  travelling: (o) => metresValides(o) && (o.sens === 'avant' || o.sens === 'arriere'),
  camera: (o) => Number.isFinite(o.angle) !== Number.isFinite(o.degres) && Number.isFinite(o.angle ?? o.degres),
}));

const tousFinis = (objet, champs) => champs.every((c) => Number.isFinite(objet?.[c]));

function nettoyerLimites(demandees) {
  const l = { ...LIMITES };
  for (const cle of Object.keys(l)) if (positif(demandees?.[cle])) l[cle] = demandees[cle];
  if (demandees?.hauteurMin === 0) l.hauteurMin = 0;
  l.hauteurMax = Math.min(l.hauteurMax, HAUTEUR_LEGALE);
  l.hauteurMin = Math.min(l.hauteurMin, l.hauteurMax);
  l.vitesseLente = Math.min(l.vitesseLente, l.vitesseMax);
  return l;
}

// ---------- Phrases dites à voix haute ----------
// Jamais « Jarvis » ni un mot d'arrêt : le micro les entendrait et le drone obéirait.
const nombre = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
const enMetres = (v) => `${nombre(v)} mètre${v >= 2 ? 's' : ''}`;
const enDegres = (v) => `${nombre(v)} degré${Math.abs(v) >= 2 ? 's' : ''}`;

function phrase(ordre, course = ordre.metres) {
  const lent = ordre.vitesse === 'lente' ? ' lentement' : '';
  const cote = `à ${ordre.sens}`;
  switch (ordre.type) {
    case 'decoller': return 'Je décolle';
    case 'atterrir': return 'J’atterris';
    case 'altitude': return `Je vais${lent} à ${enMetres(ordre.metres)} de haut`;
    case 'monter': return `Je monte${lent} de ${enMetres(ordre.metres)}`;
    case 'descendre': return `Je descends${lent} de ${enMetres(ordre.metres)}`;
    case 'avancer': return `J’avance${lent} de ${enMetres(ordre.metres)}`;
    case 'reculer': return `Je recule${lent} de ${enMetres(ordre.metres)}`;
    case 'gauche': case 'droite': return `Je vais${lent} à ${ordre.type} de ${enMetres(ordre.metres)}`;
    case 'tourner':
      if (ordre.degres === 360) return `Je tourne${lent} sur moi-même`;
      if (ordre.degres === 180) return `Je fais${lent} demi-tour`;
      return `Je tourne${lent} ${cote} de ${enDegres(ordre.degres)}`;
    case 'orbite': {
      const tours = ordre.tours === 1 ? '' : `, ${nombre(ordre.tours)} tour${ordre.tours >= 2 ? 's' : ''}`;
      return `Je tourne${lent} autour de l’objectif${tours}`;
    }
    case 'travelling': {
      const debut = ordre.sens === 'avant' ? `J’avance${lent} en dézoomant` : `Je recule${lent} en zoomant`;
      return course < ordre.metres
        ? `${debut}, course réduite à ${enMetres(course)}`
        : `${debut} de ${enMetres(course)}`;
    }
    case 'suivre': return `Je suis${lent} l’objectif`;
    case 'retour': return `Je reviens${lent} au décollage`;
    case 'camera':
      if (ordre.degres !== undefined) {
        return `Je ${ordre.degres < 0 ? 'baisse' : 'lève'}${lent} la caméra de ${enDegres(Math.abs(ordre.degres))}`;
      }
      if (ordre.angle === 0) return `Je regarde${lent} devant`;
      return ordre.angle === -90 ? `Je regarde${lent} en bas` : `J’incline${lent} la caméra à ${enDegres(ordre.angle)}`;
    default: return '';
  }
}

const enchainer = (phrases) =>
  phrases.map((p, i) => (i ? p[0].toLowerCase() + p.slice(1) : p)).join(', puis ');

const refuser = (message) => ({ accepte: false, message });
const accepter = (message) => ({ accepte: true, message });

export class Pilote {
  #lien;
  #limites;
  #moteurs = false;
  #message = '';
  #alerte = null; // dernière alerte spontanée pas encore lue
  #illisible = false; // une valeur non finie est en cours

  #tache = null; // { ordre, mouvement, arrivee, automatique, progression, reste }
  #file = []; // ordres pas encore commencés
  #garde = null; // { tache, file } mis de côté par un arrêt, pour « continuer »
  #repere = null; // arrivée exacte du dernier ordre : évite d'additionner les petits écarts
  #demande = ARRET; // dernières vitesses envoyées
  #freine = false; // un ordre commence : finir d'abord la glissade du précédent

  #coche = false;
  #cible = null; // dernière cible valable
  #cibleRecue = false; // au dernier tick, et pour l'objectif coché actuellement
  #sansCible = Infinity; // secondes
  #sansContact = 0; // secondes
  #batterieFaible = false;
  #batterieCritique = false; // reste vrai jusqu'au sol
  #rentreSeul = true; // faux après un stop en batterie critique : le retour ne se relance pas

  constructor({ lien, limites } = {}) {
    this.#lien = lien;
    this.#limites = nettoyerLimites(limites);
    this.#moteurs = lien.lire().moteurs === true;
  }

  definirCible(coche) {
    this.#coche = Boolean(coche);
    this.#cibleRecue = false;
    if (!this.#coche || !this.#garde) return;
    // Ce qui avait été mis de côté visait l'ancien objectif.
    const { tache, file } = this.#garde;
    if ([tache?.ordre, ...file].some((o) => AVEC_OBJECTIF.has(o?.type))) this.#garde = null;
  }

  // La télécommande rend la main : rien ne part tout seul, même si la batterie est critique.
  reprendreLaMain() {
    const { batterie } = this.#lien.lire();
    if (!(batterie <= BATTERIE.critique)) return;
    this.#batterieCritique = true;
    this.#rentreSeul = false;
    this.#alerte = 'Batterie très faible, dis : atterris';
  }

  // Texte à dire à voix haute, une seule fois, ou null
  prendreAlerte() {
    const alerte = this.#alerte;
    this.#alerte = null;
    return alerte;
  }

  etat() {
    const t = this.#tache;
    // Après un arrêt, l'ordre interrompu est le premier de ceux qui attendent « continuer ».
    const gardee = this.#garde ? [this.#garde.tache?.ordre, ...this.#garde.file].filter(Boolean) : [];
    return {
      mode: t ? MODES[t.ordre.type] ?? 'mouvement' : this.#moteurs ? 'attente' : 'sol',
      ordre: t ? { ...t.ordre } : null,
      progression: t?.progression ?? 0,
      reste: t?.reste ?? null,
      file: (t ? this.#file : gardee).map((o) => ({ ...o })),
      message: this.#message,
    };
  }

  // ---------- Recevoir des ordres ----------
  executer(ordres) {
    if (!Array.isArray(ordres) || ordres.length === 0) return refuser('Je n’ai reçu aucun ordre');
    if (ordres.some((o) => o?.type === 'stop')) return this.#stopper();
    if (!ordres.every((o) => VALIDES.get(o?.type)?.(o))) return refuser('Je n’ai pas compris cet ordre');

    if (this.#contactPerdu) return refuser('Contact perdu, je reste sur place');
    const d = this.#lien.lire();
    if (!tousFinis(d, MESURES)) return refuser('Je ne reçois pas les mesures du drone');
    this.#moteurs = d.moteurs === true;

    if (this.#batterieCritique || d.batterie <= BATTERIE.critique) {
      if (!this.#moteurs) return refuser('Batterie trop faible pour décoller');
      if (ordres.length > 1 || ordres[0].type !== 'atterrir') {
        return refuser('Batterie trop faible, je peux seulement atterrir');
      }
      this.#rentreSeul = false; // atterrissage choisi ici : ne pas repartir vers le décollage
    }
    if (ordres.some((o) => o.type === 'continuer')) return this.#continuer(ordres, d);

    const suite = this.#verifier(ordres.map((o) => ({ ...o })), d);
    if (suite.erreur) return refuser(suite.erreur);
    this.#garde = null;
    this.#file = suite.ordres;
    this.#suivant(d);
    return accepter(suite.message);
  }

  #stopper() {
    if (this.#batterieCritique) this.#rentreSeul = false;
    this.#arreter('Je reste sur place');
    return accepter(this.#message);
  }

  #continuer(ordres, d) {
    if (ordres.length > 1) return refuser('Dis « continue » tout seul');
    if (!this.#garde) return refuser('Je n’ai rien à continuer');
    const { tache, file } = this.#garde;
    const { type } = tache?.ordre ?? file[0];
    if (!this.#moteurs && type !== 'decoller') return refuser('Dis d’abord : décolle');
    if (AVEC_OBJECTIF.has(type) && !this.#objectifVisible) return refuser('Coche d’abord un objectif');
    this.#garde = null;
    this.#file = file;
    if (tache) {
      tache.mouvement.reprendre();
      this.#freine = true;
      this.#tache = tache;
    } else {
      this.#suivant(d); // arrêté entre deux ordres : le suivant n'avait pas commencé
      if (!this.#tache) {
        this.#alerte = null; // le refus le dit déjà
        return refuser(this.#message);
      }
    }
    this.#message = 'Je continue';
    return accepter(this.#message);
  }

  // Déroule toute la suite en pensée, sans rien bouger.
  #verifier(ordres, drone) {
    let enVol = this.#moteurs;
    let position = this.#depart(drone);
    const suite = [];
    const phrases = [];
    for (const [i, ordre] of ordres.entries()) {
      if (ordre.type === 'decoller' && enVol) return { erreur: 'Je suis déjà en vol' };
      if (!enVol && ordre.type === 'altitude') suite.push({ type: 'decoller' });
      else if (!enVol && ordre.type !== 'decoller') return { erreur: 'Dis d’abord : décolle' };
      if (ordre.type === 'suivre' && i < ordres.length - 1) {
        return { erreur: 'Le suivi doit être le dernier ordre' };
      }
      if (AVEC_OBJECTIF.has(ordre.type) && !this.#objectifVisible) {
        return { erreur: 'Coche d’abord un objectif' };
      }
      const hauteur = i === 0 ? Math.min(drone.z, position.z) : position.z;
      if (enVol && this.#tropBas(ordre, hauteur)) return { erreur: 'Monte d’abord, je suis trop bas' };
      const plan = this.#preparer(ordre, position);
      const erreur = plan.erreur ?? this.#horsLimites(ordre, plan.demandee ?? plan.arrivee);
      if (erreur) return { erreur };
      enVol = ordre.type !== 'atterrir';
      position = plan.arrivee;
      suite.push(ordre);
      phrases.push(phrase(ordre, plan.reduite ?? undefined));
    }
    const message = phrases.length > 3 ? `C’est parti pour ${phrases.length} ordres` : enchainer(phrases);
    return { ordres: suite, message };
  }

  #tropBas({ type }, z) {
    return HORIZONTAL.has(type) && z < this.#limites.hauteurMin - ECART_ARRIVEE;
  }

  #horsLimites({ type }, { x, y, z }, tolerance = 1e-6) {
    const { hauteurMax, hauteurMin, distanceMax } = this.#limites;
    if (CHANGE_HAUTEUR.has(type)) {
      if (z > hauteurMax + tolerance) return `Trop haut, la limite est de ${enMetres(hauteurMax)}`;
      if (z < hauteurMin - tolerance) return `Trop bas, la limite est de ${enMetres(hauteurMin)}`;
    }
    if (CHANGE_PLACE.has(type) && Math.hypot(x, y) > distanceMax + tolerance) {
      return `Trop loin, la limite est de ${enMetres(distanceMax)}`;
    }
    return null;
  }

  // ---------- Enchaîner ----------
  #vmax(ordre) {
    return ordre.vitesse === 'lente' ? this.#limites.vitesseLente : this.#limites.vitesseMax;
  }

  #preparer(ordre, depart) {
    return preparer(ordre, depart, this.#cible, {
      vmax: this.#vmax(ordre),
      vitesseMax: this.#limites.vitesseMax,
      lente: ordre.vitesse === 'lente',
      hauteurMax: this.#limites.hauteurMax,
    });
  }

  // D'où part le prochain ordre : l'arrivée prévue du précédent, sinon le point où le drone
  // sera immobile après freinage.
  #depart(d) {
    const r = this.#repere;
    if (r && Math.hypot(r.x - d.x, r.y - d.y, r.z - d.z) < ECART_ARRIVEE
      && Math.abs(ecartAngle(r.cap, d.cap)) < 2 && Math.abs(r.nacelle - d.nacelle) < 1) {
      return { ...r, zoom: d.zoom };
    }
    const freinage = Math.hypot(d.vx, d.vy, d.vz) / (2 * FREINAGE);
    const [x, y] = [d.x + d.vx * freinage, d.y + d.vy * freinage];
    const dedans = Math.min(1, this.#limites.distanceMax / Math.max(1e-9, Math.hypot(x, y)));
    return {
      x: x * dedans, y: y * dedans, z: borner(d.z + d.vz * freinage, 0, this.#limites.hauteurMax),
      cap: d.cap, nacelle: d.nacelle, zoom: d.zoom,
    };
  }

  #suivant(d) {
    this.#freine = true;
    const ordre = this.#file[0];
    this.#tache = null;
    if (!ordre) {
      this.#message = '';
      return;
    }
    if (AVEC_OBJECTIF.has(ordre.type) && !this.#cible) return this.#interrompre('Objectif perdu, je reste sur place');
    const depart = this.#depart(d);
    if (this.#tropBas(ordre, Math.min(d.z, depart.z))) return this.#interrompre('Je suis trop bas, dis : monte');
    const plan = this.#preparer(ordre, depart);
    // La suite a déjà été vérifiée ; on revérifie car l'objectif a pu bouger entre-temps.
    const erreur = plan.erreur ?? this.#horsLimites(ordre, plan.arrivee, MARGE_LIMITE);
    if (erreur) return this.#interrompre(erreur);
    this.#ramener(ordre, plan.arrivee);
    this.#file = this.#file.slice(1);
    this.#repere = null;
    this.#tache = { ordre, ...plan, progression: 0, reste: plan.mouvement.total };
    this.#message = phrase(ordre, plan.reduite ?? undefined);
  }

  // Ramène exactement sur la limite une arrivée qui la dépasse de moins de MARGE_LIMITE.
  #ramener({ type }, but) {
    const { hauteurMax, hauteurMin, distanceMax } = this.#limites;
    if (CHANGE_HAUTEUR.has(type)) but.z = borner(but.z, hauteurMin, hauteurMax);
    const r = Math.hypot(but.x, but.y);
    if (CHANGE_PLACE.has(type) && r > distanceMax) {
      but.x *= distanceMax / r;
      but.y *= distanceMax / r;
    }
  }

  #arreter(message) {
    if (this.#tache || this.#file.length) {
      this.#garde = this.#tache?.automatique ? null : { tache: this.#tache, file: this.#file };
    }
    this.#tache = null;
    this.#file = [];
    this.#repere = null;
    this.#message = message;
    this.#immobiliser();
  }

  // Arrêt que personne n'a demandé : il faut le dire.
  #interrompre(message) {
    this.#arreter(message);
    this.#alerte = message;
  }

  #lancerSeul(type, d, message) {
    this.#arreter(message);
    this.#garde = null;
    this.#file = [{ type, vitesse: 'normale' }];
    this.#suivant(d);
    this.#tache.automatique = true;
    this.#message = message;
    this.#alerte = message;
  }

  // ---------- Avancer dans le temps ----------
  // Avec dt = 0 (ou invalide), seule la position de l'objectif est notée.
  tick(dt, { cible = null, contact } = {}) {
    const duree = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const cibleInvalide = Boolean(cible) && !tousFinis(cible, CHAMPS_CIBLE);
    this.#cibleRecue = Boolean(cible) && !cibleInvalide;
    if (this.#cibleRecue) {
      this.#cible = { x: cible.x, y: cible.y, vx: cible.vx, vy: cible.vy };
      this.#sansCible = 0;
    } else {
      this.#sansCible += duree;
    }
    if (duree === 0) return;

    const etaitPerdu = this.#contactPerdu;
    this.#sansContact = contact === true ? 0 : this.#sansContact + duree;

    const d = this.#lien.lire();
    if (!tousFinis(d, MESURES)) return this.#panne('Mesures du drone illisibles, je reste sur place');
    this.#moteurs = d.moteurs === true;
    if (!this.#moteurs) return this.#auSol();

    if (d.batterie <= BATTERIE.critique) this.#batterieCritique = true;
    if (d.batterie <= BATTERIE.vide) {
      // Dernier recours : passe avant le contact, l'objectif et le stop.
      if (this.#tache?.ordre.type !== 'atterrir') this.#lancerSeul('atterrir', d, 'Batterie vide, j’atterris ici');
      return this.#bouger(d, duree);
    }
    if (cibleInvalide) return this.#panne('Position de l’objectif illisible, je reste sur place');
    this.#illisible = false;
    if (this.#contactPerdu) {
      const seDepose = this.#tache?.ordre.type === 'atterrir' && this.#lien.poser;
      const message = etaitPerdu ? this.#message : seDepose ? 'Contact perdu, le drone finit de se poser' : 'Contact perdu, je reste sur place';
      return etaitPerdu ? this.#arreter(message) : this.#interrompre(message);
    }
    if (etaitPerdu) this.#message = 'Contact retrouvé';

    const type = this.#tache?.ordre.type;
    if (this.#batterieCritique && this.#rentreSeul && type !== 'atterrir' && !this.#tache?.automatique) {
      this.#lancerSeul('retour', d, 'Batterie très faible, je rentre me poser');
    } else if (d.batterie <= BATTERIE.faible && !this.#batterieFaible) {
      this.#message = 'Batterie faible, pense à rentrer';
      this.#alerte = this.#message;
    }
    if (d.batterie <= BATTERIE.faible) this.#batterieFaible = true;

    if (AVEC_OBJECTIF.has(type) && !this.#coche) return this.#interrompre('Objectif décoché, je reste sur place');
    if (AVEC_OBJECTIF.has(type) && this.#sansCible > DELAI_PERTE) {
      return this.#interrompre('Objectif perdu, je reste sur place');
    }
    return this.#bouger(d, duree);
  }

  get #contactPerdu() {
    return this.#sansContact > DELAI_PERTE;
  }

  get #objectifVisible() {
    return this.#coche && this.#cibleRecue;
  }

  // Valeur illisible : rien ne repart seul ensuite, même le retour automatique.
  #panne(message) {
    if (this.#batterieCritique) this.#rentreSeul = false;
    if (this.#illisible) this.#arreter(message);
    else this.#interrompre(message);
    this.#illisible = true;
  }

  #auSol() {
    this.#illisible = false;
    this.#batterieFaible = false;
    this.#batterieCritique = false;
    this.#rentreSeul = true;
    if (this.#contactPerdu) return this.#arreter('Contact perdu');
    if (this.#tache?.ordre.type === 'decoller') this.#lien.demarrer();
    else if (this.#tache?.ordre.type === 'atterrir') { // posé par l'atterrissage automatique du drone
      this.#arreter('Je suis posé');
      this.#garde = null;
    } else if (this.#tache) this.#interrompre('Les moteurs sont coupés');
  }

  #bouger(d, dt) {
    const t = this.#tache;
    if (!t) return this.#immobiliser();
    // Freiner et monter en même temps ferait dépasser la hauteur voulue.
    if (this.#freine && !AUTOUR.has(t.ordre.type) && Math.hypot(d.vx, d.vy, d.vz) > VITESSE_POSEE) return this.#immobiliser();
    this.#freine = false;

    // Un vrai drone se pose mieux tout seul, même si ses mesures sont mauvaises.
    if (t.ordre.type === 'atterrir' && this.#lien.poser) return this.#lien.poser();

    const { vitesses, reste, fini } = t.mouvement.viser(d, this.#cible);
    t.reste = reste;
    if (reste !== null) {
      const faite = t.mouvement.total > 0 ? borner(1 - reste / t.mouvement.total, 0, 1) : 1;
      t.progression = Math.max(t.progression, faite);
    }
    if (fini) return this.#terminer(t, d);

    const autour = AUTOUR.has(t.ordre.type);
    const { limite, rattrape } = this.#envoyer(vitesses, d, dt, {
      vmax: autour ? this.#limites.vitesseMax : this.#vmax(t.ordre), // l'allure relative est bornée par le mouvement
      objectif: autour ? this.#cible : null,
      atterrit: t.ordre.type === 'atterrir',
    });
    if (autour && limite) this.#interrompre(`Limite de ${enMetres(limite)} atteinte, je reste sur place`);
    else if (rattrape) this.#interrompre('L’objectif vient trop vite vers moi, je reste sur place');
  }

  #terminer(t, d) {
    this.#immobiliser();
    if (t.ordre.type === 'atterrir') {
      if (this.#lien.couper() === false) return; // pas encore posé : on réessaie au prochain tick
      this.#moteurs = false;
    }
    this.#repere = t.mouvement.exact ? t.arrivee : null;
    if (t.automatique && t.ordre.type === 'retour') {
      this.#lancerSeul('atterrir', d, 'Batterie très faible, je me pose');
    } else {
      this.#suivant(d);
    }
  }

  // ---------- Sécurité : le seul passage vers le drone ----------
  #immobiliser() {
    this.#envoyer(ARRET);
  }

  // Borne puis envoie les vitesses. Renvoie { limite, rattrape } : la limite (en mètres) qui
  // bloque le drone ou null, et si l'objectif arrive trop vite pour s'en écarter.
  #envoyer(souhait, d = null, dt = 0, { vmax = 0, objectif = null, atterrit = false } = {}) {
    const v = { ...ARRET, ...souhait };
    let limite = null;
    let rattrape = false;
    const arret = !d || !tousFinis(v, Object.keys(ARRET)) || !tousFinis(d, MESURES);
    if (!arret) {
      this.#adoucir(v, dt);
      const norme = Math.hypot(v.vx, v.vy, v.vz);
      const max = Math.min(vmax, this.#limites.vitesseMax);
      if (norme > max) for (const cle of ['vx', 'vy', 'vz']) v[cle] *= max / norme;
      if (objectif) rattrape = this.#eviter(v, d, objectif, max);
      limite = this.#cloturer(v, d, atterrit);
      v.vcap = borner(v.vcap, -VITESSE_ANGLE_MAX, VITESSE_ANGLE_MAX);
      v.vnacelle = borner(v.vnacelle, -VITESSE_ANGLE_MAX, VITESSE_ANGLE_MAX);
      v.vzoom = borner(v.vzoom, -VITESSE_ZOOM_MAX, VITESSE_ZOOM_MAX);
    }
    this.#demande = {};
    for (const cle of Object.keys(ARRET)) this.#demande[cle] = arret ? 0 : v[cle];
    this.#lien.envoyer({ ...this.#demande });
    return { limite, rattrape };
  }

  // Accélération et rotation progressives par rapport à la demande précédente
  #adoucir(v, dt) {
    const avant = this.#demande;
    const ecart = Math.hypot(v.vx - avant.vx, v.vy - avant.vy, v.vz - avant.vz);
    const part = ecart > ACCELERATION * dt ? (ACCELERATION * dt) / ecart : 1;
    for (const cle of ['vx', 'vy', 'vz']) v[cle] = avant[cle] + (v[cle] - avant[cle]) * part;
    const pas = ACCELERATION_ANGLE * dt;
    for (const cle of ['vcap', 'vnacelle']) v[cle] = borner(v[cle], avant[cle] - pas, avant[cle] + pas);
  }

  // Garde DISTANCE_SURE avec l'objectif : freine en approchant, recule s'il avance.
  // Renvoie true s'il est trop près et plus rapide que le drone.
  #eviter(v, d, c, max) {
    const [dx, dy] = [c.x - d.x, c.y - d.y];
    const r = Math.hypot(dx, dy);
    if (r < 0.01) return false;
    const [ux, uy] = [dx / r, dy / r];
    const fuite = c.vx * ux + c.vy * uy; // > 0 : l'objectif s'éloigne
    const permise = approche(r - DISTANCE_SURE) + fuite;
    const avance = v.vx * ux + v.vy * uy;
    if (avance > permise) {
      const voulue = Math.max(permise, -max);
      const cote = v.vy * ux - v.vx * uy;
      const place = Math.sqrt(Math.max(0, max ** 2 - voulue ** 2));
      const lateral = borner(cote, -place, place);
      v.vx = voulue * ux - lateral * uy;
      v.vy = voulue * uy + lateral * ux;
      const vertical = Math.sqrt(Math.max(0, place ** 2 - lateral ** 2));
      v.vz = borner(v.vz, -vertical, vertical);
    }
    return r < DISTANCE_SURE && fuite < -max;
  }

  // Freine avant chaque limite, pour s'y poser sans jamais la franchir
  #cloturer(v, d, atterrit) {
    const { hauteurMax, hauteurMin, distanceMax } = this.#limites;
    let bloque = null;

    const r = Math.hypot(d.x, d.y);
    const sortie = r > 0 ? (v.vx * d.x + v.vy * d.y) / r : 0;
    // Après un arrêt net, le drone glisse tout droit : en longeant la limite, il faut lui garder
    // la place de cette glissade, sinon elle le ferait sortir du cercle.
    const vitesse = Math.hypot(d.vx, d.vy, d.vz);
    const glissade = (Math.hypot(d.vx, d.vy) * vitesse) / (2 * FREINAGE);
    const marge = Math.max(0, distanceMax - Math.hypot(r, glissade));
    const sortieMax = Math.min(approche(marge), vitesse > 0 ? (2 * marge) / vitesse : Infinity);
    if (sortie > sortieMax) {
      v.vx -= ((sortie - sortieMax) * d.x) / r;
      v.vy -= ((sortie - sortieMax) * d.y) / r;
      if (marge < MARGE_LIMITE) bloque = distanceMax;
    }

    v.vz = Math.min(v.vz, approche(hauteurMax - d.z));
    const haut = Math.max(0, d.z - SOL.hauteur - SOL.marge);
    const descenteMax = atterrit ? Math.sqrt(SOL.vitesse ** 2 + 2 * haut) : approche(d.z - hauteurMin);
    v.vz = Math.max(v.vz, -descenteMax);
    return bloque;
  }
}
