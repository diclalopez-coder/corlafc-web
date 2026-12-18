'use strict';

const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const GRAPH = 'https://graph.microsoft.com/v1.0';
const sha = value => createHash('sha256').update(value).digest();
const encode = encodeURIComponent;
const pending = { ok: true, pending: true };
const confirmed = { ok: true };

// El formulario público envía JSON desde el mismo origen. Un flujo de Forms
// usa una credencial separada que nunca debe estar en el navegador.
function allowed(headers, secret, formsOnly) {
  const { authorization, origin, host } = headers;
  if (authorization || !origin || formsOnly) {
    return Boolean(secret?.length >= 32 && typeof authorization === 'string' &&
      timingSafeEqual(sha(authorization), sha('Bearer ' + secret)));
  }
  return Boolean(host && (origin === 'https://' + host ||
    (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && origin === 'http://' + host)));
}

function contact(body) {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 3) return;
  const clean = (value, max) => typeof value === 'string' &&
    !/[\u0000-\u001f\u007f\u2028\u2029]/.test(value) && value.trim().length <= max
    ? value.trim() : '';
  const nombre = clean(body.nombre, 120);
  const empresa = clean(body.empresa, 120);
  const correo = clean(body.correo, 254).toLowerCase();
  if (!/[\p{L}\p{N}]/u.test(nombre) || !/[\p{L}\p{N}]/u.test(empresa)) return;
  if (!/^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(correo) ||
    correo.startsWith('.') || correo.includes('..') || correo.includes('.@') ||
    correo.split('@')[1].split('.').some(x => x.length > 63 || x.startsWith('-') || x.endsWith('-'))) return;
  return { Title: nombre, Correo: correo, Empresa: empresa, Clave: sha('CORLAFC-2027:' + correo).toString('hex') };
}

