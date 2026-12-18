import { useEffect, useRef, useState } from 'react';
import '../cute.css';

// A night city along the bottom of the sidebar: one window lights up for each task you finish this
// week. It starts dark every Monday, glows fully (with a few fireworks) when everything is done, and
// a light fog rolls in after two working days with nothing finished.
const BUILDINGS = [
  // x, width, height (from the ground at y=200), window columns
  [0, 26, 70, 2], [24, 30, 104, 2], [52, 22, 58, 1], [72, 34, 128, 3], [104, 26, 86, 2],
  [128, 22, 62, 1], [148, 36, 112, 3], [182, 24, 76, 2], [204, 36, 96, 2],
];
const GROUND = 200;

// Every window position, then a fixed shuffled order so lights come on scattered, not row by row.
const WINDOWS = BUILDINGS.flatMap(([x, width, height, cols]) => {
  const gap = width / (cols + 1);
  const rows = Math.max(1, Math.floor((height - 22) / 16));
  return Array.from({ length: rows * cols }, (_, index) => ({ x: x + gap * ((index % cols) + 1) - 2.5, y: GROUND - height + 12 + Math.floor(index / cols) * 16 }));
});
const ORDER = WINDOWS.map((_, index) => index).sort((a, b) => ((a * 7919) % 97) - ((b * 7919) % 97));
const STARS = [[18, 62, 1.1], [46, 40, .8], [88, 56, 1], [122, 34, .9], [160, 50, 1.2], [196, 30, .8], [222, 58, 1], [66, 22, .7], [140, 70, .7], [210, 74, .9]];

const short = (title = '') => (title.length > 38 ? `${title.slice(0, 36)}…` : title);
const DAY = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long' }) : '');

// litTasks: this week's finished tasks, oldest first ({ title, at }); todo: your open tasks' titles.
export default function Skyline({ done = 0, goal = 0, quiet = false, litTasks = [], todo = [] }) {
  const full = goal > 0 && done >= goal;
  const lit = new Set(ORDER.slice(0, full ? WINDOWS.length : Math.min(done, WINDOWS.length)));
  const latest = ORDER[Math.min(done, WINDOWS.length) - 1];
  // A shooting star each time the count goes up while you're here.
  const [shoot, setShoot] = useState(0);
  const last = useRef(done);
  useEffect(() => { if (done > last.current) setShoot((value) => value + 1); last.current = done; }, [done]);
  // What each window says on hover: who lit it, or which task would light it.
  const tipFor = (index) => {
    const place = ORDER.indexOf(index);
    if (lit.has(index)) { const task = litTasks[place]; return task ? `Lit by finishing “${short(task.title)}”${task.at ? ` on ${DAY(task.at)}` : ''} ✨` : 'Lit this week ✨'; }
    if (!todo.length) return full ? 'All done this week 🎉' : 'Finish a task to light this window';
    return `Finish “${short(todo[(place - Math.min(done, WINDOWS.length)) % todo.length])}” to light this one`;
  };
  const caption = full ? 'The whole city’s lit. Great week!' : quiet && !done ? 'Quiet night… finish a task to light a window' : done ? `${done} ${done === 1 ? 'window' : 'windows'} lit this week` : 'Finish a task to light a window';
  return <div className={`skyline ${full ? 'full' : ''} ${quiet ? 'quiet' : ''}`} role="img" aria-label={`Your week: ${caption}`}>
    <svg viewBox="0 0 240 200" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="skyline-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a4475" />
          <stop offset=".55" stopColor="#14284d" />
          <stop offset="1" stopColor="#0d1b36" />
        </linearGradient>
        <linearGradient id="skyline-fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9d3e6" stopOpacity="0" /><stop offset=".5" stopColor="#c9d3e6" stopOpacity="1" /><stop offset="1" stopColor="#c9d3e6" stopOpacity=".7" /></linearGradient><radialGradient id="skyline-glow"><stop offset="0" stopColor="#ffe38a" stopOpacity=".9" /><stop offset="1" stopColor="#ffe38a" stopOpacity="0" /></radialGradient>
      </defs>
      {STARS.map(([x, y, r], index) => <circle key={index} className="skyline-star" cx={x} cy={y} r={r} style={{ '--d': `${index * 0.37}s` }} />)}
      <path className="skyline-moon" d="M201 42 a10 10 0 1 0 6 16 a8 8 0 1 1 -6 -16z" />
      {shoot > 0 && <path key={shoot} className="skyline-shooting" d="M30 30 l40 18" />}
      <g className="skyline-city">
        {BUILDINGS.map(([x, width, height], index) => <rect key={index} x={x} y={GROUND - height} width={width} height={height} rx="1.5" className={index % 2 ? 'b-far' : 'b-near'} />)}
        <rect x="80" y={GROUND - 140} width="2" height="14" className="b-near" /><circle cx="81" cy={GROUND - 141} r="1.6" className="skyline-beacon" />
        {WINDOWS.map((spot, index) => <rect key={index} x={spot.x} y={spot.y} width="5" height="6" rx=".8" className={`skyline-window ${lit.has(index) ? 'on' : ''} ${index === latest && shoot ? 'new' : ''}`} data-tip={tipFor(index)} style={{ '--d': `${(ORDER.indexOf(index) % 12) * 60}ms` }} />)}
      </g>
      {full && <g className="skyline-fireworks">{[[60, 70], [150, 58], [210, 88]].map(([x, y], index) => <g key={index} transform={`translate(${x} ${y})`} style={{ '--d': `${index * .7}s` }}>{Array.from({ length: 8 }, (_, ray) => <line key={ray} x1="0" y1="3" x2="0" y2="9" transform={`rotate(${ray * 45})`} />)}</g>)}</g>}
      <rect className="skyline-fog" x="-20" y="100" width="280" height="100" fill="url(#skyline-fog)" />
    </svg>
    <span className="skyline-caption">{caption}</span>
  </div>;
}
