// Corrections après la revue (dernière section de docs/spec.md) : commandes et pilote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyser, decouperArrets } from '../public/src/commandes.js';
import { Banc, enVol, o, DT, proche, norme, ecartAngle, distanceSol } from './outils.js';

const n = 'normale';
const STOP = { ok: true, ordres: [{ type: 'stop' }] };
const objectif = { x: 0, y: 20 };

function donne(phrase, ...ordres) {
  assert.deepEqual(analyser(phrase), { ok: true, ordres }, `phrase : « ${phrase} »`);
}

// --- commandes.js : mots d'arrêt ---

// Casse, accents et ponctuation de `reste` ne sont pas imposés : on compare les mots.
const mots = (texte) =>
  texte.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter(Boolean);

test('R-01 decouperArrets compte les arrêts et rend le texte après le dernier', () => {
  for (const [texte, nombre, reste] of [
    ['Jarvis, avance', 0, ['jarvis', 'avance']],
    ['', 0, []],
    ['stop', 1, []],
    ['Stop ! Jarvis, recule', 1, ['jarvis', 'recule']],
    ['Jarvis avance stop', 1, []],
    ['stop stop', 2, []],
    ['avance stop Jarvis monte arrête Jarvis recule', 2, ['jarvis', 'recule']],
    ['ne bouge plus Jarvis monte', 1, ['jarvis', 'monte']],
    ['annule Jarvis descends', 1, ['jarvis', 'descends']],
  ]) {
    const r = decouperArrets(texte);
    assert.equal(r.nombre, nombre, `nombre pour « ${texte} »`);
    assert.deepEqual(mots(r.reste), reste, `reste pour « ${texte} »`);
  }
});

test('R-02 (sécurité) formes d’arrêt élargies, vues par analyser et par decouperArrets', () => {
  for (const p of [
    'stopp', 'stoppe', 'stop5', 'stop 5', 'ne bouge plus', 'Jarvis, ne bouge plus !', 'annule',
    'arrêt', 'arrête', 'arrêtes', 'arrêtons', 'arrêtez', 'arrêter', 'arrêté', 'arrêtait', 'arrêtera', 'arrêtent',
    'avance puis annule',
  ]) {
    assert.deepEqual(analyser(p), STOP, p);
    assert.equal(decouperArrets(p).nombre, 1, p);
  }
});

test('R-03 « stoppeur » n’est ni un arrêt ni un ordre', () => {
  assert.equal(decouperArrets('stoppeur').nombre, 0);
  assert.equal(analyser('stoppeur').ok, false);
});

// --- commandes.js : quantités et rotations ---

test('R-04 « d’un mètre », « d’1 mètre », « d’une dizaine de mètres »', () => {
  for (const a of ["'", '\u2019']) {
    donne(`avance d${a}un mètre`, { type: 'avancer', metres: 1, vitesse: n });
    donne(`avance d${a}1 mètre`, { type: 'avancer', metres: 1, vitesse: n });
    donne(`recule d${a}une dizaine de mètres`, { type: 'reculer', metres: 10, vitesse: n });
    donne(`monte d${a}un mètre`, { type: 'monter', metres: 1, vitesse: n });
  }
});

test('R-05 tourner : 90 degrés si un côté est dit, sinon un tour complet', () => {
  donne('tourne à droite', { type: 'tourner', degres: 90, sens: 'droite', vitesse: n });
  donne('tourne à gauche', { type: 'tourner', degres: 90, sens: 'gauche', vitesse: n });
  donne('tourne lentement à gauche', { type: 'tourner', degres: 90, sens: 'gauche', vitesse: 'lente' });
  donne('tourne à gauche de 45 degrés', { type: 'tourner', degres: 45, sens: 'gauche', vitesse: n });
  donne('tourne', { type: 'tourner', degres: 360, sens: 'droite', vitesse: n });
  donne('tourne sur toi-même', { type: 'tourner', degres: 360, sens: 'droite', vitesse: n });
});

// --- pilote.js : continuer ---

test('R-06 continuer reprend une suite arrêtée avant le premier tick', () => {
  const b = enVol();
  b.accepter(o.avancer(10), o.monter(5));
  b.stopper();
  b.verifierImmobile(2);
  b.accepter(o.continuer);
  b.finir(60);
  b.verifierPosition(0, 10, 15);
});

