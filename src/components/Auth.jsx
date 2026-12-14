import { useState } from 'react';
import { ArrowRight, Check, LockKeyhole, Eye, ShieldCheck } from 'lucide-react';
import { api, setCsrfToken } from '../api.js';
import Modal from './Modal.jsx';

export function Brand({ large = false, company }) {
  // Inside the workspace: the person's own company logo, colour version on the white top bar.
  if (company === 'mtv') return <div className="brand company-brand mtv"><img src="/brand/mtv-symbol-colour.png" alt="" /><span>MEIL Tech Ventures</span></div>;
  // The Super Admin's company-wide view shows both companies together.
  if (company === 'joint') return <div className="brand company-brand joint-brand"><span className="fabriq-lockup"><img src="/brand/fabriq-wordmark-forest.svg" alt="fabrIQ" /><small>An Analog &amp; MEIL JV</small></span><span className="pair-x" aria-hidden="true">×</span><img className="joint-mtv" src="/brand/mtv-symbol-colour.png" alt="MEIL Tech Ventures" /><span className="joint-mtv-name">MEIL Tech Ventures</span></div>;
  if (company === 'fabriq') return <div className="brand company-brand fabriq"><span className="fabriq-lockup"><img src="/brand/fabriq-wordmark-forest.svg" alt="fabrIQ" /><small>An Analog &amp; MEIL JV</small></span></div>;
  return <div className={`brand ${large ? 'large' : ''}`}><img src="/fabriq-logo.png" alt="fabrIQ — An Analog & MEIL JV" width="8000" height="2958" /></div>;
}

const COMPANY_KEY = 'tracker-company';
const remembered = () => { try { return localStorage.getItem(COMPANY_KEY) || ''; } catch { return ''; } };

export function Login({ onLogin, notice }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The person picks their company here; sign-in checks their work email belongs to it.
  const [company, setCompany] = useState(remembered);
  // First time here: create an account with your work email, then fill your profile.
  const [signup, setSignup] = useState(false);
  // The Super Admin shows both companies, so it signs in without choosing one.
  const [superAdmin, setSuperAdmin] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (!superAdmin && !company) { setError('Choose your company first.'); return; }
    const fields = new FormData(event.currentTarget);
    if (signup && fields.get('password') !== fields.get('confirmPassword')) { setError('Passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const session = await api(signup ? '/auth/signup' : '/auth/login', { method: 'POST', body: { email: fields.get('email').trim(), password: fields.get('password'), company: superAdmin ? 'joint' : company }, auth: false });
      if (!superAdmin) try { localStorage.setItem(COMPANY_KEY, company); } catch { /* remembering is only a convenience */ }
      setCsrfToken(session.csrfToken); onLogin(session.user);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <main className={`login-page joint ${superAdmin ? 'chose-joint' : company ? `chose-${company}` : ''}`}>
    <section className="login-story" aria-label="fabrIQ and MEIL Tech Ventures">
      {/* Two equal fields on a corner-to-corner diagonal: fabrIQ forest top-left, MTV navy bottom-right. */}
      <div className="story-half fabriq" aria-hidden="true"><span className="fabriq-loop" /></div>
      <div className="story-half mtv" aria-hidden="true"><span className="mtv-dots" /></div>
      <div className="story-lockup fabriq"><img src="/brand/fabriq-wordmark-white.svg" alt="fabrIQ" /><span>An Analog &amp; MEIL JV</span></div>
      <div className="story-lockup mtv"><img src="/brand/mtv-symbol-reversed.png" alt="" /><span>MEIL Tech Ventures</span></div>
      <div className="login-copy">
        <span className="accent-line" aria-hidden="true"><i /><i /></span>
        <h1>Two companies,<br /><strong>one shared tracker.</strong></h1>
        <p className="login-lede">Every task and every person across fabrIQ and MEIL Tech Ventures, in one place.</p>
        <div className="login-points"><span><i><Check size={15} /></i>Both companies, side by side</span><span><i><Check size={15} /></i>Your workspace in your company’s colours</span><span><i><Check size={15} /></i>Clear owners, clear next steps</span></div>
      </div>
    </section>
    <section className="login-form-side"><div className="login-card"><div className="brand-pair" aria-hidden="true"><span className="fabriq-lockup"><img src="/brand/fabriq-wordmark-forest.svg" alt="" className="pair-fabriq" /><small>An Analog &amp; MEIL JV</small></span><span className="pair-x">×</span><img src="/brand/mtv-symbol-colour.png" alt="" className="pair-mtv" /><span className="pair-mtv-name">MEIL Tech Ventures</span></div><h2>{superAdmin ? 'Super Admin sign-in' : signup ? 'Create your account' : 'Welcome back'}</h2><p>{superAdmin ? 'The company-wide view of fabrIQ and MEIL Tech Ventures.' : signup ? 'Choose your company and use your work email. You’ll add your details next.' : 'Choose your company, then sign in with your work email.'}</p>{notice && <div className="notice">{notice}</div>}<form onSubmit={submit}>
      {!superAdmin && <fieldset className="company-choice"><legend>Your company</legend>
        {[['fabriq', 'fabrIQ'], ['mtv', 'MEIL Tech Ventures']].map(([value, label]) => <label key={value} className={`company-option ${value} ${company === value ? 'selected' : ''}`}><input type="radio" name="company" value={value} aria-label={label} checked={company === value} onChange={() => { setCompany(value); setError(''); }} required />
          {value === 'fabriq' ? <span className="option-logo"><img className="fabriq-mark" src="/brand/fabriq-wordmark-forest.svg" alt="" /><small>An Analog &amp; MEIL JV</small></span> : <span className="option-logo"><img className="mtv-mark" src="/brand/mtv-symbol-colour.png" alt="" /><b>MEIL Tech<br />Ventures</b></span>}
          <span className="option-check" aria-hidden="true"><Check size={12} /></span></label>)}
      </fieldset>}
      <label>Work email<input name="email" type="email" autoComplete="username" placeholder="name@company.com" maxLength={254} required autoFocus /></label>
      {signup ? <>
        <label>Password<input name="password" type="password" autoComplete="new-password" placeholder="At least 12 characters" minLength={12} maxLength={128} required /><small>A phrase is easy to remember. You can change it later.</small></label>
        <label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
      </> : <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" minLength={1} maxLength={128} required /></label>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="button primary login-submit" disabled={busy}>{busy ? (signup ? 'Creating account…' : 'Signing in…') : signup ? 'Create account' : 'Sign in'}<ArrowRight size={17} /></button>
    </form>
    {!superAdmin && <p className="login-switch">{signup ? 'Already have an account?' : 'New here?'} <button type="button" className="link-button" onClick={() => { setSignup(!signup); setError(''); }}>{signup ? 'Sign in' : 'Create an account'}</button></p>}
    {!signup && <p className="login-switch super-admin-switch"><button type="button" className="link-button" onClick={() => { setSuperAdmin(!superAdmin); setError(''); }}>{superAdmin ? '← Back to company sign-in' : 'Super Admin sign-in'}</button></p>}
    <div className="login-help"><ShieldCheck size={16} /><p>Forgot your password?<br />Ask your admin to reset it.</p></div></div></section>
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
  return required ? <main className="password-page"><Brand large company={user.role === 'admin' ? 'joint' : user.company} /><section className="password-card"><span className="eyebrow">Your account</span><h1>Make it your password.</h1><p>Hi {user.name}. Replace your temporary password before you open the tracker.</p>{content}</section></main> : <Modal title="Change password" subtitle="Other signed-in sessions will be signed out." onClose={onCancel} busy={busy}>{content}</Modal>;
}
