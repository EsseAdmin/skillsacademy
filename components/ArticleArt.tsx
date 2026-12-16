// A small, calm "network" picture for an article tile: blue dots joined by pale lines, a few orange nodes joined by orange lines, and a warm
// glow. It is drawn from the article's slug, so every article has its own picture, the same on every visit, with no image files to manage.

function seeded(slug: string) {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) { h ^= slug.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 700;
const H = 300;

export default function ArticleArt({ slug }: { slug: string }) {
  const rnd = seeded(slug);
  const count = 34;
  const pts = Array.from({ length: count }, (_, i) => ({
    x: 30 + rnd() * (W - 60),
    y: 24 + rnd() * (H - 48),
    accent: i % 6 === 0 || rnd() < 0.08,
    r: 0,
  }));
  pts.forEach((p) => { p.r = p.accent ? 5.5 : 2.6; });

  const edges = new Set<string>();
  pts.forEach((p, i) => {
    const nearest = pts
      .map((q, j) => ({ j, d: (p.x - q.x) ** 2 + (p.y - q.y) ** 2 }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, rnd() < 0.5 ? 2 : 3);
    nearest.forEach((o) => edges.add(i < o.j ? `${i}-${o.j}` : `${o.j}-${i}`));
  });
  const gx = 200 + rnd() * 300;
  const gy = 90 + rnd() * 120;
  const gid = `glow-${slug.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" role="img" aria-label="" aria-hidden="true" style={{ display: "block", width: "100%", height: "100%" }}>
      <defs>
        <radialGradient id={gid} cx={gx} cy={gy} r="190" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f0c887" stopOpacity="0.42" />
          <stop offset="1" stopColor="#f0c887" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H} fill="#f5f6f8" />
      <rect width={W} height={H} fill={`url(#${gid})`} />
      {[...edges].map((k) => {
        const [a, b] = k.split("-").map(Number);
        const hot = pts[a].accent && pts[b].accent;
        const warm = pts[a].accent || pts[b].accent;
        return <line key={k} x1={pts[a].x} y1={pts[a].y} x2={pts[b].x} y2={pts[b].y} stroke={hot || (warm && (a + b) % 3 === 0) ? "#e8a23a" : "#b9c6e0"} strokeWidth={hot ? 1.3 : 1} strokeOpacity={hot ? 0.9 : 0.85} />;
      })}
      {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={p.accent ? "#e8a23a" : "#2b4a9a"} />)}
    </svg>
  );
}
