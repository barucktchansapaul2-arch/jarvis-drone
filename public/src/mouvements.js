// Trajectoires du pilote, en géométrie pure : où va un ordre, et quelle vitesse demander
// à chaque instant. Ici on calcule des souhaits ; les limites de sécurité sont dans pilote.js.
//
// preparer(ordre, depart, cible, reglages) renvoie :
//   { erreur }                        l'ordre est impossible
//   { mouvement, arrivee, demandee, reduite }
//     arrivee  : { x, y, z, cap, nacelle } prévus à la fin, pour enchaîner et vérifier les limites
//     demandee : arrivée avant réduction de la course (travelling)
//     reduite  : course retenue en mètres si elle a été réduite
// Un mouvement offre `total` (reste au départ, ou null), `exact` (l'arrivée prévue est atteinte),
// `reprendre()` et `viser(drone, cible)` → { vitesses, reste, fini }.

const RAD = Math.PI / 180;
export const DISTANCE_SURE = 5; // m, au sol : le drone ne s'approche pas plus de l'objectif
const DISTANCE_SUIVI = 6;
const HAUTEUR_DECOLLAGE = 2;
const HAUTEUR_RETOUR = 15;
const COURSE_MIN = 0.5; // m, en dessous un travelling n'a pas de sens

export const borner = (v, min, max) => Math.min(max, Math.max(min, v));
export const ecartAngle = (a, b) => ((((a - b + 180) % 360) + 360) % 360) - 180;
const tourComplet = (angle) => ((angle % 360) + 360) % 360;

// Vitesse permise à la distance `d` d'un but pour s'y arrêter en douceur avec la
// décélération `a` : racine carrée au loin, proportionnelle (gain `k`) tout près.
export function approche(d, a = 1, k = 2) {
  if (d <= 0) return 0;
  const zoneDouce = a / (k * k);
  return d < zoneDouce ? k * d : Math.sqrt(2 * a * (d - zoneDouce / 2));
}

const vers = (ecart, max, a, k) => Math.sign(ecart) * Math.min(max, approche(Math.abs(ecart), a, k));
const norme = (d) => Math.hypot(d.vx, d.vy, d.vz);

function versPoint(d, but, vmax) {
  const [dx, dy] = [but.x - d.x, but.y - d.y];
  const distance = Math.hypot(dx, dy);
  const v = distance > 0 ? Math.min(vmax, approche(distance)) / distance : 0;
  return { vx: dx * v, vy: dy * v, vz: vers(but.z - d.z, vmax) };
}

const distance3D = (d, but) => Math.hypot(but.x - d.x, but.y - d.y, but.z - d.z);
const pose = (d, but) => distance3D(d, but) < 0.08 && norme(d) < 0.25;

// Position du drone vue depuis l'objectif : rayon au sol et angle (degrés, sens antihoraire).
function polaire(d, c) {
  const [dx, dy] = [d.x - c.x, d.y - c.y];
  const rayon = Math.hypot(dx, dy);
  // Juste au-dessus de l'objectif, la direction n'existe pas : on prend l'arrière du drone.
  const angle = rayon > 0.01 ? Math.atan2(dy, dx) / RAD : -90 - (d.cap ?? 0);
  return { rayon, angle };
}

// Garde l'objectif (posé au sol) au centre de l'image, en anticipant le mouvement relatif.
function centrer(d, c) {
  const [rx, ry] = [c.x - d.x, c.y - d.y];
  const [rvx, rvy] = [c.vx - d.vx, c.vy - d.vy];
  const r2 = Math.max(1, rx * rx + ry * ry);
  const rayon = Math.sqrt(r2);
  const eCap = ecartAngle(Math.atan2(rx, ry) / RAD, d.cap);
  const eNacelle = borner(-Math.atan2(d.z, Math.hypot(rx, ry)) / RAD, -90, 0) - d.nacelle;
  const derive = (d.z * (rx * rvx + ry * rvy)) / rayon - rayon * d.vz;
  return {
    vcap: vers(eCap, 30, 25) + (rvx * ry - rx * rvy) / r2 / RAD,
    vnacelle: vers(eNacelle, 30, 25) + derive / (r2 + d.z * d.z) / RAD,
    centre: Math.abs(eCap) < 2 && Math.abs(eNacelle) < 2,
  };
}

