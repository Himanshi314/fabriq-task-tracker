import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export default function Modal({ title, subtitle, children, onClose, wide = false, busy = false }) {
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
  return <dialog ref={dialog} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby="modal-title" onCancel={(event) => { event.preventDefault(); if (!busy) close.current(); }} onClick={(event) => { if (event.target === dialog.current && !busy) close.current(); }}>
    <div className="modal-heading"><div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={20} /></button></div>
    {children}
  </dialog>;
}