test('R-07 continuer lance une file dont aucun ordre n’avait commencé', () => {
  const b = enVol({ y: 5, cible: objectif });
  const { cible } = b;
  b.accepter(o.avancer(5), o.orbite(), o.monter(5));
  b.cible = null; // perdu pendant l'avance : l'orbite ne peut pas commencer
  b.jusqua(() => b.etat.mode === 'attente', 30, 'arrêt avant l’orbite');
  b.pendant(2);
  b.verifierPosition(0, 10, 10);
  assert.match(b.refuser(o.continuer).message, /objectif/i);
  b.cible = cible;
  b.pas();
  b.accepter(o.continuer);
  b.pendant(1);
  assert.equal(b.etat.mode, 'mouvement');
  assert.equal(b.etat.ordre.type, 'orbite');
  let monte = false;
  b.finir(150, () => { monte ||= b.etat.ordre?.type === 'monter'; });
  assert.ok(monte, 'la suite de la file doit aussi être faite');
  b.verifierPosition(0, 10, 15, 0.6);
});

// --- pilote.js : suivi et orbite, 5 m minimum ---

// Sous 5 m, le drone ne doit pas réduire l'écart par son propre mouvement.
// Suivre un objectif qui s'éloigne, sans aller plus vite que lui, reste permis.
function verifierApproche(b) {
  const { x, y, vx, vy } = b.drone;
  const d = distanceSol(b.drone, b.cible);
  if (d >= 4.95) return;
  const [ux, uy] = [(b.cible.x - x) / d, (b.cible.y - y) / d];
  const vers = vx * ux + vy * uy;
  const fuite = Math.max(0, b.cible.vx * ux + b.cible.vy * uy);
  assert.ok(vers - fuite <= 0.2, `à ${d} m, le drone se rapproche de ${vers - fuite} m/s`);
}
const vitesseRelative = (b) => norme(b.drone.vx - b.cible.vx, b.drone.vy - b.cible.vy);

for (const v of [1.3, 2.6]) {
  test(`R-08 suivi lent d’un objectif à ${v} m/s : le drone garde sa distance`, () => {
    const b = enVol({ y: 10, cible: { ...objectif, vy: v } });
    b.accepter({ ...o.suivre, vitesse: 'lente' });
    let t = 0;
    b.pendant(20, () => {
      t += 0.05;
      assert.ok(distanceSol(b.drone, b.cible) >= 5, `distance ${distanceSol(b.drone, b.cible)}`);
      assert.ok(b.vitesse <= 4.01, `vitesse ${b.vitesse}`);
      if (t > 5) assert.ok(vitesseRelative(b) <= 1.3, `vitesse relative ${vitesseRelative(b)}`);
    });
    assert.equal(b.etat.mode, 'mouvement');
    proche(distanceSol(b.drone, b.cible), 10, 1.5, 'distance');
  });

  test(`R-09 orbite lente autour d’un objectif à ${v} m/s : rayon gardé`, () => {
    const b = enVol({ y: 10, cible: { ...objectif, vx: v } });
    const angle = () => (Math.atan2(b.drone.y - b.cible.y, b.drone.x - b.cible.x) * 180) / Math.PI;
    let avant = angle();
    let total = 0;
    let t = 0;
    b.accepter({ ...o.orbite(3), vitesse: 'lente' });
    b.pendant(25, () => {
      t += 0.05;
      const d = distanceSol(b.drone, b.cible);
      assert.ok(d >= 5, `distance ${d}`);
      assert.ok(b.vitesse <= 4.01, `vitesse ${b.vitesse}`);
      if (t > 12) proche(d, 10, 1.5, 'rayon');
      if (t > 12) assert.ok(vitesseRelative(b) <= 1.3, `vitesse relative ${vitesseRelative(b)}`);
      total += ecartAngle(angle(), avant);
      avant = angle();
    });
    assert.equal(b.etat.mode, 'mouvement');
    assert.ok(total >= 45, `l’orbite doit avancer : ${total} degrés`);
  });
}

