// Safari iPhone : la phrase n'est parfois jamais déclarée définitive, et un même résultat s'allonge sans fin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voix } from '../public/src/voix.js';

function iphone(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = { phrases: [], arrets: 0, sansNom: [], entendus: [], etats: [] };
  class Reconnaissance {
    start() { m.moteur = this; this.onstart(); }
    abort() {}
    dire(texte) { this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: texte }], { isFinal: false })] }); }
  }
  m.voix = new Voix({
    Reconnaissance,
    surPhrase: (p) => m.phrases.push(p), surArret: () => { m.arrets++; }, surEtat: (e) => m.etats.push(e),
    surEntendu: (x) => m.entendus.push(x), surSansNom: (x) => m.sansNom.push(x),
  });
  m.voix.ouvrir();
  m.dire = (texte, silence = 0) => { m.moteur.dire(texte); if (silence) t.mock.timers.tick(silence); };
  m.attendre = (ms) => t.mock.timers.tick(ms);
  return m;
}

test('W-01 un ordre jamais définitif part après un silence, une seule fois', (t) => {
  const m = iphone(t);
  m.dire('Jarvis', 300);
  m.dire('Jarvis monte à 25', 300);
  m.dire('Jarvis monte à 25 mètres', 1000);
  assert.deepEqual(m.phrases, []);
  m.attendre(5000);
  m.dire('Jarvis monte à 25 mètres', 5000);
  assert.deepEqual(m.phrases, ['monte à 25 mètres']);
  assert.equal(m.entendus.at(-1), 'Jarvis monte à 25 mètres');
});

test('W-02 le même texte s’allonge : seul le nouvel ordre part, même si les nombres changent d’écriture', (t) => {
  const m = iphone(t);
  m.dire('Jarvis monte à 25 mètres', 2000);
  m.dire('Jarvis monte à 25 mètres Jarvis avance de 5 mètres', 2000);
  assert.deepEqual(m.phrases, ['monte à 25 mètres', 'avance de 5 mètres']);
});

test('W-03 (sécurité) redire « Jarvis » seul ne rejoue pas l’ordre précédent', (t) => {
  const m = iphone(t);
  m.dire('Jarvis avance de 5 mètres', 2000);
  m.dire('Jarvis avance de 5 mètres Jarvis', 4000);
  assert.deepEqual(m.phrases, ['avance de 5 mètres']);
});

test('W-04 (sécurité) STOP au doigt annule l’ordre en attente, puis un nouvel ordre marche', (t) => {
  const m = iphone(t);
  m.dire('Jarvis avance', 300);
  m.voix.oublier();
  m.dire('Jarvis avance de 50 mètres', 5000);
  assert.deepEqual(m.phrases, []);
  m.dire('Jarvis avance de 50 mètres Jarvis recule', 5000);
  assert.deepEqual(m.phrases, ['recule']);
});

test('W-05 (sécurité) stop à la voix est immédiat et annule l’ordre en attente', (t) => {
  const m = iphone(t);
  m.dire('Jarvis avance', 300);
  m.dire('Jarvis avance stop');
  assert.equal(m.arrets, 1);
  m.attendre(5000);
  assert.deepEqual(m.phrases, []);
  m.dire('Jarvis avance stop Jarvis avance stop');
  assert.equal(m.arrets, 2);
});

test('W-06 « Jarvis », une pause, puis l’ordre', (t) => {
  const m = iphone(t);
  m.dire('Jarvis', 1500);
  m.dire('Jarvis décolle', 2000);
  assert.deepEqual(m.phrases, ['décolle']);
});

test('W-07 (sécurité) l’appel « Jarvis » seul expire, et un arrêt l’annule', (t) => {
  const m = iphone(t);
  m.dire('Jarvis', 1300); // fin de phrase : l'appel commence
  m.attendre(6100); // puis expire
  m.dire('Jarvis décolle', 3000);
  assert.deepEqual(m.phrases, []);
  m.dire('Jarvis décolle Jarvis', 1500);
  m.voix.oublier();
  m.dire('Jarvis décolle Jarvis avance', 3000);
  assert.deepEqual(m.phrases, []);
});

test('W-08 ordre sans « Jarvis » : signalé, jamais exécuté', (t) => {
  const m = iphone(t);
  m.dire('monte à 25 mètres', 3000);
  assert.deepEqual(m.phrases, []);
  assert.deepEqual(m.sansNom, ['monte à 25 mètres']);
  m.dire('monte à 25 mètres il fait beau aujourd’hui', 3000);
  assert.equal(m.sansNom.length, 1, 'une conversation ne déclenche rien');
});

test('W-09 une phrase incomplète a droit à un peu plus de temps', (t) => {
  const m = iphone(t);
  m.dire('Jarvis avance de', 2000);
  assert.deepEqual(m.phrases, []);
  m.dire('Jarvis avance de 20 mètres', 2000);
  assert.deepEqual(m.phrases, ['avance de 20 mètres']);
});

test('W-10 session fermée par Safari : l’ordre en attente part, une seule fois', (t) => {
  const m = iphone(t);
  m.dire('Jarvis décolle', 200);
  m.moteur.onend();
  m.attendre(5000);
  assert.deepEqual(m.phrases, ['décolle']);
});

test('W-11 « Jarvis » mal écrit par la dictée', (t) => {
  const m = iphone(t);
  m.dire('j’arrive monte à 25 mètres', 3000);
  assert.deepEqual(m.phrases, ['monte à 25 mètres']);
});

test('W-12 rien entendu pendant 12 s : conseil, sans couper le micro', (t) => {
  const m = iphone(t);
  m.attendre(12500);
  assert.equal(m.etats.at(-1), 'muet');
  assert.equal(m.voix.active, true);
});

test('W-13 un stop n’est pas pris pour un ordre sans « Jarvis »', (t) => {
  const m = iphone(t);
  m.dire('Jarvis monte à 25 mètres', 2000);
  m.dire('Jarvis monte à 25 mètres stop', 5000);
  assert.equal(m.arrets, 1);
  assert.deepEqual(m.sansNom, []);
  assert.deepEqual(m.phrases, ['monte à 25 mètres']);
});
