// Little characters for empty lists: a nap in a hammock when everything's done, a search with a
// magnifying glass when nothing matches, and coffee with a fresh notebook when there's nothing yet.
const skin = '#f2c9a5';
const hair = '#3b2a28';

function Hammock() {
  return <svg viewBox="0 0 220 120" className="empty-art hammock" aria-hidden="true">
    <ellipse cx="110" cy="112" rx="92" ry="5" className="ea-shadow" />
    <g className="ea-tree"><rect x="18" y="30" width="8" height="82" rx="3" /><circle cx="22" cy="28" r="20" className="ea-leaf" /><circle cx="10" cy="40" r="12" className="ea-leaf" /></g>
    <g className="ea-tree"><rect x="194" y="30" width="8" height="82" rx="3" /><circle cx="198" cy="28" r="20" className="ea-leaf" /><circle cx="210" cy="40" r="12" className="ea-leaf" /></g>
    <g className="ea-swing">
      <path d="M26 56 Q 110 104 194 56" className="ea-rope" />
      <path d="M40 62 Q 110 100 180 62 L 176 70 Q 110 108 44 70 Z" className="ea-cloth" />
      <circle cx="72" cy="66" r="10" fill={skin} />
      <path d="M62 62 a10 10 0 0 1 20 -2 q-8 -4 -20 2z" fill={hair} />
      <path d="M67 66 q2 2 4 0 M74 66 q2 2 4 0" className="ea-line" />
      <path d="M80 74 Q 112 92 150 78" className="ea-body" />
      <path d="M150 78 l18 -8" className="ea-body" />
    </g>
    <g className="ea-zzz"><text x="86" y="40">z</text><text x="96" y="30">z</text><text x="108" y="18">Z</text></g>
  </svg>;
}

function Magnifier() {
  return <svg viewBox="0 0 220 120" className="empty-art magnifier" aria-hidden="true">
    <ellipse cx="110" cy="112" rx="60" ry="5" className="ea-shadow" />
    <path d="M96 112 v-30 M122 112 v-30" className="ea-body" />
    <rect x="90" y="52" width="40" height="38" rx="14" className="ea-shirt" />
    <circle cx="110" cy="38" r="15" fill={skin} />
    <path d="M95 34 a15 15 0 0 1 30 -2 q-14 -8 -30 2z" fill={hair} />
    <circle cx="104" cy="38" r="1.8" className="ea-eye" /><circle cx="116" cy="38" r="1.8" className="ea-eye" />
    <path d="M106 45 q4 -2 8 0" className="ea-line" />
    <g className="ea-glass"><path d="M128 66 l18 -12" className="ea-body" /><circle cx="156" cy="46" r="14" className="ea-lens" /><path d="M150 40 a8 8 0 0 1 8 -2" className="ea-shine" /></g>
    <g className="ea-sparkles"><path d="M176 24 l3 6 6 3 -6 3 -3 6 -3 -6 -6 -3 6 -3z" /><path d="M58 30 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" /></g>
  </svg>;
}

function Coffee() {
  return <svg viewBox="0 0 220 120" className="empty-art coffee" aria-hidden="true">
    <ellipse cx="110" cy="112" rx="80" ry="5" className="ea-shadow" />
    <rect x="40" y="86" width="140" height="8" rx="4" className="ea-table" />
    <rect x="58" y="62" width="50" height="24" rx="3" className="ea-book" /><path d="M83 62 v24" className="ea-line" />
    <path d="M66 70 h12 M66 76 h10 M88 70 h12 M88 76 h8" className="ea-line soft" />
    <path d="M128 60 h28 v18 a10 10 0 0 1 -10 10 h-8 a10 10 0 0 1 -10 -10z" className="ea-cup" />
    <path d="M156 64 a7 7 0 0 1 0 12" className="ea-handle" />
    <g className="ea-steam"><path d="M136 52 q-4 -6 0 -12 q4 -6 0 -12" /><path d="M146 52 q-4 -6 0 -12 q4 -6 0 -12" /></g>
    <path d="M168 34 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" className="ea-sparkle" />
  </svg>;
}

export default function EmptyArt({ kind = 'fresh' }) {
  return kind === 'done' ? <Hammock /> : kind === 'search' ? <Magnifier /> : <Coffee />;
}
