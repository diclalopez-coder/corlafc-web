'use strict';

// Solo se devuelve la URL pública de respuesta. Ningún secreto sale del servidor.
module.exports = function formulario(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method' });
  }
  const env = process.env;
  const unavailable = () => res.status(503).json({ error: 'unavailable' });
  const keys = ['MS365_TENANT_ID', 'MS365_CLIENT_ID', 'MS365_CLIENT_SECRET',
    'CORLAFC_2027_SITE_ID', 'CORLAFC_2027_LIST_ID', 'CORLAFC_2027_MAILBOX'];
  if (!keys.some(k => env[k]?.trim()) && !env.CORLAFC_2027_FORM_URL) {
    return res.status(200).json({ mode: 'email' });
  }
  if (!keys.every(k => env[k]?.trim())) return unavailable();
  if (env.CORLAFC_2027_FORM_URL) {
    let url;
    try { url = new URL(env.CORLAFC_2027_FORM_URL); } catch { return unavailable(); }
    const domains = ['forms.office.com', 'forms.microsoft.com', 'forms.cloud.microsoft'];
    const valid = domains.includes(url.hostname) && (/^\/r\/[a-z0-9_-]+\/?$/i.test(url.pathname) ||
      (/^\/pages\/responsepage\.aspx$/i.test(url.pathname) && url.searchParams.get('id')));
    if (url.protocol !== 'https:' || !valid || url.username || url.password || url.port) return unavailable();
    if (env.CORLAFC_2027_FLOW_SECRET?.length < 32 || !env.CORLAFC_2027_FLOW_SECRET) return unavailable();
    return res.status(200).json({ mode: 'forms', url: url.href });
  }
  return res.status(200).json({ mode: 'direct' });
};

