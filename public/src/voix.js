// Micro et voix de Jarvis (Safari iPhone : webkitSpeechRecognition + speechSynthesis).
import { analyser, decouperArrets } from './commandes.js';

// « Jarvis » et les façons dont Safari l'écrit souvent.
const NOM = /(?:^|[^\p{L}])(?:d?jarvis|jarvi|jarvice|jar vis|jervis|charvis|chervis|gervais|j['’]arrive|travis)(?=$|[^\p{L}])/giu;
const SILENCE = 1200; // ms sans nouveau mot : la phrase est finie, même si Safari ne le dit pas
const PATIENCE = 1600; // ms de plus si la phrase semble incomplète
const APPEL = 6000; // ms pour donner l'ordre après « Jarvis » dit tout seul
const MUET = 12000; // ms sans rien entendre avant de donner un conseil

const mots = (texte) => texte.trim().split(/\s+/).filter(Boolean);

export class Voix {
  // surArret() : mot d'arrêt entendu, dès le texte provisoire et même sans « Jarvis ».
  // surPhrase(texte) : ordre complet adressé à Jarvis.
  // surEntendu(texte) : tout ce que le micro comprend, pour l'afficher.
  // surSansNom(texte) : ordre valable, mais dit sans « Jarvis ».
  constructor({ surPhrase, surArret, surEtat, surEntendu = () => {}, surSansNom = () => {}, Reconnaissance = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition }) {
    Object.assign(this, { surPhrase, surArret, surEtat, surEntendu, surSansNom, Reconnaissance });
    this.active = false;
    this.suivis = new Map();
    this.appele = false;
  }

  basculer() {
    if (this.active) this.fermer();
    else this.ouvrir();
  }

  ouvrir() {
    if (!this.Reconnaissance) return this.surEtat('indisponible');
    this.active = true;
    this.echecs = 0;
    clearTimeout(this.conseil);
    this.conseil = setTimeout(() => { if (this.active) this.surEtat('muet'); }, MUET);
    this.lancer();
  }

  fermer() {
    this.active = false;
    this.oublier();
    clearTimeout(this.conseil);
    this.moteur?.abort();
    this.surEtat('coupe');
  }

  // Après un arrêt, plus aucun ordre déjà commencé ne doit partir.
  oublier() {
    this.appele = false;
    for (const suivi of this.suivis.values()) this.perimer(suivi);
  }

  // Les mots déjà entendus ne comptent plus. Safari peut allonger le même texte ensuite :
  // seul un « Jarvis » dit après eux ouvre un nouvel ordre.
  perimer(suivi) {
    clearTimeout(suivi.minuteur);
    suivi.noms = [...suivi.texte.matchAll(NOM)].length;
    suivi.mots = mots(suivi.texte).length;
  }

  appeler() {
    this.appele = true;
    clearTimeout(this.finAppel);
    this.finAppel = setTimeout(() => { this.appele = false; }, APPEL);
  }

  // Ordre nouveau contenu dans ce suivi : { ordre }, { seul: true } pour le nom sans ordre, ou null.
  extraire(suivi) {
    const { texte } = suivi;
    const noms = [...texte.matchAll(NOM)];
    const { reste } = decouperArrets(texte);
    const dernier = noms.at(-1);
    const apresArret = dernier && [...reste.matchAll(NOM)].length > 0;
    const nouveau = apresArret && noms.length > suivi.noms && mots(texte.slice(0, dernier.index)).length >= suivi.mots;
    if (nouveau) {
      const ordre = texte.slice(dernier.index + dernier[0].length).trim();
      if (/[\p{L}\p{N}]/u.test(ordre)) return { ordre };
      const avant = reste.slice(0, [...reste.matchAll(NOM)].at(-1).index).trim();
      // « avance, Jarvis » : seulement au début, pour ne jamais rejouer un ordre déjà fait.
      if (noms.length === 1 && suivi.mots === 0 && analyser(avant).ok) return { ordre: avant };
      return { seul: true };
    }
    const frais = decouperArrets(mots(texte).slice(suivi.mots).join(' ')).reste;
    if (!frais || !analyser(frais).ok) return null;
    return this.appele ? { ordre: frais } : { sansNom: frais };
  }

  conclure(suivi) {
    const trouve = this.active ? this.extraire(suivi) : null;
    this.perimer(suivi);
    if (!trouve) return;
    if (trouve.seul) this.appeler();
    else if (trouve.sansNom) this.surSansNom(trouve.sansNom);
    else {
      this.appele = false;
      this.surPhrase(trouve.ordre);
    }
  }

  // Phrase provisoire : on conclut après un silence, plus long si elle semble incomplète.
  patienter(suivi) {
    clearTimeout(suivi.minuteur);
    suivi.minuteur = setTimeout(() => {
      const trouve = this.extraire(suivi);
      if (trouve?.ordre && !analyser(trouve.ordre).ok) suivi.minuteur = setTimeout(() => this.conclure(suivi), PATIENCE);
      else this.conclure(suivi);
    }, SILENCE);
  }

  lancer() {
    const r = new this.Reconnaissance();
    this.moteur = r;
    for (const suivi of this.suivis.values()) clearTimeout(suivi.minuteur);
    const suivis = new Map(); // indice du résultat → ce qui en a déjà été traité
    this.suivis = suivis;
    r.lang = 'fr-FR';
    r.continuous = true;
    r.interimResults = true;

    r.onstart = () => { if (this.moteur === r && this.active) this.surEtat('ecoute'); };
    r.onresult = (e) => {
      if (!this.active || this.moteur !== r) return;
      this.echecs = 0;
      clearTimeout(this.conseil);
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const suivi = suivis.get(i) ?? { texte: '', noms: 0, mots: 0, arrets: 0, fini: false };
        suivis.set(i, suivi);
        const texte = e.results[i][0].transcript.trim();
        const change = texte !== suivi.texte;
        suivi.texte = texte;
        const { nombre } = decouperArrets(texte);
        if (nombre > suivi.arrets) {
          this.appele = false;
          for (const [j, autre] of suivis) if (j < i) { this.perimer(autre); autre.fini = true; }
          clearTimeout(suivi.minuteur);
          this.surArret();
        }
        suivi.arrets = nombre;
        if (suivi.fini) continue;
        if (texte && change) this.surEntendu(texte);
        if (e.results[i].isFinal) {
          suivi.fini = true;
          this.conclure(suivi);
        } else if (change) this.patienter(suivi);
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
      for (const suivi of suivis.values()) {
        if (suivi.fini) continue;
        suivi.fini = true;
        this.conclure(suivi); // la session se ferme : ce texte ne changera plus
      }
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
    this.oublier();
    clearTimeout(this.conseil);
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
