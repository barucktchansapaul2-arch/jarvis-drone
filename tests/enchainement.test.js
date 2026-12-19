import test from 'node:test';
import assert from 'node:assert/strict';
import { analyser } from '../public/src/commandes.js';
import { DroneVirtuel } from '../public/src/simulateur.js';
import { Pilote } from '../public/src/pilote.js';

function voler(p, l, duree) {
  let haut = -Infinity;
  let bas = Infinity;
  for (let t = 0; t < duree; t += 0.02) {
    p.tick(0.02, { cible: null, contact: true });
    l.tick(0.02);
    const { z } = l.lire();
    haut = Math.max(haut, z);
    bas = Math.min(bas, z);
  }
  return { haut, bas };
}

function lanceEnAvant() {
  const l = new DroneVirtuel();
  const p = new Pilote({ lien: l });
  assert.ok(p.executer(analyser('monte à 12 mètres').ordres).accepte);
  voler(p, l, 25);
  assert.ok(p.executer(analyser('avance de 50 mètres').ordres).accepte);
  voler(p, l, 5);
  assert.ok(Math.hypot(l.lire().vx, l.lire().vy) > 3, 'le drone est lancé');
  return { p, l };
}

for (const [phrase, cible] of [['retourne au décollage', 15], ['monte à 20 mètres', 20], ['descends à 4 mètres', 4]]) {
  // Le retour enchaîne montée et trajet dans un même geste : 15 m est un minimum, on tolère 0,6 m.
  const marge = phrase.startsWith('retourne') ? 0.6 : 0.35;
  test(`E-01 « ${phrase} » en plein élan : hauteur tenue à ${marge} m près`, () => {
    const { p, l } = lanceEnAvant();
    assert.ok(p.executer(analyser(phrase).ordres).accepte);
    const { haut, bas } = voler(p, l, 60);
    assert.ok(haut <= Math.max(12, cible) + marge, `haut ${haut}`);
    assert.ok(bas >= Math.min(12, cible) - marge, `bas ${bas}`);
    assert.ok(Math.abs(l.lire().z - cible) <= marge);
  });
}

test('E-02 « recule » en plein élan finit bien derrière le point d’arrêt', () => {
  const { p, l } = lanceEnAvant();
  const avant = l.lire();
  assert.ok(p.executer(analyser('recule de 10 mètres').ordres).accepte);
  voler(p, l, 30);
  const arret = avant.y + avant.vy ** 2 / 3;
  assert.ok(Math.abs(l.lire().y - (arret - 10)) <= 0.5, `y ${l.lire().y}, attendu ${arret - 10}`);
});
