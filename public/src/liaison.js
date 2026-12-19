// Connexion WebRTC directe entre l'iPhone et le relais, sans serveur extérieur.
const PRIVEE = /^http:\/\/(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}:\d{2,5}$/;
const JETON = /^[A-Za-z0-9_-]{20,64}$/;
const ATTENTE_ADRESSES = 2500; // ms

// ---------- Texte compressé pour le QR ----------
const versBase64 = (octets) => btoa(Array.from(octets, (o) => String.fromCharCode(o)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const depuisBase64 = (texte) => Uint8Array.from(atob(texte.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const traverser = async (octets, flux) => new Uint8Array(await new Response(new Blob([octets]).stream().pipeThrough(flux)).arrayBuffer());

export async function compresser(texte) {
  return versBase64(await traverser(new TextEncoder().encode(texte), new CompressionStream('deflate-raw')));
}
export async function decompresser(texte) {
  return new TextDecoder().decode(await traverser(depuisBase64(texte), new DecompressionStream('deflate-raw')));
}

export function nouveauJeton() {
  return versBase64(crypto.getRandomValues(new Uint8Array(24)));
}

// Les navigateurs cachent l'adresse locale derrière un nom « .local » : on remet la vraie.
// Le TCP est inutile ici et alourdit le QR.
export function preparerSdp(sdp, ip) {
  return sdp.split('\r\n')
    .filter((l) => !/^a=candidate:.* tcp /i.test(l) && (!l.startsWith('a=extmap') || l.includes('transport-wide-cc')))
    .map((l) => (ip && l.startsWith('a=candidate:') ? l.replace(/ [0-9a-f-]+\.local /i, ` ${ip} `) : l))
    .join('\r\n');
}

// Invitation lue dans l'adresse : { sdp, url, jeton }, ou null si elle est douteuse.
export async function lireInvitation(hash) {
  const code = /^#relais=([A-Za-z0-9_-]{20,6000})$/.exec(hash)?.[1];
  if (!code) return null;
  try {
    const { s: sdp, u: url, j: jeton } = JSON.parse(await decompresser(code));
    if (typeof sdp !== 'string' || !PRIVEE.test(url) || !JETON.test(jeton)) return null;
    // Toutes les adresses proposées doivent être celle qu'on montre à l'utilisateur.
    const adresses = [...sdp.matchAll(/^a=candidate:(.*)$/gm)].map((c) => c[1].split(' ')[4]);
    return adresses.length && adresses.every((a) => a === new URL(url).hostname) ? { sdp, url, jeton } : null;
  } catch {
    return null;
  }
}

function adressesPretes(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((pret) => {
    const fin = setTimeout(pret, ATTENTE_ADRESSES);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(fin); pret(); }
    });
  });
}

// ---------- Relais ----------
export async function inviter({ flux, ip, port, adresseJarvis }) {
  const pc = new RTCPeerConnection();
  const ordres = pc.createDataChannel('ordres');
  const pouls = pc.createDataChannel('pouls', { ordered: false, maxRetransmits: 0 });
  const piste = flux?.getVideoTracks()[0];
  if (piste) {
    piste.contentHint = 'motion';
    const t = pc.addTransceiver(piste, { direction: 'sendonly', streams: [flux] });
    const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
    // Un seul format, pour un QR plus petit : H.264, décodé par la puce de l'iPhone, sinon VP8.
    const choisi = codecs.find((c) => /h264/i.test(c.mimeType) && /42e01f/i.test(c.sdpFmtpLine) && /packetization-mode=1/.test(c.sdpFmtpLine))
      ?? codecs.find((c) => /vp8/i.test(c.mimeType));
    if (choisi) t.setCodecPreferences([choisi]);
  }
  await pc.setLocalDescription();
  await adressesPretes(pc);
  const jeton = nouveauJeton();
  const code = await compresser(JSON.stringify({ s: preparerSdp(pc.localDescription.sdp, ip), u: `http://${ip}:${port}`, j: jeton }));
  return {
    pc, ordres, pouls, jeton, lien: `${adresseJarvis}#relais=${code}`,
    async accepter(reponse) {
      // Démarre net tout de suite, au lieu de monter lentement en qualité.
      const sdp = (await decompresser(reponse)).replace(/^(a=fmtp:\d+ .*packetization-mode[^\r\n]*)/m, '$1;x-google-start-bitrate=3000;x-google-min-bitrate=800');
      await pc.setRemoteDescription({ type: 'answer', sdp });
      const envoi = pc.getSenders().find((e) => e.track);
      if (!envoi) return;
      const reglages = envoi.getParameters();
      for (const e of reglages.encodings) e.maxBitrate = 6_000_000;
      reglages.degradationPreference = 'maintain-resolution';
      await envoi.setParameters(reglages).catch(() => {});
    },
  };
}

// ---------- iPhone ----------
export async function rejoindre({ sdp, url, jeton }, surFlux) {
  const pc = new RTCPeerConnection();
  const canaux = {};
  const ouverts = new Promise((pret) => {
    pc.ondatachannel = ({ channel }) => {
      canaux[channel.label] = channel;
      const verifier = () => { if (canaux.ordres?.readyState === 'open' && canaux.pouls?.readyState === 'open') pret(canaux); };
      channel.onopen = verifier;
      verifier();
    };
  });
  pc.ontrack = (e) => surFlux(e.streams[0] ?? new MediaStream([e.track]));
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription();
  await adressesPretes(pc);
  const reponse = await compresser(preparerSdp(pc.localDescription.sdp));
  return { pc, ouverts, adresseReponse: `${url}/reponse?j=${jeton}&r=${reponse}` };
}
