import { useState } from 'react';
import { PASSWORD_RULES, PASSWORD_MAX, passwordProblem } from '../../shared/password.js';
import { ArrowRight, Check, LockKeyhole, Eye, ShieldCheck } from 'lucide-react';
import { api, setCsrfToken } from '../api.js';
import Modal from './Modal.jsx';

// A new-password field with a live checklist, so people see the rule as they type.
function NewPassword({ name, label }) {
  const [value, setValue] = useState('');
  const problem = passwordProblem(value);
  return <label>{label}<input name={name} type="password" aria-label={label} autoComplete="new-password" placeholder="At least 8 characters" maxLength={PASSWORD_MAX} required value={value}
    onChange={(event) => { setValue(event.target.value); event.target.setCustomValidity(passwordProblem(event.target.value)); }}
    onInvalid={(event) => event.target.setCustomValidity(passwordProblem(event.target.value) || '')} />
    <ul className="password-rules" aria-live="polite">{PASSWORD_RULES.map((rule) => { const ok = rule.test(value); return <li key={rule.id} className={ok ? 'ok' : ''}><span aria-hidden="true">{ok ? '✓' : '•'}</span>{rule.label}<span className="sr-only">{ok ? ' (done)' : ' (needed)'}</span></li>; })}</ul>
    {value && !problem && <small className="password-good">Looks good.</small>}
  </label>;
}

