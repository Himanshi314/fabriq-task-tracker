import { useEffect, useState } from 'react';
import { api, setCsrfToken } from './api.js';
import { Login, PasswordForm } from './components/Auth.jsx';
import Tracker from './components/Tracker.jsx';
import Profile from './components/Profile.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState('');
  const [notice, setNotice] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // A reset link opened in a tab that already shows the tracker: start over on the reset form.
  useEffect(() => {
    const opened = () => { if (/^#reset=[a-f0-9]{64}$/.test(window.location.hash)) window.location.reload(); };
    window.addEventListener('hashchange', opened);
    return () => window.removeEventListener('hashchange', opened);
  }, []);
  useEffect(() => {
    let alive = true;
    // A "Forgot password" email link opens the reset form, even if this browser is signed in to another account.
    const resetLink = /^#reset=[a-f0-9]{64}$/.test(window.location.hash);
    (resetLink ? Promise.reject(Object.assign(new Error(''), { status: 401 })) : api('/auth/me', { auth: false })).then((session) => {
      if (alive) { setCsrfToken(session.csrfToken); setUser(session.user); }
    }).catch((error) => { if (alive && error.status !== 401) setBootError(error.message); }).finally(() => { if (alive) setLoading(false); });
    const expired = () => { setUser(null); setCsrfToken(''); setPasswordOpen(false); setNotice('Your session ended. Please sign in again.'); };
    window.addEventListener('session-expired', expired);
    return () => { alive = false; window.removeEventListener('session-expired', expired); };
  }, []);
  // Everyone but the Super Admin fills their profile once, after their first sign-in.
  const needsProfile = Boolean(user) && !['admin', 'display'].includes(user.role) && user.profileDone === false;
  // Phones scroll down to reach the sign-in form; open each new screen at its top instead of mid-page.
  const screen = loading || bootError ? 'boot' : !user ? 'login' : user.mustChangePassword ? 'password' : needsProfile ? 'profile' : 'tracker';
  useEffect(() => { window.scrollTo(0, 0); }, [screen]);
  // The workspace takes the signed-in person's company brand (src/brand.css); sign-in stays joint.
  // The Super Admin is the company-wide view, so it takes the joint fabrIQ and MTV look.
  // Everyone gets the joint fabrIQ & MTV colours the Super Admin uses.
  const theme = user ? 'joint' : '';
  useEffect(() => { if (theme) document.documentElement.dataset.company = theme; else delete document.documentElement.dataset.company; }, [theme]);
  async function logout() {
    try { await api('/auth/logout', { method: 'POST', body: {} }); }
    catch (error) { if (error.status !== 401) { window.alert(error.message); return; } }
    setCsrfToken(''); setUser(null); setPasswordOpen(false); setNotice('');
  }
  if (loading) return <div className="boot-screen"><span className="spinner" /><p>Opening your workspace…</p></div>;
  if (bootError) return <div className="boot-screen"><h1>Couldn’t connect.</h1><p role="alert">{bootError}</p><button className="button primary" onClick={() => window.location.reload()}>Try again</button></div>;
  if (!user) return <Login notice={notice} onLogin={setUser} />;
  if (user.mustChangePassword) return <PasswordForm user={user} onChanged={setUser} onLogout={logout} />;
  if (needsProfile) return <Profile user={user} onSaved={setUser} onLogout={logout} />;
  // Saving the profile remounts the tracker so it loads with the new projects and manager.
  return <><Tracker key={user.profileVersion || 0} notice={user.profileVersion ? 'Your details are saved.' : ''} user={user} onLogout={logout} onPassword={() => setPasswordOpen(true)} onProfile={() => setProfileOpen(true)} />{profileOpen && <Profile user={user} onSaved={(next) => { setUser({ ...next, profileVersion: (user.profileVersion || 0) + 1 }); setProfileOpen(false); }} onCancel={() => setProfileOpen(false)} />}{passwordOpen && <PasswordForm user={user} onChanged={(next) => { setUser(next); setPasswordOpen(false); }} onCancel={() => setPasswordOpen(false)} />}</>;
}
