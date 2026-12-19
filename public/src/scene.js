// Vue 3D de la caméra du drone virtuel.
// Repère du drone : x = est, y = nord, z = hauteur. Repère three.js : X = x, Y = z, Z = -y.
import * as THREE from '../vendor/three.module.min.js';

const CHAMP = 52; // champ vertical en degrés, au zoom 1
const RAD = Math.PI / 180;

const COULEURS = { rouge: 0xd0282b, bleu: 0x2456c7, jaune: 0xf2c230, blanc: 0xf3f3ef, noir: 0x17181a, gris: 0x80848c };

// Chaque sujet suit un trajet : fonction du temps vers [x, y].
const SUJETS = [
  { id: 'polo-rouge', nom: 'Polo rouge, pantalon noir', genre: 'personne', haut: 'rouge', bas: 'noir', hauteur: 1.75, rayon: 0.5,
    trajet: (t) => ellipse(t, 0, 34, 24, 13, 1.3) },
  { id: 'coureur', nom: 'T-shirt jaune, pantalon bleu', genre: 'personne', haut: 'jaune', bas: 'bleu', hauteur: 1.8, rayon: 0.5,
    trajet: (t) => ellipse(t + 14, 0, 34, 27, 16, 2.6) },
  { id: 'chemise', nom: 'Chemise blanche, pantalon gris', genre: 'personne', haut: 'blanc', bas: 'gris', hauteur: 1.7, rayon: 0.5,
    trajet: () => [5, 27] },
  { id: 'voiture', nom: 'Voiture bleue', genre: 'voiture', hauteur: 1.5, rayon: 2.2, trajet: () => [-15, 50] },
  { id: 'kiosque', nom: 'Kiosque', genre: 'kiosque', hauteur: 5, rayon: 3, trajet: () => [0, 36] },
];

function ellipse(t, cx, cy, a, b, vitesse) {
  const angle = (t * vitesse) / Math.sqrt((a * a + b * b) / 2);
  return [cx + a * Math.sin(angle), cy - b * Math.cos(angle)];
}

const matiere = (couleur) => new THREE.MeshLambertMaterial({ color: couleur });

function bloc(l, h, p, couleur, y) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, p), matiere(couleur));
  m.position.y = y;
  m.castShadow = true;
  return m;
}

function personne({ haut, bas, hauteur }) {
  const g = new THREE.Group();
  const e = hauteur / 1.75;
  const jambes = [-0.11, 0.11].map((x) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.82, 0);
    pivot.add(bloc(0.17, 0.82, 0.2, COULEURS[bas], -0.41));
    return pivot;
  });
  const bras = [-0.31, 0.31].map((x) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.4, 0);
    pivot.add(bloc(0.12, 0.3, 0.16, COULEURS[haut], -0.12), bloc(0.1, 0.36, 0.12, 0x6b4430, -0.44));
    return pivot;
  });
  const tete = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), matiere(0x6b4430));
  tete.position.y = 1.62;
  tete.castShadow = true;
  g.add(...jambes, ...bras, bloc(0.48, 0.62, 0.28, COULEURS[haut], 1.13), tete);
  g.scale.setScalar(e);
  g.userData.membres = [jambes[0], bras[1], jambes[1], bras[0]];
  return g;
}

function voiture() {
  const g = new THREE.Group();
  g.add(bloc(1.8, 0.6, 4.1, COULEURS.bleu, 0.7), bloc(1.55, 0.55, 2.1, 0x1d2430, 1.25));
  for (const x of [-0.85, 0.85]) for (const z of [-1.3, 1.3]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 16), matiere(COULEURS.noir));
    r.rotation.z = Math.PI / 2;
    r.position.set(x, 0.34, z);
    g.add(r);
  }
  return g;
}

function kiosque() {
  const g = new THREE.Group();
  const socle = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.2, 0.5, 8), matiere(0xd9d2c3));
  socle.position.y = 0.25;
  const toit = new THREE.Mesh(new THREE.ConeGeometry(3.6, 1.7, 8), matiere(0xb4472e));
  toit.position.y = 4.2;
  toit.castShadow = socle.castShadow = true;
  g.add(socle, toit);
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * Math.PI) / 4;
    const p = bloc(0.18, 2.9, 0.18, 0xf3efe6, 1.95);
    p.position.x = Math.sin(a) * 2.6;
    p.position.z = Math.cos(a) * 2.6;
    g.add(p);
  }
  return g;
}

