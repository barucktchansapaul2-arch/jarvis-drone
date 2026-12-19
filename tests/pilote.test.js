import test from 'node:test';
import assert from 'node:assert/strict';
import { Banc, enVol, o, DT, proche, norme, estArret, ecartAngle, capVers, distanceSol } from './outils.js';

const NON_FINIS = [NaN, Infinity, -Infinity];
const CHAMPS = ['x', 'y', 'z', 'cap', 'nacelle', 'zoom', 'vx', 'vy', 'vz', 'batterie'];
const objectif = { x: 0, y: 20 };

// Angle total parcouru autour d'un point (positif : sens antihoraire vu du dessus)
function compteurAngle(b, centre) {
  const angle = () => (Math.atan2(b.drone.y - centre.y, b.drone.x - centre.x) * 180) / Math.PI;
  let avant = angle();
  const c = { total: 0 };
  c.suivre = () => {
    const a = angle();
    c.total += ecartAngle(a, avant);
    avant = a;
  };
  return c;
}

// --- Stop et continuer ---

test('P-01 (sécurité) stop demande une vitesse nulle dans le même appel', () => {
  const b = enVol();
  b.accepter(o.avancer(40));
  b.pendant(5);
  assert.ok(b.vitesse > 2, 'le drone doit être lancé');
  b.stopper();
  assert.equal(b.etat.mode, 'attente');
});

function lance(b, ordre, secondes) {
  b.accepter(ordre);
  b.pendant(secondes);
  return b;
}
const EN_COURS = {
  décollage: () => lance(new Banc(), o.decoller, 1),
  orbite: () => lance(enVol({ y: 10, cible: objectif }), o.orbite(), 8),
  suivi: () => lance(enVol({ y: 10, cible: { ...objectif, vy: 2 } }), o.suivre, 8),
  travelling: () => {
    const b = lance(enVol({ z: 2, cible: { x: 0, y: 30 } }), o.travelling('avant', 10), 0);
    b.jusqua(() => b.drone.y > 2, 40, 'travelling lancé');
    return b;
  },
  retour: () => lance(enVol({ y: 40 }), o.retour, 6),
  atterrissage: () => lance(enVol(), o.atterrir, 2),
  rotation: () => lance(enVol(), o.tourner(360), 1),
  'inclinaison de la caméra': () => lance(enVol(), o.viser(-90), 1),
};
for (const [nom, preparer] of Object.entries(EN_COURS)) {
  test(`P-02 (sécurité) stop pendant : ${nom}`, () => {
    const b = preparer();
    assert.ok(!estArret(b.dernierEnvoi), 'un mouvement doit être en cours avant le stop');
    b.stopper();
    const { cap, nacelle, zoom } = b.drone;
    b.pendant(3);
    assert.ok(b.vitesse < 0.01, `vitesse ${b.vitesse}`);
    assert.equal(b.etat.mode, 'attente');
    proche(ecartAngle(b.drone.cap, cap), 0, 0.1, 'écart de cap');
    proche(b.drone.nacelle, nacelle, 0.1, 'nacelle');
    proche(b.drone.zoom, zoom, 0.01, 'zoom');
  });
}

test('P-03 (sécurité) stop toujours accepté : batterie, contact, NaN, au sol', () => {
  const batterie = lance(enVol(), o.avancer(40), 3);
  batterie.lien.truquage = { batterie: 10 };
  batterie.pendant(1);
  batterie.stopper();

  const contact = enVol();
  contact.accepter(o.avancer(40));
  contact.contact = false;
  contact.pendant(2);
  contact.stopper();

  const invalide = lance(enVol(), o.avancer(40), 3);
  invalide.lien.truquage = { x: NaN, vy: NaN, batterie: NaN };
  invalide.stopper();

  const sol = new Banc();
  sol.accepter(o.stop);
  sol.pendant(2);
  assert.equal(sol.drone.moteurs, false);
  assert.equal(sol.drone.z, 0);
  assert.equal(sol.etat.mode, 'sol');
});

test('P-04 (sécurité) une suite contenant stop vaut stop immédiat', () => {
  const b = lance(enVol(), o.avancer(40), 4);
  b.stopper(o.monter(5), o.stop, o.avancer(5));
  const { z } = b.drone;
  b.verifierImmobile(5);
  proche(b.drone.z, z, 0.3, 'z');
});

test('P-05 (sécurité) continuer fait seulement ce qui restait', () => {
  const b = enVol();
  b.accepter(o.avancer(20));
  b.jusqua(() => b.drone.y >= 8, 20, 'y = 8');
  b.stopper();
  b.pendant(3);
  b.accepter(o.continuer);
  b.finir(40, () => assert.ok(b.drone.y <= 20.3, `dépassement : y = ${b.drone.y}`));
  b.verifierPosition(0, 20, 10);
});

test('P-06 continuer reprend aussi la file gardée', () => {
  const b = enVol();
  b.accepter(o.avancer(10), o.monter(5));
  b.jusqua(() => b.drone.y >= 4, 20, 'y = 4');
  b.stopper();
  assert.ok(b.etat.file.some((ordre) => ordre.type === 'monter'), 'la file doit être gardée');
  b.pendant(3);
  b.accepter(o.continuer);
  b.finir(40);
  b.verifierPosition(0, 10, 15);
});