// Vitesse autour de l'objectif : `radial` éloigne, `tangent` tourne en sens antihoraire.
// `vmax` borne ce mouvement relatif ; la vitesse de l'objectif s'y ajoute, et si le total
// dépasse `vitesseMax` on ralentit la rotation d'abord, pour garder la distance.
function autour(d, c, { radial, tangent, z }, { vmax, vitesseMax }) {
  const a = polaire(d, c).angle * RAD;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const tangentMax = Math.sqrt(Math.max(0, vmax ** 2 - radial ** 2));
  const t = borner(tangent, -tangentMax, tangentMax);
  // Dans le repère de l'objectif : vitesse absolue = (versDehors, deCote + part × t)
  const versDehors = c.vx * cos + c.vy * sin + radial;
  const deCote = c.vy * cos - c.vx * sin;
  const place = Math.sqrt(Math.max(0, vitesseMax ** 2 - versDehors ** 2));
  const total = borner(deCote + t, -place, place);
  return { vx: versDehors * cos - total * sin, vy: versDehors * sin + total * cos, vz: vers(z - d.z, vmax) };
}

// Au-delà, l'accélération demandée par la courbe ferait sortir le drone du cercle.
const vitesseEnCourbe = (rayon, vmax) => Math.min(vmax, Math.sqrt(0.6 * rayon));

// ---------- Mouvements ----------
function rejoindre(depart, but, vmax) {
  return {
    total: distance3D(depart, but),
    exact: true,
    reprendre() {},
    viser: (d) => ({ vitesses: versPoint(d, but, vmax), reste: distance3D(d, but), fini: pose(d, but) }),
  };
}

function tourner({ degres, sens }, lente) {
  const signe = sens === 'gauche' ? -1 : 1;
  let reste = degres;
  let capAvant = null;
  return {
    total: degres,
    exact: true,
    reprendre() {},
    viser(d) {
      if (capAvant !== null) reste -= signe * ecartAngle(d.cap, capAvant);
      capAvant = d.cap;
      return {
        vitesses: { vcap: signe * vers(reste, lente ? 10 : 30, 25) },
        reste: Math.abs(reste),
        fini: Math.abs(reste) < 0.3,
      };
    },
  };
}

function incliner(depart, angle, lente) {
  return {
    total: Math.abs(angle - depart.nacelle),
    exact: true,
    reprendre() {},
    viser(d) {
      const ecart = angle - d.nacelle;
      return {
        vitesses: { vnacelle: vers(ecart, lente ? 10 : 30, 25) },
        reste: Math.abs(ecart),
        fini: Math.abs(ecart) < 0.2,
      };
    },
  };
}

function orbiter({ tours, sens }, depart, rayon, vitesses) {
  const { vmax } = vitesses;
  const signe = sens === 'gauche' ? -1 : 1;
  let reste = tours * 360;
  let angleAvant = null;
  let place = false; // à la bonne distance et l'objectif cadré
  return {
    total: reste,
    reprendre() { place = false; }, // l'angle parcouru en freinant reste compté
    viser(d, c) {
      const cadrage = centrer(d, c);
      const p = polaire(d, c);
      if (angleAvant !== null) {
        reste = Math.min(tours * 360, reste - signe * ecartAngle(p.angle, angleAvant));
      }
      angleAvant = p.angle;
      place ||= cadrage.centre && Math.abs(p.rayon - rayon) < 0.2;
      const arc = reste * RAD * rayon;
      const tangent = !place ? 0 : signe * vers(arc, vitesseEnCourbe(rayon, vmax));
      const radial = vers(rayon - p.rayon, vmax);
      return {
        vitesses: { ...autour(d, c, { radial, tangent, z: depart.z }, vitesses), ...cadrage },
        reste: Math.max(0, reste),
        fini: arc < 0.08,
      };
    },
  };
}