export function Brand({ large = false, company }) {
  // Inside the workspace: the person's own company logo, colour version on the white top bar.
  if (company === 'mtv') return <div className="brand company-brand mtv"><img src="/brand/mtv-symbol-colour.png" alt="" /><span>MEIL Tech Ventures</span></div>;
  // The Super Admin's company-wide view shows no combined logo (the board itself shows both companies).
  if (company === 'joint') return null;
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
  // "Forgot password?": ask for a link by email, then set a new password from the link.
  const [resetToken] = useState(() => (window.location.hash.match(/^#reset=([a-f0-9]{64})$/) || [])[1] || '');
  const [forgot, setForgot] = useState(false);
  const [sentMessage, setSentMessage] = useState('');
  async function requestLink(event) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email').trim();
    setBusy(true); setError('');
    try { setSentMessage((await api('/auth/forgot', { method: 'POST', body: { email }, auth: false })).message); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function resetPassword(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (fields.get('password') !== fields.get('confirmPassword')) { setError('Passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const session = await api('/auth/reset', { method: 'POST', body: { token: resetToken, password: fields.get('password') }, auth: false });
      window.history.replaceState(null, '', window.location.pathname);
      setCsrfToken(session.csrfToken); onLogin(session.user);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  function leaveReset() { window.history.replaceState(null, '', window.location.pathname); window.location.reload(); }
  async function submit(event) {
    event.preventDefault();
    if (!superAdmin && !company) { setError('Select your workspace first.'); return; }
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
        <h1>Clarity. Accountability.<br /><strong>Execution.</strong></h1>
        <p className="login-lede">A centralised workspace to manage projects, track priorities and drive execution across teams.</p>
        <div className="login-points"><span><i><Check size={15} /></i>Integrated project and task management</span><span><i><Check size={15} /></i>Real-time visibility into progress and priorities</span><span><i><Check size={15} /></i>Defined ownership and streamlined collaboration</span></div>
      </div>
    </section>
    <section className="login-form-side"><div className="login-card">{resetToken ? <><h2>Set a New Password</h2><p>Choose a new password for your account. You’ll be signed in straight after.</p><form onSubmit={resetPassword}><NewPassword name="password" label="New password" /><label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" maxLength={128} required /></label>{error && <div className="form-error" role="alert">{error}</div>}<button className="button primary login-submit" disabled={busy}>{busy ? 'Saving…' : 'Save and Sign In'}<ArrowRight size={17} /></button></form><p className="login-switch"><button type="button" className="link-button" onClick={leaveReset}>← Back to Sign In</button></p></> : forgot ? <><h2>Forgot Password</h2><p>Enter your work email. We’ll send you a link to set a new password.</p>{sentMessage ? <div className="notice" role="status">{sentMessage}</div> : <form onSubmit={requestLink}><label>Work Email<input name="email" type="email" autoComplete="username" placeholder="name@company.com" maxLength={254} required autoFocus /></label>{error && <div className="form-error" role="alert">{error}</div>}<button className="button primary login-submit" disabled={busy}>{busy ? 'Sending…' : 'Send Reset Link'}<ArrowRight size={17} /></button></form>}<p className="login-switch"><button type="button" className="link-button" onClick={() => { setForgot(false); setSentMessage(''); setError(''); }}>← Back to Sign In</button></p></> : <><h2>{superAdmin ? 'Super Admin Sign In' : signup ? 'Create an Account' : 'Welcome Back'}</h2><p>{superAdmin ? 'Full access across fabrIQ and MEIL Tech Ventures.' : signup ? 'Select your workspace and use your work email. You’ll add your details next.' : 'Sign in to access your workspace.'}</p>{notice && <div className="notice">{notice}</div>}<form onSubmit={submit}>
      {!superAdmin && <fieldset className="company-choice"><legend>Select Workspace</legend>
        {[['fabriq', 'fabrIQ'], ['mtv', 'MEIL Tech Ventures']].map(([value, label]) => <label key={value} className={`company-option ${value} ${company === value ? 'selected' : ''}`}><input type="radio" name="company" value={value} aria-label={label} checked={company === value} onChange={() => { setCompany(value); setError(''); }} required />
          {value === 'fabriq' ? <span className="option-logo"><img className="fabriq-mark" src="/brand/fabriq-wordmark-forest.svg" alt="" /><small>An Analog &amp; MEIL JV</small></span> : <span className="option-logo"><img className="mtv-mark" src="/brand/mtv-symbol-colour.png" alt="" /><b>MEIL Tech<br />Ventures</b></span>}
          <span className="option-check" aria-hidden="true"><Check size={12} /></span></label>)}
      </fieldset>}
      <label>Work Email<input name="email" type="email" autoComplete="username" placeholder="name@company.com" maxLength={254} required autoFocus /></label>
      {signup ? <>
        <NewPassword name="password" label="Password" />
        <label>Confirm Password<input name="confirmPassword" type="password" autoComplete="new-password" maxLength={128} required /></label>
      </> : <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" minLength={1} maxLength={128} required /></label>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="button primary login-submit" disabled={busy}>{busy ? (signup ? 'Creating Account…' : 'Signing In…') : signup ? 'Create Account' : 'Sign In'}<ArrowRight size={17} /></button>
    </form>
    {!superAdmin && <p className="login-switch">{signup ? 'Already have an account?' : 'New to the platform?'} <button type="button" className="link-button" onClick={() => { setSignup(!signup); setError(''); }}>{signup ? 'Sign In' : 'Create an Account'}</button></p>}
    {!signup && <p className="login-switch super-admin-switch"><button type="button" className="link-button" onClick={() => { setSuperAdmin(!superAdmin); setError(''); }}>{superAdmin ? '← Back to Workspace Sign In' : 'Super Admin Sign In'}</button></p>}
    {!signup && <div className="login-help"><ShieldCheck size={16} /><p>Forgot your password?<br /><button type="button" className="link-button" onClick={() => { setForgot(true); setError(''); }}>Get a reset link by email</button></p></div>}</>}</div></section>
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
    <NewPassword name="newPassword" label="New password" />
    <label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" maxLength={128} required /></label>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="form-actions"><button className="button" type="button" onClick={required ? onLogout : onCancel} disabled={busy}>{required ? 'Sign out' : 'Cancel'}</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button></div>
  </form>;
  return required ? <main className="password-page"><Brand large company={user.role === 'admin' ? 'joint' : user.company} /><section className="password-card"><span className="eyebrow">Your account</span><h1>Make it your password.</h1><p>Hi {user.name}. Replace your temporary password before you open the tracker.</p>{content}</section></main> : <Modal title="Change password" subtitle="Other signed-in sessions will be signed out." onClose={onCancel} busy={busy}>{content}</Modal>;
}