test('P-07 (sécurité) rien ne repart seul après stop', () => {
  const b = enVol();
  b.accepter(o.avancer(40), o.monter(5));
  b.pendant(5);
  b.stopper();
  b.verifierImmobile(10);
  assert.equal(b.etat.mode, 'attente');
});

test('P-08 continuer refusé quand il n’y a rien à reprendre', () => {
  const b = enVol();
  b.refuser(o.continuer);
  b.accepter(o.avancer(15));
  b.pendant(3);
  b.refuser(o.continuer); // aucun stop : le mouvement en cours n'est pas touché
  b.finir(40);
  b.verifierPosition(0, 15, 10);

  b.accepter(o.avancer(10));
  b.pendant(2);
  b.stopper();
  b.pendant(3);
  b.accepter(o.continuer);
  b.finir(40);
  b.refuser(o.continuer);
  b.verifierImmobile(3);
  b.verifierPosition(0, 25, 10, 0.6); // deux arrivées à ± 0,3
});

test('P-08 bis (I22) deux stops gardent la file, un nouveau stop rouvre continuer', () => {
  const b = lance(enVol(), o.avancer(30), 3);
  b.stopper();
  b.stopper();
  b.pendant(3);
  b.accepter(o.continuer);
  b.pendant(3);
  b.stopper();
  b.pendant(3);
  b.refuser(o.continuer, o.monter(5));
  b.accepter(o.continuer);
  b.finir(60);
  b.verifierPosition(0, 30, 10);
});

// --- Limites et suites ---

test('P-09 (sécurité) hauteur maximale', () => {
  const b = enVol();
  assert.match(b.refuser(o.altitude(60.1)).message, /60/);
  assert.match(b.refuser(o.monter(51)).message, /60/);
  b.verifierImmobile(2);
});

test('P-10 (sécurité) hauteur minimale', () => {
  const b = enVol();
  assert.match(b.refuser(o.altitude(1.9)).message, /\b2\b/);
  assert.match(b.refuser(o.descendre(9)).message, /\b2\b/);
  b.verifierImmobile(2);
});

test('P-11 (sécurité) distance maximale dans les quatre directions', () => {
  const b = enVol();
  for (const type of ['avancer', 'reculer', 'gauche', 'droite'])
    assert.match(b.refuser(o[type](101)).message, /100/, type);
  b.verifierImmobile(2);
});

test('P-12 (sécurité) aller exactement à la limite sans la franchir', () => {
  const b = enVol();
  const borner = () => {
    assert.ok(b.drone.z <= 60.01, `z = ${b.drone.z}`);
    assert.ok(distanceSol(b.drone) <= 100.01, `distance = ${distanceSol(b.drone)}`);
  };
  b.accepter(o.altitude(60));
  b.finir(60, borner);
  proche(b.drone.z, 60, 0.3, 'z');
  b.accepter(o.avancer(100));
  b.finir(90, borner);
  b.verifierPosition(0, 100, 60);
});

test('P-13 (sécurité) hauteurMax plafonnée à 120', () => {
  const b = enVol({ limites: { hauteurMax: 500 } });
  assert.match(b.refuser(o.altitude(121)).message, /120/);
  b.accepter(o.altitude(120));
});

test('P-14 (sécurité) un seul ordre hors limite refuse toute la suite', () => {
  const b = enVol();
  b.refuser(o.avancer(5), o.altitude(200), o.reculer(5));
  b.verifierImmobile(3);
  b.verifierPosition(0, 0, 10);
  assert.deepEqual(b.etat.file, []);
});

test('P-15 (sécurité) limites vérifiées sur la position projetée', () => {
  const b = enVol();
  assert.match(b.refuser(o.monter(30), o.monter(30)).message, /60/);
  assert.match(b.refuser(o.tourner(90), o.avancer(60), o.avancer(60)).message, /100/);
  b.accepter(o.avancer(60), o.reculer(60), o.avancer(60)); // jamais au-delà de 60 m
});

test('P-16 (sécurité) ordres mal formés refusés sans exception', () => {
  const b = enVol({ cible: objectif });
  for (const metres of [NaN, Infinity, -5, 0, undefined])
    for (const type of ['avancer', 'monter', 'altitude']) b.refuser({ type, metres, vitesse: 'normale' });
  b.refuser(o.tourner(NaN));
  b.refuser(o.orbite(NaN));
  b.refuser(o.orbite(0));
  b.refuser(o.travelling('avant', NaN));
  b.refuser(o.incliner(NaN));
  b.refuser(o.viser(Infinity));
  b.refuser({ type: 'camera', vitesse: 'normale' });
  b.refuser({ type: 'looping' });
  b.refuser({ type: 'constructor' });
  b.refuser(null);
  for (const suite of [[], null, undefined]) b.refuserBrut(suite);
  b.verifierImmobile(2);
});

test('P-17 (sécurité) une orbite s’arrête à la limite de distance', () => {
  const b = enVol({ y: 88, cible: { x: 0, y: 95 } });
  const borner = () => assert.ok(distanceSol(b.drone) <= 100.01, `distance ${distanceSol(b.drone)}`);
  b.accepter(o.orbite(), o.monter(5));
  b.jusqua(() => b.etat.mode === 'attente', 90, 'arrêt à la limite', borner);
  assert.match(b.etat.message, /100/);
  b.pendant(10, borner);
  assert.equal(b.etat.mode, 'attente', 'la file ne doit pas s’enchaîner seule');
  proche(b.drone.z, 10, 0.3, 'z');
});