function suivre(depart, distance, vitesses) {
  const { vmax } = vitesses;
  return {
    total: null,
    reprendre() {},
    viser(d, c) {
      const p = polaire(d, c);
      // Derrière = à l'opposé du déplacement. Le drone y va en contournant, jamais à travers l'objectif.
      const avance = Math.hypot(c.vx, c.vy) > 0.3;
      const ecart = avance ? ecartAngle(Math.atan2(-c.vy, -c.vx) / RAD, p.angle) : 0;
      const tangent = vers(ecart * RAD * distance, vitesseEnCourbe(distance, vmax));
      const radial = vers(distance - p.rayon, vmax);
      return {
        vitesses: { ...autour(d, c, { radial, tangent, z: depart.z }, vitesses), ...centrer(d, c) },
        reste: null,
        fini: false,
      };
    },
  };
}

// Zoom proportionnel à la distance réelle (hauteur comprise) : l'objectif garde la même taille.
function travelling({ sens }, depart, but, cible, lente, vmax) {
  const distance = (d, c) => Math.hypot(c.x - d.x, c.y - d.y, d.z);
  const rapport = distance(but, cible) / distance(depart, cible);
  const [zoomMin, zoomMax] = sens === 'avant' ? [1 / rapport, 2] : [1, 2 / rapport];
  const zoomParMetre = borner(depart.zoom, Math.min(zoomMin, zoomMax), zoomMax) / distance(depart, cible);
  let pret = false;
  return {
    total: distance3D(depart, but),
    exact: true,
    reprendre() { pret = false; },
    viser(d, c) {
      const cadrage = centrer(d, c);
      const loin = distance(d, c);
      const ecartZoom = borner(zoomParMetre * loin, 1, 2) - d.zoom;
      pret ||= cadrage.centre && Math.abs(ecartZoom) < 0.01;

      const eloignement = ((d.x - c.x) * (d.vx - c.vx) + (d.y - c.y) * (d.vy - c.vy) + d.z * d.vz) / Math.max(1, loin);
      const trajet = pret ? versPoint(d, but, vmax) : {};
      const tropPres = pret && sens === 'avant' && polaire(d, c).rayon < DISTANCE_SURE - 0.1;
      return {
        vitesses: {
          ...trajet,
          ...cadrage,
          vzoom: vers(ecartZoom, lente ? 0.2 : 0.5, 0.5, 3) + (pret ? zoomParMetre * eloignement : 0),
        },
        reste: distance3D(d, but),
        fini: tropPres || (pret && pose(d, but)),
      };
    },
  };
}

function revenir(depart, z, vmax) {
  const montee = { x: depart.x, y: depart.y, z };
  const maison = { x: 0, y: 0, z };
  const trajet = Math.hypot(depart.x, depart.y);
  let monte = false;
  return {
    total: trajet + Math.abs(z - depart.z),
    exact: true,
    reprendre() {},
    viser(d) {
      monte ||= d.z >= z - 0.2;
      return {
        vitesses: versPoint(d, monte ? maison : montee, vmax),
        reste: Math.hypot(d.x, d.y) + Math.abs(z - d.z),
        fini: monte && pose(d, maison),
      };
    },
  };
}

// La vitesse est ralentie près du sol par pilote.js, qui coupe aussi les moteurs.
function atterrir(depart) {
  return {
    total: depart.z,
    exact: true,
    reprendre() {},
    viser: (d) => ({ vitesses: { vz: -2 }, reste: Math.max(0, d.z), fini: d.z <= 0.05 }),
  };
}

// ---------- Ordre → mouvement ----------
const DIRECTIONS = { avancer: 0, droite: 90, reculer: 180, gauche: 270 };

function decaler(depart, cap, metres) {
  const angle = cap * RAD;
  return { ...depart, x: depart.x + Math.sin(angle) * metres, y: depart.y + Math.cos(angle) * metres };
}