for (const vitesse of ['normale', 'lente']) {
  test(`R-09 bis (sécurité) orbite serrée à 5 m (${vitesse}), objectif en marche : écart gardé`, () => {
    for (const v of [1.3, 2.6]) {
      const b = enVol({ y: 10, cible: { x: 0, y: 15, vy: v } });
      b.accepter({ ...o.orbite(5), vitesse });
      b.pendant(22, () => {
        verifierApproche(b);
        const d = distanceSol(b.drone, b.cible);
        assert.ok(d >= 4.85, `distance ${d} à ${v} m/s`); // 5 m, à 15 cm près
      });
    }
  });
}

for (const [nom, ordre] of [['suivi', o.suivre], ['orbite', o.orbite(3)]]) {
  for (const v of [1, 3]) {
    test(`R-10 (sécurité) ${nom} d’un objectif qui vient sur le drone à ${v} m/s`, () => {
      const b = enVol({ y: 20, cible: { x: 0, y: 40, vy: -v } });
      b.accepter(ordre);
      b.pilote.prendreAlerte();
      let minimum = Infinity;
      let alerte = null;
      b.pendant(25, () => {
        verifierApproche(b);
        minimum = Math.min(minimum, distanceSol(b.drone, b.cible));
        alerte ??= b.pilote.prendreAlerte();
      });
      assert.ok(minimum >= 4.5 || alerte, `objectif passé à ${minimum} m sans écart ni alerte`);
    });
  }
}

for (const [nom, ordre] of [['suivi', o.suivre], ['orbite', o.orbite(5)]]) {
  for (const v of [1, 2]) {
    test(`R-10 bis (sécurité) ${nom} : l’objectif fait demi-tour vers le drone à ${v} m/s`, () => {
      const b = enVol({ y: 10, cible: { x: 0, y: 16, vy: v } }); // 6 m d'écart
      b.accepter(ordre);
      b.pendant(8, () => verifierApproche(b));
      b.pilote.prendreAlerte();
      let minimum = Infinity;
      let alerte = null;
      b.pendant(25, () => {
        b.cible.vy = Math.max(-v, b.cible.vy - 0.5 * DT); // demi-tour progressif, comme une personne
        verifierApproche(b);
        minimum = Math.min(minimum, distanceSol(b.drone, b.cible));
        alerte ??= b.pilote.prendreAlerte();
      });
      assert.ok(minimum >= 4.5 || alerte, `objectif passé à ${minimum} m sans écart ni alerte`);
    });
  }
}

// --- pilote.js : hauteur minimale ---

function arreteTropBas() {
  const b = new Banc();
  b.cocher(objectif);
  b.accepter(o.decoller);
  b.jusqua(() => b.drone.z >= 0.8, 10, 'z = 0,8');
  b.stopper();
  b.pendant(2);
  assert.ok(b.drone.z > 0.5 && b.drone.z < 1.9, `z = ${b.drone.z}`);
  return b;
}

test('R-11 (sécurité) sous hauteurMin, les déplacements horizontaux sont refusés', () => {
  const b = arreteTropBas();
  for (const ordre of [
    o.avancer(5), o.reculer(5), o.gauche(5), o.droite(5), o.orbite(), o.suivre, o.travelling('avant', 5),
  ]) assert.match(b.refuser(ordre).message, /monte/i, ordre.type);
  b.refuser(o.avancer(5), o.monter(5));
  b.verifierImmobile(2);
});

test('R-12 sous hauteurMin, une suite qui monte d’abord est acceptée', () => {
  const b = arreteTropBas();
  const { z } = b.drone;
  b.accepter(o.monter(3), o.avancer(5));
  b.finir(40);
  b.verifierPosition(0, 5, z + 3);
  const a = arreteTropBas();
  a.accepter(o.altitude(5), o.droite(5));
  a.finir(40);
  a.verifierPosition(5, 0, 5);
});

test('R-13 à hauteurMin exactement (décollage, descente), avancer reste permis', () => {
  const b = new Banc();
  b.accepter(o.decoller);
  b.finir(20);
  b.accepter(o.avancer(5));
  b.finir(30);
  b.accepter(o.monter(4));
  b.finir(30);
  b.accepter(o.altitude(2));
  b.finir(30);
  b.accepter(o.avancer(5));
  b.finir(30);
  b.verifierPosition(0, 10, 2, 0.6);
});

// --- pilote.js : arrêt près de la limite ---