test('P-18 (sécurité) un suivi s’arrête à la limite de distance', () => {
  const b = enVol({ y: 80, cible: { x: 0, y: 90, vy: 3 } });
  b.accepter(o.suivre);
  b.pendant(30, () => assert.ok(distanceSol(b.drone) <= 100.01, `distance ${distanceSol(b.drone)}`));
  assert.ok(b.drone.y > 90, 'le drone doit suivre jusque près de la limite');
  assert.equal(b.etat.mode, 'attente');
  assert.match(b.etat.message, /100/);
  assert.ok(b.vitesse < 0.01);
});

test('P-19 (sécurité) vitesse jamais au-dessus de vitesseMax', () => {
  const verifier = (b) => () => {
    const v = b.dernierEnvoi;
    assert.ok(b.vitesse <= 4.01, `vitesse ${b.vitesse}`);
    assert.ok(norme(v.vx ?? 0, v.vy ?? 0, v.vz ?? 0) <= 4.01, `demande ${JSON.stringify(v)}`);
  };
  const suivi = enVol({ y: 10, cible: { x: 0, y: 20, vy: 8 } });
  suivi.accepter(o.suivre);
  suivi.pendant(10, verifier(suivi));
  assert.ok(suivi.vitesse > 3, 'le suivi doit utiliser la vitesse permise');
  const b = enVol();
  b.accepter(o.avancer(40));
  b.finir(40, verifier(b));
  b.accepter(o.retour);
  b.finir(60, verifier(b));
});

test('P-20 (sécurité) limites invalides remplacées par les valeurs par défaut', () => {
  const b = enVol({ limites: { hauteurMax: NaN, distanceMax: Infinity, vitesseMax: -1 } });
  assert.match(b.refuser(o.altitude(61)).message, /60/);
  assert.match(b.refuser(o.avancer(101)).message, /100/);
  b.accepter(o.avancer(20));
  b.finir(40, () => assert.ok(b.vitesse <= 4.01, `vitesse ${b.vitesse}`));
  b.verifierPosition(0, 20, 10);
});

// --- Contact, batterie, valeurs invalides ---

// Avance de 40 m interrompue par 1,2 s sans contact
function contactPerdu() {
  const b = lance(enVol(), o.avancer(40), 4);
  b.contact = false;
  b.pendant(0.9, undefined, 0.1);
  assert.ok(!estArret(b.dernierEnvoi), 'pas d’arrêt avant 1 s');
  const { message } = b.etat;
  b.pendant(0.3, undefined, 0.1);
  return { b, message };
}

test('P-21 (sécurité) contact perdu plus de 1 s : arrêt sur place', () => {
  const { b, message } = contactPerdu();
  b.verifierArret();
  assert.equal(b.etat.mode, 'attente');
  assert.ok(b.etat.message);
  assert.notEqual(b.etat.message, message, 'la perte de contact doit être annoncée');
});

test('P-21 bis (I32) seule une absence continue compte, et seul true vaut contact', () => {
  const b = lance(enVol(), o.avancer(60), 3);
  for (let i = 0; i < 3; i++) {
    b.contact = false;
    b.pendant(0.8, () => assert.ok(!estArret(b.dernierEnvoi)), 0.1);
    b.contact = true;
    b.pendant(0.1, undefined, 0.1);
  }
  assert.equal(b.etat.mode, 'mouvement');
  b.contact = undefined;
  b.pendant(1.2, undefined, 0.1);
  b.verifierArret();
});

test('P-22 (sécurité) contact rétabli : pas de reprise seule, continuer termine', () => {
  const { b } = contactPerdu();
  b.refuser(o.avancer(5));
  b.pendant(1);
  b.contact = true;
  b.verifierImmobile(5);
  assert.equal(b.etat.mode, 'attente');
  b.accepter(o.continuer);
  b.finir(40);
  b.verifierPosition(0, 40, 10);
});

test('P-23 (sécurité) seuils de batterie 25 % et 15 %', () => {
  const b = enVol();
  b.accepter(o.avancer(60));
  b.lien.truquage = { batterie: 25.1 };
  b.pendant(2);
  assert.doesNotMatch(b.etat.message ?? '', /batterie/i);
  b.lien.truquage = { batterie: 25 };
  b.pas();
  assert.match(b.etat.message, /batterie/i);
  b.lien.truquage = { batterie: 15.1 };
  b.pendant(2);
  assert.equal(b.etat.mode, 'mouvement');
  assert.ok(b.vitesse > 2, 'l’avance doit continuer');
  b.lien.truquage = { batterie: 15 };
  b.pas();
  assert.equal(b.etat.mode, 'retour');
});

// Retour automatique en cours, loin du décollage
function retourBatterie(y = 40) {
  const b = enVol({ y });
  b.accepter(o.monter(20), o.avancer(5));
  b.pendant(2);
  b.lien.truquage = { batterie: 15 };
  b.pas();
  assert.equal(b.etat.mode, 'retour');
  return b;
}

