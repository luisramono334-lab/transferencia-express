const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const PRO_SECRET_OBF = 'VFgtRVhQUkVTUy1QUk8tMjAyNi1TRUNSRVQ=';
const PRO_DURACION_TRIMESTRAL_MS = 90 * 24 * 60 * 60 * 1000;

function getSecret() {
  return Buffer.from(PRO_SECRET_OBF, 'base64').toString('utf8');
}

function hmacShort8(payload) {
  return crypto
    .createHmac('sha256', getSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
}

exports.handler = async (event) => {
  const headers = { 'content-type': 'application/json' };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }) };
  }

  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch (e) {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'JSON inválido' }) };
  }

  const codigo = String(body.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
  const deviceId = String(body.deviceId || '').trim().slice(0, 80);

  const match = codigo.match(/^TE-(T|V)-([A-Z0-9]{6})-([0-9A-F]{8})$/);
  if (!match) {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Formato inválido' }) };
  }

  if (!deviceId) {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Falta identificador del dispositivo' }) };
  }

  const planCode = match[1];
  const serial = match[2];
  const sig = match[3];
  const payload = `TE-${planCode}-${serial}`;

  if (sig !== hmacShort8(payload)) {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Código incorrecto o alterado' }) };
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
        return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: 'Este código ya está activado en otro dispositivo' }) };
      }
      if (!lic.deviceId) {
        lic.deviceId = deviceId;
        await store.set(serial, JSON.stringify(lic));
      }
    }

    const { deviceId: _dev, ...licenciaPublica } = lic;
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, licencia: licenciaPublica }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Error interno: ' + e.message }) };
  }
};