const FABRIQUES = { personne, voiture, kiosque };

function decor(scene) {
  const sol = new THREE.Mesh(new THREE.CircleGeometry(420, 48), matiere(0x86a558));
  sol.rotation.x = -Math.PI / 2;
  sol.receiveShadow = true;
  scene.add(sol);

  // Parcelles, pour sentir la vitesse et la hauteur.
  const teintes = [0x7a994d, 0x93b065, 0x6f8e46, 0xa9b56a];
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4;
    const r = 70 + i * 8;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(34 + (i % 4) * 12, 26 + (i % 3) * 14), matiere(teintes[i % 4]));
    p.rotation.set(-Math.PI / 2, 0, a);
    p.position.set(Math.sin(a) * r, 0.01 + i * 0.002, -Math.cos(a) * r);
    scene.add(p);
  }

  // Allée en ellipse autour du kiosque.
  const forme = new THREE.Shape().absellipse(0, 0, 29, 18, 0, Math.PI * 2);
  forme.holes.push(new THREE.Path().absellipse(0, 0, 22, 11, 0, Math.PI * 2));
  const allee = new THREE.Mesh(new THREE.ShapeGeometry(forme, 64), matiere(0xdccba4));
  allee.rotation.x = -Math.PI / 2;
  allee.position.set(0, 0.1, -34);
  allee.receiveShadow = true;
  const entree = new THREE.Mesh(new THREE.PlaneGeometry(5, 20), matiere(0xdccba4));
  entree.rotation.x = -Math.PI / 2;
  entree.position.set(0, 0.09, -8);
  entree.receiveShadow = true;
  scene.add(allee, entree);

  // Point de décollage.
  const aire = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32), matiere(0x0b3bd9));
  aire.rotation.x = -Math.PI / 2;
  aire.position.y = 0.12;
  const anneau = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 32), matiere(0xffffff));
  anneau.rotation.x = -Math.PI / 2;
  anneau.position.y = 0.13;
  scene.add(aire, anneau);

  // Arbres, toujours aux mêmes places.
  const troncs = [];
  for (let i = 0; i < 90; i++) {
    const a = i * 2.39996;
    const r = 16 + i * 2.1;
    const x = Math.sin(a) * r;
    const y = 34 + Math.cos(a) * r;
    const surAllee = ((x / 33) ** 2 + ((y - 34) / 22) ** 2) < 1;
    if (surAllee || (Math.abs(x) < 9 && y < 22 && y > -20) || Math.hypot(x + 15, y - 50) < 7) continue;
    troncs.push([x, y, 0.8 + ((i * 37) % 50) / 70]);
  }
  const tronc = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 2.4, 6), matiere(0x6d5136), troncs.length);
  const bas = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.1, 1), matiere(0x3f6b34), troncs.length);
  const haut = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.5, 1), matiere(0x55843f), troncs.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  troncs.forEach(([x, y, e], i) => {
    const s = new THREE.Vector3(e, e, e);
    tronc.setMatrixAt(i, m.compose(new THREE.Vector3(x, 1.2 * e, -y), q, s));
    bas.setMatrixAt(i, m.compose(new THREE.Vector3(x, 3.4 * e, -y), q, s));
    haut.setMatrixAt(i, m.compose(new THREE.Vector3(x + 0.4 * e, 5 * e, -y - 0.3 * e), q, s));
  });
  bas.castShadow = haut.castShadow = true;
  scene.add(tronc, bas, haut);
}