test('P-24 (corrigé, sécurité) batterie critique : ordres refusés, le drone rentre et atterrit seul', () => {
  const b = retourBatterie();
  for (const ordre of [o.avancer(5), o.altitude(20), o.retour, o.continuer, o.suivre, o.incliner(-20)])
    b.refuser(ordre);
  assert.deepEqual(b.etat.file, [], 'le retour automatique vide la file');
  let descenteVue = false;
  b.jusqua(() => b.etat.mode === 'sol', 120, 'atterrissage automatique', () => {
    if (b.etat.mode !== 'atterrissage') return;
    descenteVue = true;
    assert.ok(distanceSol(b.drone) <= 0.5, `atterrissage à ${distanceSol(b.drone)} m du décollage`);
  });
  assert.ok(descenteVue, 'mode atterrissage attendu');
  assert.equal(b.drone.moteurs, false);
  assert.ok(distanceSol(b.drone) <= 0.3);
  assert.ok(b.lien.coupures.every((z) => z <= 0.3));
});

test('P-25 (sécurité) stop pendant le retour batterie : pas de relance, atterrir accepté', () => {
  const b = retourBatterie();
  b.pendant(5);
  b.stopper();
  b.verifierImmobile(10);
  assert.equal(b.etat.mode, 'attente');
  b.refuser(o.continuer);
  b.refuser(o.avancer(5));
  const ici = b.drone;
  b.accepter(o.atterrir);
  b.jusqua(() => b.etat.mode === 'sol', 60, 'atterrissage', () => assert.notEqual(b.etat.mode, 'retour'));
  assert.equal(b.drone.moteurs, false);
  assert.ok(distanceSol(b.drone, ici) <= 0.3, 'atterrissage sur place');
});

test('P-25 bis (I33) la batterie à 15 % n’interrompt pas un atterrissage', () => {
  const b = lance(enVol({ y: 20 }), o.atterrir, 2);
  b.lien.truquage = { batterie: 15 };
  b.jusqua(() => b.etat.mode === 'sol', 60, 'atterrissage', () => assert.notEqual(b.etat.mode, 'retour'));
  proche(b.drone.y, 20, 0.5, 'y');
});

test('P-26 (sécurité) pas de décollage avec une batterie critique', () => {
  const b = new Banc();
  b.lien.truquage = { batterie: 15 };
  b.pendant(1);
  b.refuser(o.decoller);
  b.refuser(o.altitude(10));
  b.pendant(2);
  assert.equal(b.drone.moteurs, false);
  assert.equal(b.etat.mode, 'sol');
});

test('P-27 (sécurité) batterie critique sans contact : arrêt, puis retour au rétablissement', () => {
  const b = enVol({ y: 30 });
  b.accepter(o.avancer(30));
  b.contact = false;
  b.pendant(2);
  b.lien.truquage = { batterie: 15 };
  b.pendant(4, () => b.verifierArret('pas de retour sans contact'));
  b.contact = true;
  b.pas();
  b.pas();
  assert.equal(b.etat.mode, 'retour');
  b.pendant(3);
  b.contact = false; // nouvelle coupure pendant le retour : arrêt puis reprise
  b.pendant(1.5);
  b.verifierArret();
  b.contact = true;
  b.jusqua(() => b.etat.mode === 'sol', 120, 'retour puis atterrissage');
  assert.ok(distanceSol(b.drone) <= 0.3);
});

for (const champ of CHAMPS) {
  test(`P-28 (sécurité) ${champ} non fini venu du lien : arrêt au même tick`, () => {
    for (const valeur of NON_FINIS) {
      const b = lance(enVol(), o.avancer(40), 3);
      b.lien.truquage = { [champ]: valeur };
      b.pas();
      b.verifierArret(`${champ} = ${valeur}`);
      assert.ok(b.etat.message);
      b.refuser(o.avancer(5));
      b.lien.truquage = {};
      b.verifierImmobile(5);
      assert.equal(b.etat.mode, 'attente');
      b.accepter(o.continuer);
    }
  });
}

for (const [nom, ordre] of [['suivi', o.suivre], ['orbite', o.orbite()], ['avance', o.avancer(40)]]) {
  test(`P-29 (sécurité) cible non finie pendant : ${nom}`, () => {
    for (const champ of ['x', 'y', 'vx', 'vy']) {
      for (const valeur of [NaN, Infinity]) {
        const b = lance(enVol({ y: 10, cible: { x: 0, y: 20, vy: 1 } }), ordre, 4);
        assert.ok(!estArret(b.dernierEnvoi), 'mouvement en cours');
        b.truquageCible = { [champ]: valeur };
        b.pas();
        b.verifierArret(`cible.${champ} = ${valeur}`);
        b.truquageCible = null;
        b.verifierImmobile(3);
      }
    }
  });
}

// --- Décollage, déplacements, rotations ---

test('P-30 décollage : seul, par altitude, et suivi d’une avance', () => {
  const a = new Banc();
  assert.equal(a.etat.mode, 'sol');
  a.accepter(o.decoller);
  a.pas();
  assert.equal(a.etat.mode, 'decollage');
  a.jusqua(() => a.etat.mode === 'attente', 10, 'fin du décollage');
  a.pendant(1);
  a.verifierPosition(0, 0, 2);
  a.refuser(o.decoller); // déjà en vol (I19)

  const h = new Banc();
  h.accepter(o.altitude(25));
  h.finir(60);
  h.verifierPosition(0, 0, 25);

  const c = new Banc();
  c.accepter(o.decoller, o.avancer(10));
  c.finir(40);
  c.verifierPosition(0, 10, 2);
});

