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
  transport ||= nodemailer.createTransport({
    host: config.mail.host, port: config.mail.port, secure: config.mail.port === 465,
    auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
  });
  await transport.sendMail({ from: config.mail.from, to, subject, text, html });
}
