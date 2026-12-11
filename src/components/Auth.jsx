import { useState } from 'react';
import { ArrowRight, Check, LockKeyhole, Eye, ShieldCheck } from 'lucide-react';
import { api, setCsrfToken } from '../api.js';
import Modal from './Modal.jsx';

export function Brand({ large = false }) {
  return <div className={`brand ${large ? 'large' : ''}`}><img src="/fabriq-logo.png" alt="fabrIQ — An Analog & MEIL JV" width="8000" height="2958" /></div>;
}

export function Login({ onLogin, notice }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    const fields = new FormData(event.currentTarget);
    try {
      const session = await api('/auth/login', { method: 'POST', body: { email: fields.get('email').trim(), password: fields.get('password') }, auth: false });
      setCsrfToken(session.csrfToken); onLogin(session.user);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <main className="login-page joint">
    <section className="login-story" aria-label="fabrIQ and MEIL Tech Ventures">
      <div className="story-band fabriq"><img className="story-logo fabriq" src="/brand/fabriq-wordmark-white.svg" alt="fabrIQ" /><span className="story-tag">An Analog and MEIL company</span></div>
      <div className="story-band mtv"><div className="mtv-lockup"><img src="/brand/mtv-symbol-reversed.png" alt="" /><span>MEIL Tech<br />Ventures</span></div></div>
      <div className="login-copy"><span className="eyebrow light">One team, two companies</span><h1>Every task,<br />every person,<br />in one place.</h1><div className="login-points"><span><Check size={17} /> fabrIQ and MTV, side by side</span><span><Check size={17} /> Your workspace in your company's colours</span><span><Check size={17} /> Clear owners. Clear next steps.</span></div></div>
      <span className="story-footer">fabrIQ × MTV Task Tracker</span>
    </section>
    <section className="login-form-side"><div className="login-card"><div className="brand-pair" aria-hidden="true"><span className="pair fabriq"><img src="/brand/fabriq-q-forest.svg" alt="" />fabrIQ</span><span className="pair-join">×</span><span className="pair mtv"><img src="/brand/mtv-symbol-colour.png" alt="" />MTV</span></div><h2>Welcome back</h2><p>Sign in with your work email. We'll open your company's workspace.</p>{notice && <div className="notice">{notice}</div>}<form onSubmit={submit}>
      <label>Work email<input name="email" type="email" autoComplete="username" placeholder="name@company.com" maxLength={254} required autoFocus /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" minLength={1} maxLength={128} required /></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="button primary login-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></button>
    </form><div className="login-help"><ShieldCheck size={16} /><p>Need access or a password reset?<br />Ask your admin.</p></div></div></section>
  </main>;
}

export function PasswordForm({ user, onChanged, onCancel, onLogout }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const required = user.mustChangePassword;
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (fields.get('newPassword') !== fields.get('confirmPassword')) { setError('New passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const session = await api('/auth/password', { method: 'POST', body: { currentPassword: fields.get('currentPassword'), newPassword: fields.get('newPassword') } });
      setCsrfToken(session.csrfToken); onChanged(session.user);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  const content = <form onSubmit={submit} className="form-stack">
    <label>{required ? 'Temporary password' : 'Current password'}<input type="password" name="currentPassword" autoComplete="current-password" maxLength={128} required autoFocus /></label>
    <label>New password<input type="password" name="newPassword" aria-label="New password" autoComplete="new-password" minLength={12} maxLength={128} required /><small>Use at least 12 characters. A phrase is easy to remember.</small></label>
    <label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="form-actions"><button className="button" type="button" onClick={required ? onLogout : onCancel} disabled={busy}>{required ? 'Sign out' : 'Cancel'}</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button></div>
  </form>;
  return required ? <main className="password-page"><Brand large /><section className="password-card"><span className="eyebrow">Your account</span><h1>Make it your password.</h1><p>Hi {user.name}. Replace your temporary password before you open the tracker.</p>{content}</section></main> : <Modal title="Change password" subtitle="Other signed-in sessions will be signed out." onClose={onCancel} busy={busy}>{content}</Modal>;
}
