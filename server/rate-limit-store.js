// PostgreSQL-backed counters survive cold starts and are shared by all Vercel instances.
export class RateLimitStore {
  constructor(db, prefix) { this.db = db; this.prefix = prefix; this.localKeys = false; }
  init(options) { this.windowMs = options.windowMs; }
  async increment(key) {
    const now = Date.now();
    const row = await this.db.prepare(`INSERT INTO rate_limits (key,total,reset_at) VALUES (?,1,?)
      ON CONFLICT (key) DO UPDATE SET
        total=CASE WHEN rate_limits.reset_at<=? THEN 1 ELSE rate_limits.total+1 END,
        reset_at=CASE WHEN rate_limits.reset_at<=? THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
      RETURNING total,reset_at`).get(this.prefix + key, now + this.windowMs, now, now);
    if (Math.random() < 0.02) await this.db.prepare('DELETE FROM rate_limits WHERE reset_at<?').run(now);
    return { totalHits: row.total, resetTime: new Date(Number(row.reset_at)) };
  }
  async decrement(key) { await this.db.prepare('UPDATE rate_limits SET total=greatest(0,total-1) WHERE key=?').run(this.prefix + key); }
  async resetKey(key) { await this.db.prepare('DELETE FROM rate_limits WHERE key=?').run(this.prefix + key); }
}
