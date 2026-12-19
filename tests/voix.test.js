// Micro : la reconnaissance vocale est remplacée par une fausse, pilotée par le test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voix } from '../public/src/voix.js';
import { analyser } from '../public/src/commandes.js';

// Ouvre le micro avec une fausse reconnaissance et des minuteurs simulés.
function micro(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const m = { phrases: [], arrets: 0, etats: [], moteurs: [] };

  class Reconnaissance {
    resultats = [];
    start() { m.moteurs.push(this); this.onstart?.(); }
    stop() { this.onend?.(); }
    abort() { this.onend?.(); }

    // Comme Safari : la liste complète des résultats, et l'indice du premier qui change.
    entendre(i, texte, isFinal = false) {
      this.resultats[i] = Object.assign([{ transcript: texte }], { isFinal });
      this.onresult({ resultIndex: i, results: [...this.resultats] });
    }

    echouer(error) {
      this.onerror?.({ error });
      this.onend?.();
    }
  }

  m.voix = new Voix({
    Reconnaissance,
    surPhrase: (texte) => m.phrases.push(texte),
    surArret: () => { m.arrets++; },
    surEtat: (etat) => m.etats.push(etat),
  });
  m.voix.ouvrir();
  m.attendre = (ms) => t.mock.timers.tick(ms);
  Object.defineProperties(m, {
    moteur: { get: () => m.moteurs.at(-1) },
    // Ce que le pilote recevrait
    ordres: { get: () => m.phrases.map((p) => analyser(p).ordres?.map((ordre) => ordre.type) ?? p) },
  });
  return m;
}

test('V-01 un ordre adressé à Jarvis part une seule fois, quand il est définitif', (t) => {
  const m = micro(t);
  assert.deepEqual(m.etats, ['ecoute']);
  m.moteur.entendre(0, 'Jarvis');
  m.moteur.entendre(0, 'Jarvis avance');
  assert.deepEqual(m.phrases, [], 'rien ne part sur un texte provisoire');
  m.moteur.entendre(0, 'Jarvis avance', true);
  m.moteur.entendre(0, 'Jarvis avance', true);
  assert.deepEqual(m.ordres, [['avancer']]);
  assert.equal(m.arrets, 0);
});

test('V-02 (sécurité) stop part dès le texte provisoire, même sans « Jarvis »', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'stop');
  assert.equal(m.arrets, 1);
  m.moteur.entendre(0, 'stop', true);
  assert.equal(m.arrets, 1, 'le même stop ne compte pas deux fois');
  assert.deepEqual(m.phrases, []);
});

test('V-03 (sécurité) un second stop dans le même résultat arrête encore', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'stop');
  m.moteur.entendre(0, 'stop Jarvis avance');
  assert.equal(m.arrets, 1);
  m.moteur.entendre(0, 'stop Jarvis avance stop');
  assert.equal(m.arrets, 2);
  m.moteur.entendre(0, 'stop Jarvis avance stop', true);
  assert.equal(m.arrets, 2);
  assert.deepEqual(m.phrases, [], 'l’ordre dit avant le dernier stop ne part pas');
});

test('V-04 (sécurité) un ordre commencé avant STOP au doigt ne part pas', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'Jarvis avance');
  m.voix.oublier(); // ce que fait le bouton STOP
  m.moteur.entendre(0, 'Jarvis avance de 20 mètres', true);
  assert.deepEqual(m.phrases, []);
  m.moteur.entendre(1, 'Jarvis recule', true);
  assert.deepEqual(m.ordres, [['reculer']], 'l’ordre suivant reste valable');
});

test('V-05 (sécurité) un ancien résultat devenu définitif après un stop ne part pas', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'Jarvis avance');
  m.moteur.entendre(1, 'stop');
  assert.equal(m.arrets, 1);
  m.moteur.entendre(0, 'Jarvis avance', true);
  m.moteur.entendre(1, 'stop', true);
  assert.deepEqual(m.phrases, []);
  assert.equal(m.arrets, 1);
});