test('P-31 (sécurité) au sol, les mouvements sont refusés', () => {
  const b = new Banc();
  b.cocher(objectif);
  for (const ordre of [o.avancer(5), o.monter(5), o.tourner(90), o.orbite(), o.retour])
    assert.match(b.refuser(ordre).message, /d[ée]colle/i, ordre.type);
  b.refuser(o.atterrir);
  b.pendant(2);
  assert.equal(b.drone.moteurs, false);
  assert.equal(b.drone.z, 0);
});

for (const [cap, type, axe, signe] of [
  [0, 'avancer', 'y', 1], [0, 'reculer', 'y', -1], [0, 'gauche', 'x', -1], [0, 'droite', 'x', 1],
  [90, 'avancer', 'x', 1], [90, 'gauche', 'y', 1],
]) {
  test(`P-32 ${type} de 10 m au cap ${cap} : direction, précision, dépassement`, () => {
    const b = enVol();
    if (cap) {
      b.accepter(o.tourner(cap));
      b.finir(60);
    }
    b.accepter(o[type](10));
    const t = b.finir(40, () =>
      assert.ok(b.drone[axe] * signe <= 10.3, 'dépassement de plus de 0,3 m'));
    assert.ok(t < 15, `durée ${t} s`);
    const autre = axe === 'x' ? 'y' : 'x';
    proche(b.drone[axe], 10 * signe, 0.3, axe);
    proche(b.drone[autre], 0, 0.4, autre); // 2° d'écart de cap permis = 0,35 m à 10 m
    proche(b.drone.z, 10, 0.3, 'z');
  });
}

test('P-33 vitesse lente', () => {
  const b = enVol();
  b.accepter(o.avancer(20, 'lente'));
  b.finir(60, () => assert.ok(b.vitesse <= 1.21, `vitesse ${b.vitesse}`));
  b.verifierPosition(0, 20, 10);
});

for (const [degres, sens, capFinal] of [[90, 'droite', 90], [90, 'gauche', 270], [360, 'droite', 0]]) {
  test(`P-34 tourner de ${degres} degrés à ${sens}`, () => {
    const b = enVol();
    let total = 0;
    let avant = b.drone.cap;
    b.accepter(o.tourner(degres, sens));
    b.finir(90, () => {
      total += ecartAngle(b.drone.cap, avant);
      avant = b.drone.cap;
    });
    proche(total, sens === 'droite' ? degres : -degres, 2, 'rotation totale');
    proche(ecartAngle(b.drone.cap, capFinal), 0, 2, 'écart de cap');
    b.verifierPosition(0, 0, 10);
  });
}

test('P-35 une nouvelle suite remplace celle en cours', () => {
  const b = lance(enVol(), o.avancer(40), 4);
  b.accepter(o.monter(5));
  b.finir(40);
  proche(b.drone.z, 15, 0.3, 'z');
  assert.ok(b.drone.y < 20, `l’avance doit être abandonnée, y = ${b.drone.y}`);
  b.refuser(o.continuer);
});

test('P-36 (sécurité) un refus ne dérange pas le mouvement en cours', () => {
  const b = lance(enVol(), o.avancer(40), 4);
  b.refuser(o.altitude(200));
  b.finir(40);
  b.verifierPosition(0, 40, 10);
});

// --- Objectif ---

test('P-37 sans objectif : orbite, travelling et suivi refusés', () => {
  const b = enVol();
  const ordres = [o.orbite(), o.travelling('avant', 10), o.suivre];
  for (const ordre of ordres) assert.match(b.refuser(ordre).message, /objectif/i);
  b.cocher(objectif);
  b.pilote.definirCible(false); // position connue mais plus rien de coché
  b.pas();
  for (const ordre of ordres) assert.match(b.refuser(ordre).message, /objectif/i);
  b.pilote.definirCible(true); // coché mais position inconnue (I25)
  b.cible = null;
  b.pas();
  for (const ordre of ordres) b.refuser(ordre);
});

for (const [sens, signe] of [['droite', 1], ['gauche', -1]]) {
  test(`P-38 orbite d’un tour à ${sens}`, () => {
    const b = enVol({ y: 10, cible: objectif });
    const depart = b.drone;
    const angle = compteurAngle(b, objectif);
    b.accepter(o.orbite(1, sens));
    b.jusqua(() => Math.abs(angle.total) >= 30, 40, 'orbite lancée', angle.suivre);
    assert.equal(Math.sign(b.drone.x), signe, 'côté de départ');
    b.finir(120, () => {
      angle.suivre();
      const d = b.drone;
      proche(distanceSol(d, objectif), 10, 0.5, 'rayon');
      proche(d.z, 10, 0.3, 'z');
      proche(ecartAngle(d.cap, capVers(d, objectif)), 0, 2, 'écart de cap vers l’objectif');
      proche(d.nacelle, -45, 2, 'nacelle');
    });
    proche(angle.total, 360 * signe, 5, 'angle parcouru');
    assert.ok(distanceSol(b.drone, depart) <= 0.5, 'retour au point de départ');
  });
}

