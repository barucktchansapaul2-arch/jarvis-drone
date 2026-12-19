// Serveur du relais sur PC : node serveur.js
//   http://localhost:8130/             Jarvis
//   http://localhost:8130/relais.html  relais avec le drone virtuel
// Le réseau local n'a accès qu'à /reponse (port 8131), avec un jeton à usage unique.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RACINE = fileURLToPath(new URL('./public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
const PIXEL = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');
const JETON = /^[A-Za-z0-9_-]{20,64}$/;
const REPONSE = /^[A-Za-z0-9_-]{20,8000}$/;

export function adresseLocale(interfaces = networkInterfaces()) {
  const toutes = Object.entries(interfaces).flatMap(([nom, liste]) => liste.map((a) => ({ nom, ...a })))
    .filter((a) => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address));
  return (toutes.find((a) => /wi-?fi|wlan/i.test(a.nom)) ?? toutes.find((a) => !/vethernet|virtual|wsl/i.test(a.nom)))?.address ?? null;
}

export function creerServeurs({ portReponse = 8131, attente = 20000 } = {}) {
  let attendu = null; // { jeton, reponse, reveiller }
  const texte = (res, code, corps = '') => res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end(corps);

  // Une page d'un autre site ne doit pas pouvoir agir sur le relais.
  const memeSite = ({ headers: h }) => (h['sec-fetch-site'] ? h['sec-fetch-site'] === 'same-origin' : !h.origin || h.origin === `http://${h.host}`);

  const local = createServer(async (req, res) => {
    try {
      // Seule une page ouverte sur ce PC peut parler à cette partie.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return texte(res, 403);
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/local/') && !memeSite(req)) return texte(res, 403);
      if (url.pathname === '/local/adresse') return texte(res, 200, JSON.stringify({ ip: adresseLocale(), port: portReponse }));
      if (url.pathname === '/local/jeton' && req.method === 'POST') {
        let jeton = '';
        for await (const bout of req) { jeton += bout; if (jeton.length > 100) return texte(res, 400); }
        if (!JETON.test(jeton)) return texte(res, 400);
        attendu?.reveiller?.();
        attendu = { jeton, reponse: null, reveiller: null };
        return texte(res, 204);
      }
      if (url.pathname === '/local/reponse') {
        const moi = attendu;
        if (!moi || url.searchParams.get('j') !== moi.jeton) return texte(res, 404);
        if (!moi.reponse) {
          await new Promise((suite) => { const m = setTimeout(suite, attente); moi.reveiller = () => { clearTimeout(m); suite(); }; });
        }
        return moi.reponse ? texte(res, 200, moi.reponse) : texte(res, 204);
      }
      const chemin = decodeURIComponent(url.pathname);
      const fichier = normalize(join(RACINE, chemin.endsWith('/') ? `${chemin}index.html` : chemin));
      if (!fichier.startsWith(RACINE.endsWith(sep) ? RACINE : RACINE + sep)) return texte(res, 404, 'Introuvable');
      const contenu = await readFile(fichier);
      res.writeHead(200, { 'Content-Type': TYPES[extname(fichier)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(contenu);
    } catch {
      texte(res, 404, 'Introuvable');
    }
  });

  const reseau = createServer((req, res) => {
    const url = URL.parse(req.url, 'http://x');
    const [j, r] = [url?.searchParams.get('j'), url?.searchParams.get('r')];
    if (req.method !== 'GET' || url?.pathname !== '/reponse' || !attendu || j !== attendu.jeton || !REPONSE.test(r ?? '')) return texte(res, 404, 'Code périmé. Scanne le nouveau code du relais.');
    if (attendu.reponse && attendu.reponse !== r) return texte(res, 409, 'Ce code a déjà servi. Scanne le nouveau code du relais.');
    if (!attendu.reponse) { attendu.reponse = r; attendu.reveiller?.(); }
    if (/text\/html/.test(req.headers.accept ?? '')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        .end('<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width"><title>Jarvis</title><body style="font:600 24px system-ui;padding:32px"><p>C’est bon. Ferme cet onglet et reviens sur Jarvis.</p>');
    } else res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store' }).end(PIXEL);
  });
  return { local, reseau };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 8130;
  const { local, reseau } = creerServeurs();
  local.listen(port, '127.0.0.1', () => console.log(`Jarvis : http://localhost:${port}  ·  relais : http://localhost:${port}/relais.html`));
  reseau.on('error', (e) => console.error(`Le relais ne peut pas écouter sur le réseau : ${e.message}`));
  reseau.listen(8131, '0.0.0.0');
}