test('V-06 un ordre dit après un stop dans le même résultat part', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'Jarvis avance stop');
  m.moteur.entendre(0, 'Jarvis avance stop Jarvis recule', true);
  assert.equal(m.arrets, 1);
  assert.deepEqual(m.ordres, [['reculer']]);
});

test('V-07 la conversation avant « Jarvis » est ignorée', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'on recule la voiture demain d’accord Jarvis monte de 5 mètres', true);
  assert.deepEqual(m.ordres, [['monter']]);
});

test('V-08 « avance, Jarvis » marche aussi', (t) => {
  const m = micro(t);
  m.moteur.entendre(0, 'avance, Jarvis', true);
  assert.deepEqual(m.ordres, [['avancer']]);
});

test('V-09 (sécurité) sans « Jarvis », ou avec son nom seul, rien ne part', (t) => {
  const m = micro(t);
  ['avance', 'décolle maintenant', 'Jarvis', 'Jarvisette avance'].forEach((texte, i) => m.moteur.entendre(i, texte, true));
  assert.deepEqual(m.phrases, []);
  assert.equal(m.arrets, 0);
});

test('V-10 l’écoute repart après onend, et l’ancien moteur est ignoré', (t) => {
  const m = micro(t);
  const ancien = m.moteur;
  ancien.entendre(0, 'Jarvis monte', true);
  ancien.onend();
  m.attendre(1000);
  assert.equal(m.moteurs.length, 2);
  ancien.entendre(1, 'Jarvis avance', true);
  m.moteur.entendre(0, 'Jarvis recule', true);
  assert.deepEqual(m.ordres, [['monter'], ['reculer']]);
  m.moteur.entendre(1, 'stop');
  assert.equal(m.arrets, 1);
});

test('V-11 micro fermé : pas de relance, plus rien ne part', (t) => {
  const m = micro(t);
  const { moteur } = m;
  m.voix.fermer();
  m.attendre(10000);
  assert.equal(m.moteurs.length, 1);
  assert.equal(m.etats.at(-1), 'coupe');
  moteur.entendre(0, 'Jarvis avance', true);
  assert.deepEqual(m.phrases, []);
});

for (const erreur of ['not-allowed', 'service-not-allowed']) {
  test(`V-12 micro refusé (${erreur}) : annoncé, sans relance`, (t) => {
    const m = micro(t);
    m.moteur.echouer(erreur);
    m.attendre(10000);
    assert.equal(m.etats.at(-1), 'refuse');
    assert.equal(m.moteurs.length, 1);
    assert.equal(m.voix.active, false);
  });
}

test('V-13 panne annoncée après 5 erreurs de suite, puis relance possible à la main', (t) => {
  const m = micro(t);
  for (let i = 1; i <= 5; i++) {
    assert.ok(!m.etats.includes('panne'), `panne trop tôt, avant l’erreur ${i}`);
    assert.equal(m.moteurs.length, i);
    m.moteur.echouer('network');
    m.attendre(5000);
  }
  assert.equal(m.etats.at(-1), 'panne');
  assert.equal(m.moteurs.length, 5);
  assert.equal(m.voix.active, false);
  m.voix.ouvrir();
  assert.equal(m.moteurs.length, 6);
  assert.equal(m.etats.at(-1), 'ecoute');
});

test('V-14 une écoute réussie remet le compteur d’erreurs à zéro, un silence ne compte pas', (t) => {
  const m = micro(t);
  const echouer = (erreur, fois) => {
    for (let i = 0; i < fois; i++) { m.moteur.echouer(erreur); m.attendre(5000); }
  };
  echouer('network', 4);
  m.moteur.entendre(0, 'bonjour', true);
  echouer('network', 4);
  echouer('no-speech', 10);
  assert.ok(!m.etats.includes('panne'));
  assert.equal(m.voix.active, true);
});

test('V-15 sans reconnaissance vocale : état « indisponible », sans exception', () => {
  const etats = [];
  const voix = new Voix({ surPhrase() {}, surArret() {}, surEtat: (e) => etats.push(e), Reconnaissance: null });
  voix.ouvrir();
  assert.deepEqual(etats, ['indisponible']);
});