test('P-39 (sécurité) orbite trop proche : rayon porté à 5 m', () => {
  const centre = { x: 0, y: 13 };
  const b = enVol({ y: 10, cible: centre });
  const angle = compteurAngle(b, centre);
  const rayonDepart = distanceSol(b.drone, centre);
  b.accepter(o.orbite());
  b.finir(120, () => {
    angle.suivre();
    assert.ok(distanceSol(b.drone, centre) >= rayonDepart - 0.3, 'le drone ne doit pas s’approcher');
  });
  proche(distanceSol(b.drone, centre), 5, 0.5, 'rayon final');
  assert.ok(Math.abs(angle.total) >= 350, `tour incomplet : ${angle.total} degrés`);
});

test('P-40 travelling avant : zoom préparé puis taille de l’objectif constante', () => {
  const centre = { x: 0, y: 30 };
  const b = enVol({ z: 2, cible: centre });
  const zoomBorne = () => assert.ok(b.drone.zoom >= 1 && b.drone.zoom <= 2, `zoom ${b.drone.zoom}`);
  const rapport = () => b.drone.zoom / distanceSol(b.drone, centre);
  b.accepter(o.travelling('avant', 10));
  b.jusqua(() => b.drone.y > 0.3, 40, 'départ du travelling', zoomBorne);
  assert.ok(b.drone.zoom >= 1.45, `zoom non préparé : ${b.drone.zoom}`);
  const reference = rapport();
  b.finir(60, () => {
    proche(rapport() / reference, 1, 0.05, 'taille à l’image');
    zoomBorne();
  });
  b.verifierPosition(0, 10, 2);
});

test('P-41 travelling arrière trop long : course réduite et annoncée', () => {
  const b = enVol({ y: 10, z: 2, cible: objectif });
  const depart = b.drone.y;
  const { message } = b.accepter(o.travelling('arriere', 20));
  assert.match(message, /r[ée]dui/i, 'le message doit dire que la course est réduite');
  b.finir(60);
  proche(depart - b.drone.y, 10, 0.6, 'course');
  proche(b.drone.zoom, 2, 0.05, 'zoom');
});

test('P-42 suivi : derrière l’objectif, à la distance de l’ordre', () => {
  const b = enVol({ y: 10, cible: { x: 0, y: 20, vy: 1.5 } });
  b.accepter(o.suivre);
  b.pendant(20);
  assert.equal(b.etat.mode, 'mouvement');
  assert.ok(b.drone.y < b.cible.y, 'le drone doit être derrière');
  proche(distanceSol(b.drone, b.cible), 10, 1, 'distance');
  proche(ecartAngle(b.drone.cap, 0), 0, 2, 'écart de cap');
  proche(b.drone.nacelle, -45, 4, 'nacelle');
});

test('P-42 bis (I28) suivi trop proche : le drone s’écarte à 6 m', () => {
  const b = enVol({ y: 10, cible: { x: 0, y: 13 } });
  b.accepter(o.suivre);
  b.pendant(20);
  proche(distanceSol(b.drone, b.cible), 6, 0.6, 'distance');
});

for (const [nom, ordre] of [
  ['suivi', o.suivre], ['orbite', o.orbite(3)], ['travelling', o.travelling('avant', 8, 'lente')],
]) {
  test(`P-43 (sécurité) objectif perdu plus de 1 s pendant : ${nom}`, () => {
    const b = enVol({ y: 10, cible: { x: 0, y: 30, vy: nom === 'suivi' ? 1.5 : 0 } });
    lance(b, ordre, 4);
    const { cible } = b;
    b.cible = null;
    b.pendant(0.9, undefined, 0.1);
    assert.equal(b.etat.mode, 'mouvement', 'pas d’arrêt avant 1 s');
    const { message } = b.etat;
    b.pendant(0.3, undefined, 0.1);
    b.verifierArret();
    assert.equal(b.etat.mode, 'attente');
    assert.ok(b.etat.message);
    assert.notEqual(b.etat.message, message, 'la perte doit être annoncée');
    b.cible = cible;
    b.verifierImmobile(5);
    assert.equal(b.etat.mode, 'attente');
    b.accepter(o.continuer);
  });
}

// --- Retour et atterrissage ---

test('P-44 retour demandé : monte à 15 m, revient, puis la file continue', () => {
  const b = enVol({ x: 30, y: 40, z: 5 });
  const depart = b.drone;
  b.accepter(o.retour, o.monter(5));
  let passage = false;
  b.finir(120, () => {
    const d = b.drone;
    assert.equal(d.moteurs, true);
    if (distanceSol(d, depart) > 0.5) assert.ok(d.z >= 14.7, `trajet horizontal à z = ${d.z}`);
    if (distanceSol(d) <= 0.3 && Math.abs(d.z - 15) <= 0.3) passage = true;
  });
  assert.ok(passage, 'passage au-dessus du décollage à 15 m');
  b.verifierPosition(0, 0, 20);
});

test('P-44 bis retour demandé seul : attend au-dessus du décollage sans atterrir', () => {
  const b = enVol({ y: 20 });
  b.accepter(o.retour);
  b.pas();
  assert.equal(b.etat.mode, 'retour');
  b.finir(60);
  b.verifierImmobile(10);
  b.verifierPosition(0, 0, 15);
  assert.equal(b.etat.mode, 'attente');
});

