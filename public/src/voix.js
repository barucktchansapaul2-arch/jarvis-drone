// Micro et voix de Jarvis (Safari iPhone : webkitSpeechRecognition + speechSynthesis).
import { decouperArrets } from './commandes.js';

const NOM = /(?:^|[^\p{L}])(?:d?jarvis|jarvi|jervis|charvis|gervais)(?=$|[^\p{L}])/giu;

// Ce qui est adressé à Jarvis : après son nom, ou avant si la phrase finit par lui. null si rien.
export function adresseAJarvis(texte) {
  const noms = [...texte.matchAll(NOM)];
  if (!noms.length) return null;
  const dernier = noms.at(-1);
  const apres = texte.slice(dernier.index + dernier[0].length);
  if (/[\p{L}\p{N}]/u.test(apres)) return apres.trim();
  const debut = noms.length > 1 ? noms.at(-2).index + noms.at(-2)[0].length : 0;
  const avant = texte.slice(debut, dernier.index).trim();
  return avant || null;
}

export class Voix {
  // surArret() : mot d'arrêt entendu, dès le texte provisoire et même sans « Jarvis ».
  // surPhrase(texte) : ordre complet adressé à Jarvis.
  constructor({ surPhrase, surArret, surEtat, Reconnaissance = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition }) {
    Object.assign(this, { surPhrase, surArret, surEtat, Reconnaissance });
    this.active = false;
    this.oublier();
  }

  basculer() {
    if (this.active) this.fermer();
    else this.ouvrir();
  }

  ouvrir() {
    if (!this.Reconnaissance) return this.surEtat('indisponible');
    this.active = true;
    this.echecs = 0;
    this.lancer();
  }

  fermer() {
    this.active = false;
    this.moteur?.abort();
    this.surEtat('coupe');
  }

  // Après un arrêt, plus aucun ordre déjà commencé ne doit partir.
  oublier() {
    this.perimeJusqua = this.dernierIndice ?? -1;
  }

  lancer() {
    const r = new this.Reconnaissance();
    this.moteur = r;
    this.dernierIndice = -1;
    this.perimeJusqua = -1;
    r.lang = 'fr-FR';
    r.continuous = true;
    r.interimResults = true;
    const arrets = new Map(); // indice du résultat → nombre de mots d'arrêt déjà traités
    const finis = new Set();

    r.onstart = () => { if (this.moteur === r && this.active) this.surEtat('ecoute'); };
    r.onresult = (e) => {
      if (!this.active || this.moteur !== r) return;
      this.echecs = 0;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        this.dernierIndice = Math.max(this.dernierIndice, i);
        const texte = e.results[i][0].transcript;
        const { nombre, reste } = decouperArrets(texte);
        if (nombre > (arrets.get(i) ?? 0)) {
          this.perimeJusqua = Math.max(this.perimeJusqua, i - 1);
          this.surArret();
        }
        arrets.set(i, nombre);
        if (!e.results[i].isFinal || finis.has(i)) continue;
        finis.add(i);
        if (i <= this.perimeJusqua) continue;
        const ordre = adresseAJarvis(reste);
        if (ordre) this.surPhrase(ordre);
      }
    };
    r.onerror = (e) => {
      if (this.moteur !== r || !this.active) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.abandonner('refuse');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.echecs++;
        this.surEtat('reprise');
      }
    };
    // Safari coupe l'écoute après un silence : on relance aussitôt.
    r.onend = () => {
      if (!this.active || this.moteur !== r) return;
      if (this.echecs >= 5) return this.abandonner('panne');
      setTimeout(() => { if (this.active && this.moteur === r) this.lancer(); }, this.echecs ? 800 : 100);
    };
    try {
      r.start();
    } catch {
      this.abandonner('panne');
    }
  }

  abandonner(etat) {
    this.active = false;
    this.surEtat(etat);
  }

  // Jarvis ne prononce jamais son nom ni un mot d'arrêt : il ne peut donc pas s'obéir à lui-même.
  dire(texte) {
    const synth = globalThis.speechSynthesis;
    if (!synth || !texte) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = 'fr-FR';
    u.rate = 1.08;
    const voix = synth.getVoices().find((v) => v.lang.replace('_', '-').startsWith('fr'));
    if (voix) u.voice = voix;
    this.parole = u; // garde une référence : Safari coupe parfois la phrase sinon
    synth.speak(u);
  }
}