async function connect(env) {
  const { MS365_TENANT_ID: tenant, MS365_CLIENT_ID: client, MS365_CLIENT_SECRET: secret,
    CORLAFC_2027_SITE_ID: site, CORLAFC_2027_LIST_ID: list, CORLAFC_2027_MAILBOX: mailbox } = env;
  if (![tenant, client, secret, site, list, mailbox].every(x => x?.trim())) throw new Error();

  const token = await fetch('https://login.microsoftonline.com/' + encode(tenant) + '/oauth2/v2.0/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default',
      client_id: client, client_secret: secret })
  });
  if (!token.ok) throw new Error();
  const { access_token } = await token.json();
  if (!access_token) throw new Error();

  async function graph(path, method = 'GET', data, etag) {
    const headers = { Authorization: 'Bearer ' + access_token, Prefer: 'IdType="ImmutableId"' };
    if (data) headers['Content-Type'] = 'application/json';
    if (etag) headers['If-Match'] = etag;
    const response = await fetch(GRAPH + path, {
      method, headers, redirect: 'error', body: JSON.stringify(data), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw Object.assign(new Error(), { status: response.status });
    if (path.endsWith('/send')) {
      if (response.status !== 202) throw new Error();
      return;
    }
    return response.json();
  }

  const base = '/sites/' + encode(site) + '/lists/' + encode(list);
  const columns = await graph(base + '/columns?$select=name,indexed,enforceUniqueValues');
  if (!columns.value.some(c => c.name === 'Clave' && c.indexed === true && c.enforceUniqueValues === true)) {
    throw new Error();
  }
  return { graph, items: base + '/items', messages: '/users/' + encode(mailbox) + '/messages' };
}

async function register(fields, { graph, items, messages }) {
  const lookup = async () => {
    const query = new URLSearchParams({ '$expand': 'fields', '$filter': "fields/Clave eq '" + fields.Clave + "'" });
    const { value } = await graph(items + '?' + query);
    if (value.length > 1 || (value[0] && value[0].fields.Clave !== fields.Clave)) throw new Error();
    return value[0];
  };
  const patch = async (item, update) => {
    const etag = item.eTag || item['@odata.etag'];
    if (!etag || etag === '*' || !item.id) throw new Error();
    try {
      await graph(items + '/' + encode(item.id) + '/fields', 'PATCH', update, etag);
      return true;
    } catch (error) {
      if (error.status === 412) return false;
      throw error;
    }
  };

  // La unicidad en SharePoint decide quién crea el contacto incluso si varias
  // instancias leen una lista vacía a la vez. El primer registro es el válido.
  let item = await lookup();
  if (!item) {
    try {
      await graph(items, 'POST', { fields: { ...fields, Estado: 'Pendiente' } });
    } catch (error) {
      item = await lookup();
      if (!item) throw error;
    }
    item ??= await lookup();
    if (!item) throw new Error();
  }
  const current = item.fields;
  if (current.Correo !== fields.Correo) throw new Error();
  if (current.Estado === 'Aceptada') return confirmed;

  async function markAccepted(id) {
    try {
      const latest = await lookup();
      if (latest?.fields.Estado === 'Enviando' && latest.fields.Borrador === id) {
        await patch(latest, { Estado: 'Aceptada' });
      }
    } catch {
      // Una nueva consulta puede conciliar la copia de Enviados sin reenviar.
      console.warn('CORLAFC 2027: conciliación de Outlook pendiente.');
    }
    return confirmed;
  }

  if (current.Estado === 'Enviando' && current.Borrador) {
    try {
      const copy = await graph(messages + '/' + encode(current.Borrador) + '?$select=isDraft,sentDateTime');
      if (copy.isDraft === false && copy.sentDateTime) return markAccepted(current.Borrador);
    } catch { /* La copia enviada puede tardar en estar disponible. */ }
    return pending;
  }

  // Solo es recuperable automáticamente la fase previa al envío.
  const expired = Date.parse(item.lastModifiedDateTime) < Date.now() - 120000;
  if (current.Estado !== 'Pendiente' && !(current.Estado === 'Preparando' && expired)) return pending;
  const reservation = randomUUID();
  if (!await patch(item, { Estado: 'Preparando', Reserva: reservation })) return pending;
  const owner = await lookup();
  if (owner?.fields.Reserva !== reservation || owner.fields.Estado !== 'Preparando') return pending;

  const draft = await graph(messages, 'POST', {
    subject: 'Recibimos tu solicitud del programa del XIII CORLAFC 2027',
    body: { contentType: 'Text', content: [
      'Gracias por solicitar el programa del XIII CORLAFC 2027.',
      'Te lo enviaremos a este correo cuando esté disponible.',
      'El congreso tendrá lugar del 17 al 20 de junio de 2027 en W Punta Cana, República Dominicana.',
      'Esta solicitud no reserva un cupo en el congreso.',
      'CESINTERNACIONAL · https://www.corlafc.com/'
    ].join('\n\n') },
    toRecipients: [{ emailAddress: { address: fields.Correo } }]
  });
  if (!draft.id || draft.isDraft !== true) throw new Error();
  // El identificador inmutable y la reserva de envío se guardan ANTES de
  // entregar el mensaje a Outlook. Ni un timeout ni un reintento lo duplican.
  try {
    if (!await patch(owner, { Estado: 'Enviando', Borrador: draft.id })) return pending;
  } catch (error) {
    // Si solo se perdió la respuesta del PATCH, esta misma ejecución aún
    // no ha llamado a /send. Ningún otro solicitante puede tomar su turno.
    const check = (await lookup())?.fields;
    if (check?.Estado !== 'Enviando' || check.Reserva !== reservation || check.Borrador !== draft.id) throw error;
  }
  try {
    await graph(messages + '/' + encode(draft.id) + '/send', 'POST');
  } catch {
    console.warn('CORLAFC 2027: verificar el estado del borrador antes de intervenir.');
    return pending;
  }
  return markAccepted(draft.id);
}

module.exports = async function programa2027(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const fail = (status, error) => res.status(status).json({ ok: false, error });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(405, 'method');
  }
  if (!allowed(req.headers, process.env.CORLAFC_2027_FLOW_SECRET, process.env.CORLAFC_2027_FORM_URL?.trim())) {
    return fail(403, 'origin');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'])) return fail(415, 'type');
  if (Number(req.headers['content-length']) > 4096) return fail(413, 'size');
  let fields;
  try {
    const body = req.body;
    fields = contact(typeof body === 'string' ? JSON.parse(body) : body);
  } catch { /* JSON inválido */ }
  if (!fields) return fail(400, 'invalid');
  try {
    const result = await register(fields, await connect(process.env));
    return res.status(result.pending ? 202 : 200).json(result);
  } catch (error) {
    console.warn('CORLAFC 2027: servicio de registro no disponible.', Number(error.status) || 0);
    return fail(503, 'unavailable');
  }
};