test('P-45 (sécurité) atterrissage doux et moteurs coupés au sol', () => {
  const b = enVol();
  b.accepter(o.atterrir);
  b.pas();
  assert.equal(b.etat.mode, 'atterrissage');
  b.jusqua(() => b.etat.mode === 'sol', 60, 'atterrissage', () => {
    if (b.drone.z < 3) assert.ok(b.drone.vz >= -0.51, `vz = ${b.drone.vz} à z = ${b.drone.z}`);
  });
  assert.equal(b.drone.moteurs, false);
  assert.ok(b.lien.coupures.length >= 1);
  assert.ok(b.lien.coupures.every((z) => z <= 0.3), `coupures à ${b.lien.coupures} m`);
  b.verifierPosition(0, 0, 0);
});

test('P-46 (sécurité) suites impossibles refusées', () => {
  const b = enVol({ cible: objectif });
  b.refuser(o.suivre, o.monter(5));
  b.refuser(o.atterrir, o.avancer(5));
  b.verifierImmobile(2);
});

test('P-47 (corrigé) etat() pendant une suite : file, progression et reste en mètres', () => {
  const b = enVol();
  assert.equal(b.etat.ordre, null);
  assert.equal(b.etat.reste, null);
  assert.deepEqual(b.etat.file, []);
  b.accepter(o.avancer(10), o.monter(5));
  b.pas();
  assert.equal(b.etat.mode, 'mouvement');
  assert.equal(b.etat.ordre.type, 'avancer');
  assert.deepEqual(b.etat.file, [o.monter(5)]);
  proche(b.etat.reste, 10, 0.3, 'reste au départ');
  const vus = [];
  let precedente = 0;
  b.finir(60, () => {
    const { ordre, progression, reste, file } = b.etat;
    if (!ordre) return;
    if (vus.at(-1) !== ordre.type) {
      vus.push(ordre.type);
      precedente = 0;
    }
    assert.ok(progression >= 0 && progression <= 1, `progression ${progression}`);
    assert.ok(progression >= precedente - 0.01, 'la progression recule');
    precedente = progression;
    const avance = ordre.type === 'avancer';
    const aFaire = avance ? 10 - b.drone.y : 15 - b.drone.z;
    assert.ok(Number.isFinite(reste) && reste >= 0, `reste ${reste}`);
    proche(reste, Math.max(0, aFaire), 0.6, 'reste');
    assert.equal(file.length, avance ? 1 : 0);
  });
  assert.deepEqual(vus, ['avancer', 'monter']);
  assert.equal(b.etat.reste, null);
});

test('P-48 retour avec une hauteurMax de moins de 15 m', () => {
  const b = enVol({ y: 20, z: 5, limites: { hauteurMax: 10 } });
  b.accepter(o.retour);
  b.finir(60, () => assert.ok(b.drone.z <= 10.01, `z = ${b.drone.z}`));
  b.verifierPosition(0, 0, 10);
});

// --- Ajouts : décisions après le plan ---

test('P-49 (ajout) reste en degrés pour tourner, orbite et camera', () => {
  for (const [ordre, degres] of [
    [o.tourner(90), 90], [o.viser(-60), 60], [o.incliner(-20), 20], [o.orbite(2), 720],
  ]) {
    const b = enVol({ y: 10, cible: objectif });
    b.accepter(ordre);
    b.pas();
    assert.equal(b.etat.ordre.type, ordre.type);
    proche(b.etat.reste, degres, 5, `reste de ${ordre.type}`);
    let avant = b.etat.reste;
    b.finir(240, () => {
      if (!b.etat.ordre) return;
      assert.ok(b.etat.reste >= 0 && b.etat.reste <= avant + 1, 'le reste doit diminuer');
      avant = b.etat.reste;
    });
    assert.equal(b.etat.reste, null);
  }
});

test('P-50 (ajout, I31, sécurité) travelling au-delà de distanceMax refusé', () => {
  const b = enVol({ y: 90, cible: { x: 0, y: 80 } }); // recule vers le nord, jusqu'à 110 m
  assert.match(b.refuser(o.travelling('arriere', 20)).message, /100/);
});

test('P-51 (ajout) continuer une orbite termine le tour sans en refaire un', () => {
  const b = enVol({ y: 10, cible: objectif });
  const angle = compteurAngle(b, objectif);
  b.accepter(o.orbite());
  b.jusqua(() => angle.total >= 120, 90, '120 degrés', angle.suivre);
  b.stopper();
  b.pendant(3, angle.suivre);
  b.accepter(o.continuer);
  b.finir(120, angle.suivre);
  proche(angle.total, 360, 10, 'angle total');
});

test('P-52 (ajout) caméra : angle relatif puis absolu, drone sur place', () => {
  const b = enVol();
  for (const [ordre, attendu] of [
    [o.incliner(-20), -20], [o.incliner(-20), -40], [o.incliner(10), -30], [o.viser(-90), -90], [o.viser(0), 0],
  ]) {
    b.accepter(ordre);
    b.finir(30, () => b.verifierPosition(0, 0, 10));
    proche(b.drone.nacelle, attendu, 1, 'nacelle');
  }
});