function preparerTravelling(ordre, depart, cible, lente, vmax) {
  const { rayon } = polaire(depart, cible);
  const loin = Math.hypot(rayon, depart.z);
  // Course possible quand le zoom passe d'un bout à l'autre de [1, 2] : la distance double ou se divise par deux.
  const possible = ordre.sens === 'avant'
    ? rayon - Math.max(DISTANCE_SURE, Math.sqrt(Math.max(0, (loin / 2) ** 2 - depart.z ** 2)))
    : Math.sqrt(4 * loin ** 2 - depart.z ** 2) - rayon;
  if (possible < COURSE_MIN) return { erreur: 'Je suis trop près de l’objectif' };

  const course = Math.min(ordre.metres, possible);
  const cap = tourComplet(Math.atan2(cible.x - depart.x, cible.y - depart.y) / RAD);
  const signe = ordre.sens === 'avant' ? 1 : -1;
  const arrivee = { ...decaler(depart, cap, signe * course), cap };
  return {
    mouvement: travelling(ordre, depart, arrivee, cible, lente, vmax),
    arrivee,
    demandee: decaler(depart, cap, signe * ordre.metres),
    reduite: course < ordre.metres ? course : null,
  };
}

export function preparer(ordre, depart, cible, { vmax, vitesseMax, lente, hauteurMax }) {
  const allerA = (arrivee) => ({ mouvement: rejoindre(depart, arrivee, vmax), arrivee });
  switch (ordre.type) {
    case 'decoller':
      return allerA({ ...depart, z: Math.min(HAUTEUR_DECOLLAGE, hauteurMax) });
    case 'atterrir':
      return { mouvement: atterrir(depart), arrivee: { ...depart, z: 0 } };
    case 'altitude':
      return allerA({ ...depart, z: ordre.metres });
    case 'monter':
      return allerA({ ...depart, z: depart.z + ordre.metres });
    case 'descendre':
      return allerA({ ...depart, z: depart.z - ordre.metres });
    case 'avancer': case 'reculer': case 'gauche': case 'droite':
      return allerA(decaler(depart, depart.cap + DIRECTIONS[ordre.type], ordre.metres));
    case 'tourner': {
      const cap = tourComplet(depart.cap + (ordre.sens === 'gauche' ? -ordre.degres : ordre.degres));
      return { mouvement: tourner(ordre, lente), arrivee: { ...depart, cap } };
    }
    case 'camera': {
      const nacelle = borner(ordre.angle ?? depart.nacelle + ordre.degres, -90, 0);
      return { mouvement: incliner(depart, nacelle, lente), arrivee: { ...depart, nacelle } };
    }
    case 'retour': {
      const z = Math.max(depart.z, Math.min(HAUTEUR_RETOUR, hauteurMax));
      return { mouvement: revenir(depart, z, vmax), arrivee: { ...depart, x: 0, y: 0, z } };
    }
    case 'orbite': {
      const p = polaire(depart, cible);
      const rayon = Math.max(DISTANCE_SURE, p.rayon);
      const angle = (p.angle + (ordre.sens === 'gauche' ? -360 : 360) * ordre.tours) * RAD;
      const arrivee = {
        ...depart,
        x: cible.x + rayon * Math.cos(angle),
        y: cible.y + rayon * Math.sin(angle),
        cap: tourComplet(-90 - angle / RAD),
      };
      return { mouvement: orbiter(ordre, depart, rayon, { vmax, vitesseMax }), arrivee };
    }
    case 'suivre': {
      const distance = Math.max(DISTANCE_SUIVI, polaire(depart, cible).rayon);
      return { mouvement: suivre(depart, distance, { vmax, vitesseMax }), arrivee: depart };
    }
    case 'travelling':
      return preparerTravelling(ordre, depart, cible, lente, vmax);
    default:
      return { erreur: 'Je ne connais pas cet ordre' };
  }
}
