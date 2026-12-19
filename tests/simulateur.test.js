import test from 'node:test';
import assert from 'node:assert/strict';
import { DroneVirtuel } from '../public/src/simulateur.js';

const DT = 0.05;

function avance(drone, secondes, chaque = () => {}, dt = DT) {
  for (let i = 0, n = Math.round(secondes / dt); i < n; i++) {
    drone.tick(dt);
    chaque(drone.lire());
  }
}

function proche(reel, attendu, tol, quoi) {
  assert.ok(Math.abs(reel - attendu) <= tol, `${quoi} : ${reel} au lieu de ${attendu} ± ${tol}`);
}

// Amène un drone un peu au-dessus de `z`, immobile.
function enVol(z = 5) {
  const d = new DroneVirtuel();
  d.demarrer();
  d.envoyer({ vz: 1 });
  for (let i = 0; i < 2000 && d.lire().z < z; i++) d.tick(DT);
  d.envoyer({});
  avance(d, 3);
  assert.ok(d.lire().z >= z, 'le drone aurait dû monter');
  proche(d.lire().vz, 0, 1e-9, 'vz');
  return d;
}

test('S-01 (sécurité) couper() refusé en vol', () => {
  const d = enVol(5);
  assert.equal(d.couper(), false);
  assert.equal(d.lire().moteurs, true);
});

test('S-02 (sécurité) z ne passe jamais sous 0', () => {
  const d = enVol(1);
  d.envoyer({ vz: -4 });
  avance(d, 5, (e) => assert.ok(e.z >= 0, `z = ${e.z}`));
  proche(d.lire().z, 0, 1e-9, 'z');
});

test('S-03 (sécurité) valeurs et durées invalides sans effet', () => {
  const d = enVol(5);
  const avant = d.lire();
  d.envoyer({ vx: NaN, vy: Infinity, vcap: NaN });
  avance(d, 1);
  const e = d.lire();
  for (const [cle, v] of Object.entries(e))
    if (cle !== 'moteurs') assert.ok(Number.isFinite(v), `${cle} = ${v}`);
  proche(e.x, avant.x, 1e-9, 'x');
  proche(e.y, avant.y, 1e-9, 'y');
  d.envoyer({ vx: 2 });
  for (const dt of [0, -1, NaN]) {
    d.tick(dt);
    assert.deepEqual(d.lire(), e, `tick(${dt})`);
  }
});

test('S-04 (sécurité) accélération limitée à 1,5 m/s² en norme', () => {
  const d = enVol(5);
  let a = d.lire();
  const verifier = (b) => {
    const dv = Math.hypot(b.vx - a.vx, b.vy - a.vy, b.vz - a.vz);
    assert.ok(dv <= 1.5 * DT + 1e-6, `variation ${dv}`);
    a = b;
  };
  d.envoyer({ vx: 4, vy: 4, vz: 4 });
  avance(d, 6, verifier);
  proche(d.lire().vx, 4, 0.01, 'vx');
  d.envoyer({ vx: -4 });
  avance(d, 8, verifier);
  proche(d.lire().vx, -4, 0.01, 'vx');
});

test('S-05 état initial, et lire() renvoie une copie', () => {
  const d = new DroneVirtuel();
  const attendu = { x: 0, y: 0, z: 0, cap: 0, nacelle: 0, zoom: 1, vx: 0, vy: 0, vz: 0, batterie: 100, moteurs: false };
  const copie = d.lire();
  assert.deepEqual(copie, attendu);
  copie.x = 50;
  copie.moteurs = true;
  assert.deepEqual(d.lire(), attendu);
});

test('S-06 la vitesse monte vers la cible et la position suit', () => {
  const d = enVol(5);
  const a = d.lire();
  d.envoyer({ vx: 4 });
  avance(d, 2);
  const b = d.lire();
  proche(b.vx, 3, 0.01, 'vx');
  proche(b.x - a.x, 3, 0.1, 'déplacement');
  proche(b.y, a.y, 1e-9, 'y');
});

test('S-07 un grand dt est découpé', () => {
  const [a, b] = [enVol(5), enVol(5)];
  for (const d of [a, b]) d.envoyer({ vx: 4, vy: -1, vcap: 20 });
  a.tick(1);
  for (let i = 0; i < 4; i++) b.tick(0.25);
  const [ea, eb] = [a.lire(), b.lire()];
  for (const cle of Object.keys(ea)) proche(Number(ea[cle]), Number(eb[cle]), 1e-9, cle);
});

test('S-08 batterie : 30 minutes, jamais sous 0', () => {
  const d = new DroneVirtuel();
  d.demarrer();
  d.envoyer({ vz: 1 });
  avance(d, 10);
  d.envoyer({});
  avance(d, 50);
  proche(d.lire().batterie, 96.67, 0.05, 'batterie à 60 s');
  avance(d, 1740, undefined, 0.25);
  proche(d.lire().batterie, 0, 0.05, 'batterie à 1800 s');
  avance(d, 60, (e) => assert.ok(e.batterie >= 0, `batterie ${e.batterie}`));
});

test('S-09 moteurs : coupure au sol acceptée, pas de vol moteurs coupés', () => {
  const d = new DroneVirtuel();
  d.demarrer();
  assert.equal(d.lire().moteurs, true);
  assert.notEqual(d.couper(), false);
  assert.equal(d.lire().moteurs, false);
  d.envoyer({ vz: 2 });
  avance(d, 2);
  assert.equal(d.lire().z, 0);
});

test('S-10 le cap reste dans [0, 360[', () => {
  const d = enVol(5);
  const borne = (e) => assert.ok(e.cap >= 0 && e.cap < 360, `cap ${e.cap}`);
  for (const [vcap, attendu] of [[-10, 350], [20, 10], [-20, 350]]) {
    d.envoyer({ vcap });
    avance(d, 1, borne);
    proche(d.lire().cap, attendu, 0.1, 'cap');
  }
});

test('S-11 nacelle et zoom bornés', () => {
  const d = enVol(5);
  for (const [vitesses, nacelle, zoom] of [
    [{ vnacelle: -100, vzoom: 5 }, -90, 2],
    [{ vnacelle: 100, vzoom: -5 }, 0, 1],
  ]) {
    d.envoyer(vitesses);
    avance(d, 2, (e) => {
      assert.ok(e.nacelle >= -90 && e.nacelle <= 0, `nacelle ${e.nacelle}`);
      assert.ok(e.zoom >= 1 && e.zoom <= 2, `zoom ${e.zoom}`);
    });
    proche(d.lire().nacelle, nacelle, 1e-9, 'nacelle');
    proche(d.lire().zoom, zoom, 1e-9, 'zoom');
  }
});