test('P-53 (ajout) caméra : nacelle bornée à [-90, 0]', () => {
  const b = enVol();
  const borne = () => assert.ok(b.drone.nacelle >= -90 && b.drone.nacelle <= 0);
  b.accepter(o.incliner(20)); // déjà à l'horizon : rien à faire, mais pas d'erreur
  b.finir(20, borne);
  proche(b.drone.nacelle, 0, 0.5, 'nacelle');
  for (let i = 0; i < 2; i++) {
    b.accepter(o.incliner(-60));
    b.finir(20, borne);
  }
  proche(b.drone.nacelle, -90, 0.5, 'nacelle');
});

for (const [vitesse, max] of [['normale', 30], ['lente', 10]]) {
  test(`P-54 (ajout) caméra : ${max} degrés par seconde au plus en vitesse ${vitesse}`, () => {
    const b = enVol();
    let avant = b.drone.nacelle;
    b.accepter(o.viser(-90, vitesse));
    const t = b.finir(60, () => {
      const { nacelle } = b.drone;
      assert.ok(Math.abs(nacelle - avant) <= max * DT + 1e-6, `${(nacelle - avant) / DT} degrés/s`);
      avant = nacelle;
    });
    assert.ok(t <= (90 / max) * 3, `trop lent : ${t} s`);
    proche(b.drone.nacelle, -90, 1, 'nacelle');
  });
}

test('P-55 (ajout) caméra : refusée au sol, acceptée après un décollage dans la suite', () => {
  const b = new Banc();
  b.refuser(o.incliner(-20));
  b.refuser(o.viser(-90));
  b.pendant(1);
  assert.equal(b.drone.moteurs, false);
  proche(b.drone.nacelle, 0, 0, 'nacelle');
  b.accepter(o.decoller, o.viser(-90));
  b.finir(40);
  proche(b.drone.nacelle, -90, 1, 'nacelle');
  b.verifierPosition(0, 0, 2);
});

test('P-56 (ajout) caméra : continuer termine l’angle relatif sans l’ajouter deux fois', () => {
  const b = enVol();
  b.accepter(o.incliner(-60));
  b.jusqua(() => b.drone.nacelle <= -25, 20, 'nacelle à -25');
  b.stopper();
  b.pendant(3);
  b.accepter(o.continuer);
  b.finir(20);
  proche(b.drone.nacelle, -60, 1, 'nacelle');
});

// Batterie à 5 % : atterrissage sur place dans tous les cas
function retourBatterieStoppe() {
  const b = retourBatterie();
  b.pendant(3);
  b.stopper();
  return b;
}
const CAS_5 = {
  'en attente': () => enVol({ y: 30 }),
  'en plein mouvement': () => lance(enVol(), o.avancer(60), 5),
  'pendant le retour automatique': () => { const b = retourBatterie(60); b.pendant(5); return b; },
  'après un stop': () => { const b = retourBatterieStoppe(); b.pendant(5); return b; },
  'sans contact': () => { const b = enVol({ y: 30 }); b.contact = false; b.pendant(3); return b; },
  'après un stop et sans contact': () => { const b = retourBatterieStoppe(); b.contact = false; b.pendant(5); return b; },
};
for (const [nom, preparer] of Object.entries(CAS_5)) {
  test(`P-57 (ajout, sécurité) batterie à 5 % ${nom} : atterrissage sur place`, () => {
    const b = preparer();
    const depart = b.drone;
    b.lien.truquage = { batterie: 5 };
    b.pas();
    b.pas();
    assert.equal(b.etat.mode, 'atterrissage');
    b.jusqua(() => b.etat.mode === 'sol', 90, 'atterrissage automatique', () => {
      if (b.drone.z < 3) assert.ok(b.drone.vz >= -0.51, `vz = ${b.drone.vz}`);
    });
    assert.equal(b.drone.moteurs, false);
    assert.ok(b.lien.coupures.every((z) => z <= 0.3));
    assert.ok(distanceSol(b.drone, depart) <= 6, 'sur place, au freinage près (5,4 m à 4 m/s)');
  });
}

test('P-58 (ajout, sécurité) à 5 %, un stop pendant la descente n’empêche pas d’atterrir', () => {
  const b = enVol();
  b.lien.truquage = { batterie: 5 };
  b.pendant(2);
  b.accepter(o.stop);
  b.jusqua(() => b.etat.mode === 'sol', 90, 'atterrissage automatique');
  assert.equal(b.drone.moteurs, false);
});

test('P-59 (ajout, sécurité) à 5,1 % après un stop, pas encore d’atterrissage', () => {
  const b = retourBatterieStoppe();
  b.lien.truquage = { batterie: 5.1 };
  b.verifierImmobile(5);
  assert.equal(b.etat.mode, 'attente');
});

test('P-60 (ajout, sécurité) vol complet, batterie simulée : le drone rentre et se pose seul', () => {
  const b = enVol({ y: 60 });
  b.jusqua(() => b.etat.mode === 'sol', 1800, 'retour et atterrissage avant batterie vide');
  assert.ok(b.drone.batterie > 5, `batterie ${b.drone.batterie} %`);
  assert.ok(distanceSol(b.drone) <= 0.3);
  assert.equal(b.drone.moteurs, false);
});