export class Vue {
  // taille : [largeur, hauteur] fixe, sinon celle du canvas à l'écran
  constructor(canvas, { taille = null } = {}) {
    this.canvas = canvas;
    this.taille = taille;
    this.rendu = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.rendu.setPixelRatio(taille ? 1 : Math.min(globalThis.devicePixelRatio || 1, 2));
    this.rendu.shadowMap.enabled = true;
    this.rendu.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xb9d3e6);
    this.scene.fog = new THREE.Fog(0xb9d3e6, 140, 400);
    this.camera = new THREE.PerspectiveCamera(CHAMP, 1, 0.1, 600);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(new THREE.HemisphereLight(0xe8f3ff, 0x6b7f48, 1.7));
    const soleil = new THREE.DirectionalLight(0xfff0d2, 2.4);
    soleil.position.set(45, 60, 5);
    soleil.target.position.set(0, 0, -34);
    soleil.castShadow = true;
    soleil.shadow.mapSize.set(2048, 2048);
    Object.assign(soleil.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, far: 200 });
    this.scene.add(soleil, soleil.target);
    decor(this.scene);

    this.temps = 0;
    this.sujets = SUJETS.map((s) => {
      const objet = FABRIQUES[s.genre](s);
      this.scene.add(objet);
      return { ...s, objet, x: 0, y: 0, vx: 0, vy: 0 };
    });
    this.tick(0);
  }

  tick(dt) {
    this.temps += dt;
    for (const s of this.sujets) {
      [s.x, s.y] = s.trajet(this.temps);
      const [x2, y2] = s.trajet(this.temps + 0.05);
      s.vx = (x2 - s.x) / 0.05;
      s.vy = (y2 - s.y) / 0.05;
      const vitesse = Math.hypot(s.vx, s.vy);
      s.objet.position.set(s.x, s.genre === 'personne' ? 0.1 : 0, -s.y);
      if (vitesse > 0.05) s.objet.rotation.y = Math.atan2(s.vx, -s.vy);
      s.objet.userData.membres?.forEach((m, i) => {
        m.rotation.x = vitesse > 0.05 ? Math.sin(this.temps * (3 + vitesse * 2)) * 0.6 * (i < 2 ? 1 : -1) : 0;
      });
    }
  }

  placer(d) {
    const [l, h] = this.taille ?? [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!l || !h) return false;
    if (this.l !== l || this.h !== h) {
      this.l = l;
      this.h = h;
      this.rendu.setSize(l, h, false);
      this.camera.aspect = l / h;
    }
    this.camera.position.set(d.x, d.z + 0.25, -d.y);
    this.camera.rotation.set(d.nacelle * RAD, -d.cap * RAD, 0);
    this.camera.fov = (2 * Math.atan(Math.tan((CHAMP * RAD) / 2) / d.zoom)) / RAD;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    return true;
  }

  rendre(d) {
    if (this.placer(d)) this.rendu.render(this.scene, this.camera);
  }

  // Rectangle du sujet, en fractions de l'image, ou null s'il est hors champ.
  cadrer(s) {
    const c = this.l ? this.cadrerPixels(s) : null;
    return c && { x: c.x / this.l, y: c.y / this.h, largeur: c.largeur / this.l, hauteur: c.hauteur / this.h };
  }

  cadrerPixels(s) {
    const centre = new THREE.Vector3(s.x, s.hauteur / 2, -s.y);
    const vue = centre.clone().applyMatrix4(this.camera.matrixWorldInverse);
    if (vue.z > -0.5) return null;
    const p = centre.project(this.camera);
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return null;
    const pxParMetre = this.h / (2 * Math.tan((this.camera.fov * RAD) / 2) * -vue.z);
    const largeur = Math.max(34, s.rayon * 2.4 * pxParMetre);
    const hauteur = Math.max(44, s.hauteur * 1.25 * pxParMetre);
    const cx = ((p.x + 1) / 2) * this.l;
    const cy = ((1 - p.y) / 2) * this.h;
    return { x: cx - largeur / 2, y: cy - hauteur / 2, largeur, hauteur };
  }

  // (u, v) : position dans l'image, entre 0 et 1
  toucher(u, v) {
    const [px, py] = [u * this.l, v * this.h];
    let choix = null;
    let mieux = Infinity;
    for (const s of this.sujets) {
      const c = this.cadrerPixels(s);
      if (!c) continue;
      const marge = 12;
      if (px < c.x - marge || px > c.x + c.largeur + marge || py < c.y - marge || py > c.y + c.hauteur + marge) continue;
      const ecart = Math.hypot(px - c.x - c.largeur / 2, py - c.y - c.hauteur / 2) / Math.max(c.largeur, c.hauteur);
      if (ecart < mieux) { mieux = ecart; choix = s; }
    }
    return choix;
  }

  // Personnes qui correspondent à une description de vêtements.
  chercher({ haut, bas }) {
    return this.sujets.filter((s) => s.genre === 'personne' && (!haut || s.haut === haut) && (!bas || s.bas === bas));
  }
}
