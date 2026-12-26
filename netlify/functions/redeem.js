import { getStore } from "@netlify/blobs";
import crypto from "crypto";

const PRO_SECRET_OBF = 'VFgtRVhQUkVTUy1QUk8tMjAyNi1TRUNSRVQ=';
const PRO_DURACION_TRIMESTRAL_MS = 90 * 24 * 60 * 60 * 1000;

function getSecret() {
  return Buffer.from(PRO_SECRET_OBF, 'base64').toString('utf8');
}

function hmacShort8(payload) {
  return crypto.createHmac('sha256', getSecret()).update(payload).digest('hex').slice(0, 8).toUpperCase();
}

export default async (req, context) => {
  const headers = { 'content-type': 'application/json' };

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers });
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'JSON inválido' }), { status: 400, headers });
  }

  const codigo = String(body.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
  const deviceId = String(body.deviceId || '').trim().slice(0, 80);

  const match = codigo.match(/^TE-(T|V)-([A-Z0-9]{6})-([0-9A-F]{8})$/);
  if (!match) {
    return new Response(JSON.stringify({ ok: false, error: 'Formato inválido' }), { status: 400, headers });
  }
  if (!deviceId) {
    return new Response(JSON.stringify({ ok: false, error: 'Falta identificador del dispositivo' }), { status: 400, headers });
  }

  const planCode = match[1];
  const serial = match[2];
  const sig = match[3];
  const payload = `TE-${planCode}-${serial}`;

  if (sig !== hmacShort8(payload)) {
    return new Response(JSON.stringify({ ok: false, error: 'Código incorrecto o alterado' }), { status: 400, headers });
  }

  try {
    const store = getStore('transfexpress-licencias');
    let lic = null;
    const raw = await store.get(serial);
    if (raw) {
      try { lic = JSON.parse(raw); } catch (e) { lic = null; }
    }

    if (!lic) {
      const now = Date.now();
      const plan = planCode === 'T' ? 'trimestral' : 'vida';
      const expiresAt = plan === 'trimestral' ? now + PRO_DURACION_TRIMESTRAL_MS : null;
      lic = { plan, serial, activatedAt: now, expiresAt, codigo, deviceId };
      await store.set(serial, JSON.stringify(lic));
    } else {
      if (lic.deviceId && lic.deviceId !== deviceId) {
        return new Response(JSON.stringify({ ok: false, error: 'Este código ya está activado en otro dispositivo' }), { status: 403, headers });
      }
      if (!lic.deviceId) {
        lic.deviceId = deviceId;
        await store.set(serial, JSON.stringify(lic));
      }
    }

    const { deviceId: _dev, ...licenciaPublica } = lic;
    return new Response(JSON.stringify({ ok: true, licencia: licenciaPublica }), { status: 200, headers });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'Error interno: ' + e.message }), { status: 500, headers });
  }
};
