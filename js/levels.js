// Levels from the level editor, as plain data that can be saved to a file.
// A level is a finished hole from holes.js, without the parts that can be worked out:
// its height formula (kept as the road in "ground"), its lanterns, and the post in the
// middle of every spinner. Corners run counter-clockwise, seen from above.
window.Golf = window.Golf || {};

Golf.levels = (() => {
  const MAX_SIZE = 60; // metres
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
  const copy = (v) => JSON.parse(JSON.stringify(v));

  function blank() {
    return {
      format: 1, name: 'My level', par: 3, hint: '', colors: { turf: ['#3d9a80', '#46a58a'], wood: 0xd96f57 },
      tee: [0, 0], cup: [0, 10.5], ground: { path: [[0, -1.5], [0, 12]], base: 0, slopes: [], humps: [], bowl: null },
      areas: [{ outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 12], [-1.5, 12]], open: [] }],
      posts: [], blocks: [], movers: [], rails: [],
    };
  }

  // On a sharp bend, the inner walls of a hole's road can cross and leave a tiny loop.
  // That does no harm in the game, but corners you can drag should start out untangled.
  function untangle({ outline, open }) {
    const points = copy(outline);
    const flags = points.map((_, i) => open.includes(i));
    for (let i = 0; i < points.length && points.length > 4; i++) {
      const n = points.length, [a, b, c, d] = [0, 1, 2, 3].map((k) => points[(i + k) % n]);
      const ax = b[0] - a[0], as = b[1] - a[1], bx = d[0] - c[0], bs = d[1] - c[1], turn = ax * bs - as * bx;
      if (Math.abs(turn) < 1e-9) continue;
      const k = ((c[0] - a[0]) * bs - (c[1] - a[1]) * bx) / turn, m = ((c[0] - a[0]) * as - (c[1] - a[1]) * ax) / turn;
      if (k <= 0 || k >= 1 || m <= 0 || m >= 1) continue;
      points[(i + 1) % n] = [0, 1].map((axis) => Math.round((a[axis] + (k * [ax, as][axis])) * 1000) / 1000);
      flags[(i + 1) % n] = flags[(i + 2) % n];
      points.splice((i + 2) % n, 1);
      flags.splice((i + 2) % n, 1);
    }
    return { outline: points, open: flags.flatMap((f, i) => f ? [i] : []) };
  }

  function fromHole(hole) {
    const { path, base, slopes, humps, bowl } = hole;
    const spins = hole.movers.filter((m) => m.kind === 'spin');
    return clean({
      ...blank(), ...copy({ par: hole.par, colors: hole.colors, tee: hole.tee, cup: hole.cup, areas: hole.areas.map(untangle), blocks: hole.blocks, movers: hole.movers, rails: hole.rails }),
      name: `My ${hole.name}`, ground: copy({ path, base, slopes, humps, bowl: bowl || null }),
      posts: copy(hole.posts.filter((p) => !spins.some((m) => m.x === p.x && m.s === p.s))),
    });
  }

  const heightOf = (level) => Golf.groundOf(level.ground).height;

  // The level in the shape that course.js takes.
  function toHole(level) {
    const hole = copy(level);
    for (const m of hole.movers) if (m.kind === 'spin') hole.posts.push({ x: m.x, s: m.s, radius: 0.26 });
    hole.height = heightOf(level);
    hole.lanterns = [];
    for (const area of hole.areas) area.outline.forEach((a, i) => {
      const b = area.outline[(i + 1) % area.outline.length], size = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (area.open.includes(i) || size < 3) return;
      for (let d = 1; d < size - 0.5; d += 12) {
        const dx = (b[0] - a[0]) / size, ds = (b[1] - a[1]) / size;
        const x = a[0] + dx * d + ds * 0.65, s = a[1] + ds * d - dx * 0.65;
        // Not by the tee, where it would stand between the camera and the ball.
        if (Math.hypot(x - hole.tee[0], s - hole.tee[1]) > 4 && ![-0.35, 0, 0.35].some((p) => [-0.35, 0, 0.35].some((q) => inside(level, x + p, s + q)))) hole.lanterns.push([x, s]);
      }
    });
    return hole;
  }

  // ---- Shapes
  function within(outline, x, s) {
    let hit = false;
    outline.forEach(([xi, si], i) => {
      const [xj, sj] = outline[(i || outline.length) - 1];
      if ((si > s) !== (sj > s) && x < (xj - xi) * (s - si) / (sj - si) + xi) hit = !hit;
    });
    return hit;
  }
  const inside = (level, x, s) => level.areas.some((a) => within(a.outline, x, s));
  // The wall of another platform that runs along this one, as [platform, wall].
  function partner(level, a, i) {
    const ends = (area, k) => [area.outline[k], area.outline[(k + 1) % area.outline.length]];
    const [p, q] = ends(level.areas[a], i);
    for (const [b, area] of level.areas.entries()) {
      if (b === a) continue;
      const j = area.outline.findIndex((_, k) => { const [u, v] = ends(area, k); return same(u, q) && same(v, p); });
      if (j >= 0) return [b, j];
    }
    return null;
  }
  function wallDistance(level, [x, s]) {
    let least = Infinity;
    level.areas.forEach(({ outline, open }, a) => outline.forEach((p, i) => {
      if (open.includes(i) && partner(level, a, i)) return;
      const q = outline[(i + 1) % outline.length], dx = q[0] - p[0], ds = q[1] - p[1];
      const k = Math.min(1, Math.max(0, ((x - p[0]) * dx + (s - p[1]) * ds) / (dx * dx + ds * ds || 1)));
      least = Math.min(least, Math.hypot(x - p[0] - dx * k, s - p[1] - ds * k));
    }));
    return least;
  }
  function crosses(outline) {
    const n = outline.length, side = (p, q, r) => Math.sign(Math.round(((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) * 1e6));
    const on = (p, q, r) => side(p, q, r) === 0 && Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = outline[i], b = outline[(i + 1) % n], c = outline[j], d = outline[(j + 1) % n];
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        // Neighbours share a corner, and must not fold back over each other.
        const [far, near] = j === i + 1 ? [a, d] : [c, b], corner = j === i + 1 ? b : a;
        if (on(corner, far, near) || on(corner, near, far)) return true;
        continue;
      }
      if (on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return true;
      if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
    }
    return false;
  }
  function bounds(level) {
    const all = level.areas.flatMap((a) => a.outline), xs = all.map((p) => p[0]), ss = all.map((p) => p[1]);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minS: Math.min(...ss), maxS: Math.max(...ss) };
  }

  // The first thing that stops the level from being built, or null. The physics
  // library can't recover from impossible shapes, so they must never reach it.
  function problem(level) {
    if (!level.areas.length) return 'Add a platform to play on.';
    for (const { outline } of level.areas) {
      if (outline.some((p, i) => same(p, outline[(i + 1) % outline.length]))) return 'Two corners are on the same spot. Move them apart.';
      if (crosses(outline)) return 'Some walls cross or touch each other. Move the corners apart.';
      let area = 0;
      outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; area += p[0] * q[1] - q[0] * p[1]; });
      if (area <= 0) return 'A platform is inside out. Move its corners back.';
    }
    const b = bounds(level);
    if (b.maxX - b.minX > MAX_SIZE || b.maxS - b.minS > MAX_SIZE) return `The level is too big. Keep it under ${MAX_SIZE} metres each way.`;
    if (!inside(level, ...level.tee) || wallDistance(level, level.tee) < 0.15) return 'Put the tee on a platform, away from the walls.';
    if (!inside(level, ...level.cup) || wallDistance(level, level.cup) < 0.5) return 'Put the cup on a platform, half a metre from any wall.';
    if (Math.hypot(level.tee[0] - level.cup[0], level.tee[1] - level.cup[1]) < 0.6) return 'The tee and the cup are too close together.';
    for (const rail of level.rails) {
      if (rail.some((p, i) => i && Math.hypot(p[0] - rail[i - 1][0], p[1] - rail[i - 1][1]) < 0.1)) return 'Two points of a rail are on the same spot. Move them apart.';
    }
    const covers = (p, reach) => level.posts.some((q) => Math.hypot(q.x - p[0], q.s - p[1]) < q.radius + reach)
      || level.movers.some((m) => m.kind === 'spin' && Math.hypot(m.x - p[0], m.s - p[1]) < 0.26 + reach)
      || level.blocks.some((q) => Math.abs(q.x - p[0]) < q.hx + reach && Math.abs(q.s - p[1]) < q.hs + reach);
    if (covers(level.tee, 0.13)) return 'Something is standing on the tee. Move it away.';
    if (covers(level.cup, 0.28)) return 'Something is standing on the cup. Move it away.';
    return null;
  }

  // Checks a level that comes from a file or from storage, and returns a tidy copy
  // with nothing unexpected in it. Returns null if it isn't a level.
  function clean(raw) {
    const fail = () => { throw new Error('not a level'); };
    const num = (v, low = -200, high = 200) => Number.isFinite(v) && v >= low && v <= high ? v : fail();
    const list = (v, max, each) => Array.isArray(v) && v.length <= max ? v.map(each) : fail();
    const point = (p) => Array.isArray(p) ? [num(p[0]), num(p[1])] : fail();
    const text = (v, max) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
    const color = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fail();
    try {
      if (raw.format !== 1) fail();
      const g = raw.ground, path = list(g.path, 100, point);
      if (path.length < 2 || path.some((p, i) => i && same(p, path[i - 1]))) fail();
      const stretch = ([leg, from, to, rise]) => [Number.isInteger(num(leg, 0, path.length - 2)) ? leg : fail(), num(from), num(to) > from ? to : fail(), num(rise, -5, 5)];
      const level = {
        format: 1, name: text(raw.name, 30) || 'My level', par: Math.round(num(raw.par, 1, 20)), hint: text(raw.hint, 200),
        colors: { turf: [color(raw.colors.turf[0]), color(raw.colors.turf[1])], wood: Math.round(num(raw.colors.wood, 0, 0xffffff)) },
        tee: point(raw.tee), cup: point(raw.cup),
        ground: {
          path, base: num(g.base, -5, 10), slopes: list(g.slopes, 50, stretch), humps: list(g.humps, 50, stretch),
          bowl: g.bowl ? { x: num(g.bowl.x), s: num(g.bowl.s), r: num(g.bowl.r, 1.5, 50), depth: num(g.bowl.depth, -5, 5) } : null,
        },
        areas: list(raw.areas, 60, ({ outline, open }) => ({
          outline: list(outline, 200, point),
          open: [...new Set(list(open || [], 200, (i) => Number.isInteger(i) && i >= 0 && i < outline.length ? i : fail()))],
        })),
        posts: list(raw.posts, 200, (p) => ({ x: num(p.x), s: num(p.s), radius: num(p.radius, 0.05, 3) })),
        blocks: list(raw.blocks, 200, (b) => ({ x: num(b.x), s: num(b.s), hx: num(b.hx, 0.05, 10), hs: num(b.hs, 0.05, 10) })),
        movers: list(raw.movers, 100, (m) => {
          const at = { kind: m.kind, x: num(m.x), s: num(m.s), speed: num(m.speed, -6, 6) };
          if (m.kind === 'orbit') return { ...at, orbit: num(m.orbit, 0, 20), radius: num(m.radius, 0.05, 3), phase: num(m.phase) };
          const size = { hx: num(m.hx, 0.05, 10), hs: num(m.hs, 0.05, 10) };
          if (m.kind === 'spin') return { ...at, ...size };
          return m.kind === 'slide' ? { ...at, ...size, reach: num(m.reach ?? 0, 0, 20), reachS: num(m.reachS ?? 0, 0, 20) } : fail();
        }),
        rails: list(raw.rails, 30, (rail) => list(rail, 100, (p) => [...point(p), num(p[2], -5, 20)])),
      };
      if (level.areas.some((a) => a.outline.length < 3) || level.rails.some((r) => r.length < 2)) fail();
      return level;
    } catch { return null; }
  }

  return { blank, fromHole, toHole, heightOf, inside, partner, same, copy, bounds, problem, clean };
})();
