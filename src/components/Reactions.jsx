import { useEffect, useRef, useState } from 'react';
import '../cute.css';

// When someone accepts a task you gave them, their avatar pops up in the corner with a thumbs-up.
// `asks` is the list of { id, title, who, accepted } for tasks you've given others.
const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?';

export default function Reactions({ asks = [] }) {
  const seen = useRef(null);
  const [queue, setQueue] = useState([]);
  useEffect(() => {
    const now = new Map(asks.map((item) => [`${item.id}:${item.who}`, item]));
    // The first load only remembers what's already accepted; reactions are for what changes while you're here.
    if (seen.current) {
      const fresh = [...now.values()].filter((item) => item.accepted && seen.current.get(`${item.id}:${item.who}`)?.accepted === false);
      if (fresh.length) setQueue((current) => [...current, ...fresh.map((item) => ({ ...item, key: `${item.id}:${item.who}:${Date.now()}` }))].slice(-3));
    }
    seen.current = now;
  }, [asks]);
  useEffect(() => {
    if (!queue.length) return undefined;
    const timer = setTimeout(() => setQueue((current) => current.slice(1)), 5200);
    return () => clearTimeout(timer);
  }, [queue]);
  if (!queue.length) return null;
  return <div className="reactions" aria-live="polite">
    {queue.map((item) => <div className="reaction" key={item.key}>
      <span className="reaction-avatar">{initials(item.who)}<span className="reaction-emoji" aria-hidden="true">👍</span></span>
      <span className="reaction-text"><strong>{item.who.split(' ')[0]}</strong> accepted <em>{item.title}</em></span>
      <button className="reaction-close" aria-label="Dismiss" onClick={() => setQueue((current) => current.filter((other) => other.key !== item.key))}>×</button>
    </div>)}
  </div>;
}
