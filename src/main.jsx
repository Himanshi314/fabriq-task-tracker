import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '@fontsource/outfit/600.css';
import '@fontsource/sora/400.css';
import '@fontsource/sora/600.css';
import './styles.css';
import './brand.css';
import './shell.css';
import './login.css';
import './joint.css';

class ErrorBoundary extends React.Component {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() {
    return this.state.error ? <div className="boot-screen"><h1>Let’s try that again.</h1><p>The page couldn’t load. Refresh to reconnect.</p><button className="button primary" onClick={() => window.location.reload()}>Refresh page</button></div> : this.props.children;
  }
}

createRoot(document.getElementById('root')).render(<React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>);

// The service worker lets Android install the tracker as an app. The Vite dev server skips it.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