const coupures = {
  stop: (b) => b.stopper(),
  'contact perdu': (b) => { b.contact = false; },
};
for (const [nom, couper] of Object.entries(coupures)) {
  test(`R-14 (sécurité) ${nom} en longeant la limite de 100 m : la glissade ne la franchit pas`, () => {
    // De (-30, 95) à (30, 95) : 99,6 m aux deux bouts
    for (let x = -28; x <= 28; x += 4) {
      const b = enVol({ y: 95 });
      b.accepter(o.gauche(30));
      b.finir(60);
      b.accepter(o.droite(60));
      const borner = () => assert.ok(distanceSol(b.drone) <= 100.01, `distance ${distanceSol(b.drone)} (x = ${x})`);
      b.jusqua(() => b.drone.x >= x, 60, `x = ${x}`, borner);
      couper(b);
      b.pendant(6, borner);
      assert.ok(b.vitesse < 0.01);
    }
  });
}

test('R-15 (sécurité) stop pendant une orbite qui frôle la limite', () => {
  for (let secondes = 4; secondes <= 44; secondes += 4) {
    const b = enVol({ y: 61, cible: { x: 0, y: 80 } }); // cercle de 19 m : 99 m au plus loin
    const borner = () => assert.ok(distanceSol(b.drone) <= 100.01, `distance ${distanceSol(b.drone)}`);
    b.accepter(o.orbite(2));
    b.pendant(secondes, borner);
    b.stopper();
    b.pendant(4, borner);
  }
});

for (const [nom, couper] of Object.entries(coupures)) {
  test(`R-15 bis (sécurité) ${nom} pendant un suivi en biais vers la limite`, () => {
    for (const [vx, vy] of [[3.6, 0.5], [3.4, 1.2], [3, 2], [2, 3]]) {
      for (let secondes = 4; secondes <= 12; secondes += 1) {
        const b = enVol({ y: 85, cible: { x: 0, y: 95, vx, vy } });
        const borner = () => assert.ok(distanceSol(b.drone) <= 100.01,
          `distance ${distanceSol(b.drone)} (objectif ${vx}, ${vy}, après ${secondes} s)`);
        b.accepter(o.suivre);
        b.pendant(secondes, borner);
        couper(b);
        b.pendant(6, borner);
      }
    }
  });
}

// --- pilote.js : nouvel objectif ---

for (const [nom, suite] of [
  ['orbite', [o.orbite()]],
  ['suivi', [o.suivre]],
  ['travelling', [o.travelling('avant', 5)]],
  ['avance puis orbite', [o.avancer(5), o.orbite()]],
]) {
  test(`R-16 (sécurité) un nouvel objectif efface la mise de côté : ${nom}`, () => {
    const b = enVol({ y: 5, cible: objectif });
    b.accepter(...suite);
    b.pendant(1);
    b.stopper();
    b.pendant(3);
    b.cocher({ x: 30, y: 20 });
    b.refuser(o.continuer);
    assert.deepEqual(b.etat.file, []);
    b.verifierImmobile(2);
  });
}

test('R-17 un nouvel objectif garde une mise de côté sans objectif', () => {
  const b = enVol({ cible: objectif });
  b.accepter(o.avancer(10), o.monter(5));
  b.pendant(2);
  b.stopper();
  b.pendant(3);
  b.cocher({ x: 30, y: 20 });
  b.accepter(o.continuer);
  b.finir(40);
  b.verifierPosition(0, 10, 15);
});

// --- pilote.js : alertes spontanées ---

// Provoque l'alerte, la lit une fois, puis vérifie qu'elle ne se répète pas.
function verifierAlerte(b, secondes, motif = /\S/) {
  let alerte = null;
  for (let t = 0; t < secondes && !alerte; t += 0.05) {
    b.pas();
    alerte = b.pilote.prendreAlerte();
  }
  assert.equal(typeof alerte, 'string', 'une alerte est attendue');
  assert.match(alerte, motif);
  assert.equal(decouperArrets(alerte).nombre, 0, `le micro entendrait un arrêt dans « ${alerte} »`);
  assert.equal(b.pilote.prendreAlerte(), null, 'une alerte lue doit être effacée');
  return alerte;
}
function verifierSilence(b, secondes) {
  b.pendant(secondes, () => assert.equal(b.pilote.prendreAlerte(), null, 'alerte répétée ou imprévue'));
}

