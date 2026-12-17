import nodemailer from 'nodemailer';

let transport;
/** Sends one email through the configured SMTP mailbox. Without one, development prints it to the log instead. */
export async function sendMail(config, { to, subject, text, html }) {
  // Browser tests read sent emails from an in-memory outbox instead.
  if (config.mailOutbox) { config.mailOutbox.push({ to, subject, text }); return; }
  if (!config.mail) {
    if (config.production) throw new Error('Email is not set up.');
    console.log(`\n[mail] To: ${to}\n[mail] ${subject}\n${text}\n`);
    return;
  }
  if (config.mail.provider === 'graph') return sendWithGraph(config.mail, { to, subject, text, html });
  transport ||= nodemailer.createTransport({
    host: config.mail.host, port: config.mail.port, secure: config.mail.port === 465,
    auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
  });
  await transport.sendMail({ from: config.mail.from, to, subject, text, html });
}

// Microsoft 365: the app signs in with its own Entra ID registration (client credentials) and sends as the mailbox.
// IT limits the registration to that one mailbox, so it can't send as anyone else.
let graphToken = null;
async function graphAccessToken(mail, fetcher) {
  if (graphToken && graphToken.expires > Date.now() + 60000) return graphToken.value;
  const response = await fetcher(`https://login.microsoftonline.com/${encodeURIComponent(mail.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: mail.clientId, client_secret: mail.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error(`Microsoft sign-in failed (${response.status}${body.error ? `: ${body.error}` : ''}).`);
  graphToken = { value: body.access_token, expires: Date.now() + Number(body.expires_in || 3600) * 1000 };
  return graphToken.value;
}
export async function sendWithGraph(mail, { to, subject, text, html }, fetcher = fetch) {
  const token = await graphAccessToken(mail, fetcher);
  // MAIL_FROM may be written as "Name <address>"; Graph wants the mailbox address.
  const mailbox = (mail.from.match(/<([^>]+)>/)?.[1] || mail.from).trim();
  const response = await fetcher(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/sendMail`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject, body: html ? { contentType: 'HTML', content: html } : { contentType: 'Text', content: text }, toRecipients: [{ emailAddress: { address: to } }] }, saveToSentItems: false }),
  });
  if (response.status === 401) graphToken = null;
  if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(`Microsoft couldn’t send the email (${response.status}${body.error?.code ? `: ${body.error.code}` : ''}).`); }
}
export const resetGraphToken = () => { graphToken = null; };
