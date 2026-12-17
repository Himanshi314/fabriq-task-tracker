import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

// dirty: the form has unsaved changes. Then a stray click outside does nothing (the box gives a small nudge),
// and Escape or the close button ask before throwing the changes away.
export default function Modal({ title, subtitle, children, onClose, wide = false, size = '', busy = false, dirty = false }) {
  const [nudge, setNudge] = useState(false);
  const leave = () => { if (busy) return; if (!dirty || window.confirm('Discard your unsaved changes?')) close.current(); };
  const dialog = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = dialog.current;
    const focused = document.activeElement;
    el.showModal();
    // React autofocus runs before a native dialog is visible.
    // Focus the first field after opening so keyboard users can start editing.
    el.querySelector('input:not([type="hidden"]), select, textarea')?.focus();
    return () => { el.close(); focused?.focus?.(); };
  }, []);
  return <dialog ref={dialog} className={`modal ${wide ? 'wide' : ''} ${size} ${nudge ? 'nudge' : ''}`} aria-labelledby="modal-title" onCancel={(event) => { event.preventDefault(); leave(); }} onClick={(event) => {
    if (event.target !== dialog.current || busy) return;
    if (dirty) { setNudge(true); setTimeout(() => setNudge(false), 450); return; }
    close.current();
  }}>
    <div className="modal-heading"><div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button type="button" className="icon-button" aria-label="Close dialog" onClick={leave} disabled={busy}><X size={20} /></button></div>
    {children}
    {dirty && nudge && <p className="modal-nudge" role="status">Not closed, so your changes are safe. Save, or press Cancel to discard.</p>}
  </dialog>;
}
