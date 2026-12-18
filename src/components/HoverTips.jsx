import { useEffect, useRef, useState } from 'react';

// Shows the label of any element with data-tip when the mouse rests on it (or it has keyboard focus).
export default function HoverTips() {
  const [tip, setTip] = useState(null);
  const timer = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.('(hover: none)').matches) return undefined;
    const show = (target) => {
      clearTimeout(timer.current);
      const text = target.getAttribute('data-tip');
      if (!text) return;
      timer.current = setTimeout(() => {
        const box = target.getBoundingClientRect();
        const x = Math.min(Math.max(box.left + box.width / 2, 70), window.innerWidth - 70);
        setTip({ text, x, y: box.top - 8, on: false });
        requestAnimationFrame(() => setTip((current) => current && { ...current, on: true }));
      }, 120);
    };
    const hide = () => { clearTimeout(timer.current); setTip(null); };
    const over = (event) => { const target = event.target.closest?.('[data-tip]'); if (target) show(target); };
    const out = (event) => { const target = event.target.closest?.('[data-tip]'); if (target && !target.contains(event.relatedTarget)) hide(); };
    const focus = (event) => { const target = event.target.closest?.('[data-tip]'); if (target && target.matches(':focus-visible')) show(target); };
    document.addEventListener('mouseover', over);
    document.addEventListener('mouseout', out);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('mousedown', hide);
    return () => { clearTimeout(timer.current); document.removeEventListener('mouseover', over); document.removeEventListener('mouseout', out); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', hide); document.removeEventListener('scroll', hide, true); document.removeEventListener('mousedown', hide); };
  }, []);
  return tip ? <div className={`hover-tip ${tip.on ? 'on' : ''}`} style={{ left: tip.x, top: tip.y }} aria-hidden="true">{tip.text}</div> : null;
}
