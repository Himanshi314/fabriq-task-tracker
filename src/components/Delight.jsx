import { useEffect, useRef, useState } from 'react';
import { Flame } from 'lucide-react';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// The part of the day on this device's clock, checked every minute, so the greeting and sky follow the sun.
export function useDayPart() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  const hours = now.getHours() + now.getMinutes() / 60;
  const part = hours >= 5 && hours < 12 ? 'morning' : hours >= 12 && hours < 17 ? 'afternoon' : hours >= 17 && hours < 20 ? 'evening' : 'night';
  const greeting = hours < 12 ? 'Good morning' : hours < 17 ? 'Good afternoon' : 'Good evening';
  // The sun rises at 6, is highest at noon and sets around half past six.
  const sun = Math.min(1, Math.max(0, (hours - 6) / 12.5));
  return { part, greeting, sun, up: hours >= 5.5 && hours < 19 };
}

// Days in a row (weekends don't break it) on which they finished at least one task. Today still counts
// as "alive" before they finish something, so the streak doesn't vanish first thing in the morning.
export function streakOf(doneTasks, today) {
  const days = new Set(doneTasks.map((task) => (task.updatedAt || '').slice(0, 10)).filter(Boolean));
  const [y, m, d] = today.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  let count = 0;
  for (let index = 0; index < 400; index++) {
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    if (days.has(isoDay(day))) count++;
    else if (index > 0 && !weekend) break;
    day.setDate(day.getDate() - 1);
  }
  return { count, today: days.has(today) };
}

export function StreakChip({ streak, light = false }) {
  if (streak.count < 2) return null;
  return <span className={`streak-chip ${light ? 'light' : ''} ${streak.count >= 5 ? 'hot' : ''}`} title={`Finished at least one task on ${streak.count} working ${streak.count === 1 ? 'day' : 'days'} in a row${streak.today ? '' : '. Finish one today to keep it going'}`}><Flame size={14} />{streak.count}-day streak{!streak.today && <em>· keep it going</em>}</span>;
}

// Numbers count up when they first show or change.
export function CountUp({ value, duration = 700 }) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion() || typeof value !== 'number') { setShown(value); return undefined; }
    const start = performance.now();
    const origin = from.current;
    let frame;
    const tick = (time) => {
      const progress = Math.min(1, (time - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setShown(Math.round(origin + (value - origin) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick); else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); from.current = value; };
  }, [value, duration]);
  return <>{shown}</>;
}

// The greeting banner: a sky that changes through the day, with the sun rising, overhead and setting.
export function SkyGreeting({ name, sub, streak, actions, slim = false, heading = !slim }) {
  const { part, greeting, sun, up } = useDayPart();
  const x = 42 + sun * 52;
  const height = Math.sin(sun * Math.PI);
  return <section className={`page-heading welcome-panel sky sky-${part} ${slim ? 'slim' : ''}`}>
    <div className="sky-scene" aria-hidden="true">
      {part === 'night' && <span className="sky-stars">{[...Array(18)].map((_, index) => <i key={index} style={{ left: `${(index * 53) % 100}%`, top: `${(index * 37) % 70}%`, animationDelay: `${(index % 6) * .5}s` }} />)}</span>}
      {up ? <span className="sky-sun" style={{ left: `${x}%`, bottom: `${-28 + height * 92}%` }} /> : <span className="sky-moon" />}
      <span className="sky-cloud one" /><span className="sky-cloud two" />
      <span className="sky-hill back" /><span className="sky-hill front" />
    </div>
    <div className="sky-copy">{heading ? <h1>{greeting}, {name}.</h1> : <p className="sky-hello">{greeting}, {name}.</p>}{sub && <p className="greeting-sub">{sub}</p>}{streak && <StreakChip streak={streak} light />}</div>
    {actions}
  </section>;
}

// A full-screen burst for the big moments: everything you picked for today done, or a project at 100%.
export function bigConfetti() {
  if (reducedMotion() || typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.className = 'big-confetti';
  canvas.setAttribute('aria-hidden', 'true');
  const ratio = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * ratio; canvas.height = window.innerHeight * ratio;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) { canvas.remove(); return; }
  ctx.scale(ratio, ratio);
  const colours = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#8338ec', '#ff9f1c', '#2ec4b6'];
  const pieces = [...Array(160)].map((_, index) => {
    const left = index % 2 === 0;
    return { x: left ? 0 : window.innerWidth, y: window.innerHeight * .75, vx: (left ? 1 : -1) * (4 + Math.random() * 9), vy: -(9 + Math.random() * 11), size: 5 + Math.random() * 6, spin: Math.random() * 6, turn: (Math.random() - .5) * .3, colour: colours[index % colours.length], round: index % 3 === 0 };
  });
  const start = performance.now();
  const frame = (time) => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const piece of pieces) {
      piece.vy += .32; piece.vx *= .99; piece.x += piece.vx; piece.y += piece.vy; piece.spin += piece.turn;
      ctx.save(); ctx.translate(piece.x, piece.y); ctx.rotate(piece.spin); ctx.fillStyle = piece.colour;
      if (piece.round) { ctx.beginPath(); ctx.arc(0, 0, piece.size / 2, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-piece.size / 2, -piece.size / 3, piece.size, piece.size * .66);
      ctx.restore();
    }
    if (time - start < 2600) requestAnimationFrame(frame); else canvas.remove();
  };
  requestAnimationFrame(frame);
}