test('R-18 prendreAlerte : rien pendant un vol normal, ni pour un ordre, un refus ou un stop', () => {
  const b = enVol();
  assert.equal(b.pilote.prendreAlerte(), null);
  b.accepter(o.avancer(10));
  b.refuser(o.altitude(200));
  verifierSilence(b, 3);
  b.stopper();
  verifierSilence(b, 3);
  b.accepter(o.continuer);
  b.finir(40);
  assert.equal(b.pilote.prendreAlerte(), null);
});

const ALERTES = {
  'contact perdu': () => { const b = enVol(); b.accepter(o.avancer(40)); b.pendant(2); b.contact = false; return b; },
  'objectif perdu': () => { const b = enVol({ y: 5, cible: objectif }); b.accepter(o.orbite()); b.pendant(4); b.cible = null; return b; },
  'mesure illisible': () => { const b = enVol(); b.accepter(o.avancer(40)); b.pendant(2); b.lien.truquage = { x: NaN }; return b; },
  'position de l’objectif illisible': () => { const b = enVol({ y: 5, cible: objectif }); b.accepter(o.orbite()); b.pendant(4); b.truquageCible = { x: NaN }; return b; },
};
for (const [nom, preparer] of Object.entries(ALERTES)) {
  test(`R-19 alerte une seule fois : ${nom}`, () => {
    const b = preparer();
    assert.equal(b.pilote.prendreAlerte(), null);
    verifierAlerte(b, 3);
    verifierSilence(b, 3);
  });
}

test('R-20 alerte quand une orbite atteint la limite de distance', () => {
  const b = enVol({ y: 88, cible: { x: 0, y: 95 } });
  b.accepter(o.orbite());
  verifierAlerte(b, 60, /100/);
  verifierSilence(b, 3);
});

test('R-21 alertes de batterie : 25 %, retour automatique, atterrissage à 5 %', () => {
  const b = enVol({ y: 60 });
  b.accepter(o.avancer(30));
  b.lien.truquage = { batterie: 25 };
  verifierAlerte(b, 0.2, /batterie/i);
  verifierSilence(b, 2);
  b.lien.truquage = { batterie: 15 };
  verifierAlerte(b, 0.2);
  assert.equal(b.etat.mode, 'retour');
  verifierSilence(b, 2);
  b.lien.truquage = { batterie: 5 };
  verifierAlerte(b, 0.2);
  assert.equal(b.etat.mode, 'atterrissage');
  verifierSilence(b, 2);
});

test('R-22 sans lecture entre deux, seule la dernière alerte est rendue', () => {
  const b = enVol();
  b.accepter(o.avancer(40));
  b.lien.truquage = { batterie: 25 };
  b.pendant(1);
  b.contact = false;
  b.pendant(2);
  const alerte = b.pilote.prendreAlerte();
  assert.equal(typeof alerte, 'string');
  assert.doesNotMatch(alerte, /batterie/i, 'la perte de contact est plus récente');
  assert.equal(b.pilote.prendreAlerte(), null);
});

// --- pilote.js : contact perdu pendant le retour batterie (écran verrouillé) ---

function retourCoupe() {
  const b = enVol({ y: 60 });
  b.lien.truquage = { batterie: 15 };
  b.pendant(6);
  assert.equal(b.etat.mode, 'retour');
  b.contact = false;
  b.pendant(4, undefined, 0.1); // ce que fait l'application quand l'écran se verrouille
  b.verifierArret();
  assert.equal(b.etat.mode, 'attente');
  return b;
}

test('R-23 (sécurité) contact rétabli : le retour batterie repart et le drone se pose', () => {
  const b = retourCoupe();
  b.contact = true;
  b.pas();
  b.pas();
  assert.equal(b.etat.mode, 'retour');
  b.jusqua(() => b.etat.mode === 'sol', 120, 'retour puis atterrissage');
  assert.ok(distanceSol(b.drone) <= 0.3);
  assert.equal(b.drone.moteurs, false);
});

test('R-24 (sécurité) un stop pendant la coupure empêche le retour de repartir', () => {
  const b = retourCoupe();
  b.stopper();
  b.contact = true;
  b.verifierImmobile(5);
  assert.equal(b.etat.mode, 'attente');
  b.accepter(o.atterrir);
});
