// Levels from the level editor, as plain data that can be saved to a file.
// A level is a finished hole from holes.js, without the parts that can be worked out:
// its height formula (kept as the road in "ground"), the lanterns along its walls, and the
// post in the middle of every spinner. Corners run counter-clockwise, seen from above.
//
// Platforms (areas) can be at different heights:
// id:   a number that things use to say which platform they are on. Theirs is called on,
//       and for the tee and cup it comes third.
// lift: how far it is raised, or lowered if it is below zero. flat: it ignores the hills of the copied hole.
// ramp: { from, to, rise }, a slope that starts at wall from. With a to, it is a bridge: it
//       ends at wall to, and its heights follow the platforms it joins there.
// tall: [wall, height] for every wall that is not the usual height.
//
// hills:   { x, s, r, h }, a round bump in the turf, or a crater if h is below zero.
// tunnels: { x, s, wide, long, yaw }, the room inside, and how far it is turned, in degrees.
window.Golf = window.Golf || {};

Golf.createLevels = function () {
  const MAX_SIZE = 60; // metres
  const USUAL = 0.35;  // the height of a wall, as in course.js
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const ease = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const tidy = (v) => Math.round(v * 1000) / 1000;

  function blank() {
    return {
      format: 1, name: 'My level', par: 3, hint: '', colors: { turf: ['#3d9a80', '#46a58a'], wood: 0xd96f57 },
      tee: [0, 0], cup: [0, 10.5], ground: { path: [[0, -1.5], [0, 12]], base: 0, slopes: [], humps: [], bowl: null },
      areas: [{ id: 1, outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 12], [-1.5, 12]], open: [], tall: [], lift: 0, flat: true, ramp: null }],
      objects: [], blocks: [], movers: [], rails: [], hills: [], tunnels: [],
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
    if (hole.level) return clean({ ...copy(hole.level), name: `My ${hole.name}` });
    const { path, base, slopes, humps, bowl } = hole;
    return clean({
      ...blank(), ...copy({ par: hole.par, colors: hole.colors, tee: hole.tee, cup: hole.cup, areas: hole.areas.map(untangle), blocks: hole.blocks, movers: hole.movers, rails: hole.rails }),
      name: `My ${hole.name}`, ground: copy({ path, base, slopes, humps, bowl: bowl || null }),
      objects: copy(hole.objects.filter((o) => !o.auto)),
    });
  }

  const heightOf = (level) => Golf.groundOf(level.ground).height;

  // ---- Heights
  const wallOf = ({ outline }, i) => [outline[i], outline[(i + 1) % outline.length]];
  function slopeOf({ outline, ramp }) {
    if (!ramp) return () => 0;
    const line = (i) => {
      const [p, q] = wallOf({ outline }, i), size = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return (x, s) => Math.max(0, ((x - p[0]) * (p[1] - q[1]) + (s - p[1]) * (q[0] - p[0])) / size);
    };
    const from = line(ramp.from);
    if (ramp.to !== null) {
      const to = line(ramp.to);
      return (x, s) => { const a = from(x, s), b = to(x, s); return ramp.rise * ease(a / (a + b || 1)); };
    }
    const far = Math.max(0.1, ...outline.map((p) => from(...p)));
    return (x, s) => ramp.rise * ease(from(x, s) / far);
  }
  // Everything that stands on a platform, apart from the tee and the cup.
  const things = (level) => [level.objects, level.blocks, level.movers, level.hills, level.tunnels].flat();
  // The hills on a platform. One near its edge carries on over the next platform, if that is at the same height.
  const hillsOn = (level, a) => level.hills.filter(({ on }) => {
    const b = level.areas.findIndex((area) => area.id === on);
    return b === a || (b >= 0 && sameSurface(level, a, b));
  });
  // A height formula for every platform.
  function heights(level, ground = heightOf(level)) {
    return level.areas.map((area, a) => {
      const plain = slopeOf(area), hills = hillsOn(level, a);
      const slope = !hills.length ? plain : (x, s) => hills.reduce((sum, { x: hx, s: hs, r, h }) => {
        const d = Math.hypot(x - hx, s - hs) / r;
        return d < 1 ? sum + h * (1 + Math.cos(Math.PI * d)) / 2 : sum;
      }, plain(x, s));
      return area.flat ? (x, s) => area.lift + slope(x, s) : (x, s) => ground(x, s) + area.lift + slope(x, s);
    });
  }
  const isBridge = (area) => !!area.ramp && area.ramp.to !== null;
  // Which platform a thing at x, s is on, as an index.
  const indexOn = (level, on) => Math.max(0, level.areas.findIndex((a) => a.id === on));
  // The highest platform under a point, or -1.
  function below(level, all, x, s, y) {
    let best = -1, top = -Infinity;
    level.areas.forEach((a, i) => {
      if (!within(a.outline, x, s)) return;
      const h = all[i](x, s);
      if (h > top && h <= y + 0.01) { best = i; top = h; }
    });
    return best;
  }
  // After any change: bridges meet the platforms they join, and everything stands on a platform.
  function settle(level) {
    const ground = heightOf(level);
    for (let pass = 0; pass < 4; pass++) {
      let all = heights(level, ground), moved = false;
      level.areas.forEach((area, a) => {
        if (!isBridge(area)) return;
        const at = (i) => {
          const other = partner(level, a, i), [p, q] = wallOf(area, i);
          return other && all[other[0]]((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
        };
        const low = tidy(at(area.ramp.from) ?? area.lift), rise = tidy((at(area.ramp.to) ?? area.lift + area.ramp.rise) - low);
        if (low === area.lift && rise === area.ramp.rise) return;
        area.lift = low;
        area.ramp.rise = rise;
        moved = true;
        all = heights(level, ground);
      });
      if (!moved) break;
    }
    const all = heights(level, ground);
    const seat = (on, x, s) => {
      const now = level.areas.findIndex((a) => a.id === on);
      if (now >= 0 && within(level.areas[now].outline, x, s)) return on;
      // Moved off its platform: take the one nearest in height. New things go on top.
      const was = now >= 0 ? all[now](x, s) : Infinity;
      let best = null, least = Infinity, top = -Infinity;
      level.areas.forEach((a, i) => {
        if (!within(a.outline, x, s)) return;
        const h = all[i](x, s), away = was === Infinity ? 0 : Math.abs(h - was);
        if (away < least - 1e-6 || (away < least + 1e-6 && h > top)) { best = a.id; least = away; top = h; }
      });
      return best ?? (now >= 0 ? on : level.areas[0]?.id ?? 1);
    };
    for (const k of ['tee', 'cup']) level[k] = [level[k][0], level[k][1], seat(level[k][2], level[k][0], level[k][1])];
    for (const o of things(level)) o.on = seat(o.on, o.x, o.s);
    return level;
  }
  // Something worth knowing that doesn't stop the level from working, or null.
  function notice(level) {
    const all = heights(level), boxes = level.areas.map((a) => bounds({ areas: [a] }));
    if (level.hills.length) {
      const [x, s, on] = level.cup, height = all[indexOn(level, on)], rim = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => height(x + Math.cos(k * 0.785) * 0.4, s + Math.sin(k * 0.785) * 0.4));
      if (Math.max(...rim) - Math.min(...rim) > 0.08) return 'The cup is on the side of a hill. Move it to flatter ground.';
    }
    for (const area of level.areas) {
      if (!area.ramp) continue;
      const [p, q] = wallOf(area, area.ramp.from), size = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const long = Math.max(0.1, ...area.outline.map(([x, s]) => ((x - p[0]) * (p[1] - q[1]) + (s - p[1]) * (q[0] - p[0])) / size));
      if (Math.abs(area.ramp.rise) / long > 0.6) return 'A ramp is very steep. Make it longer, or the ball may not get up it.';
    }
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
      const A = boxes[a], B = boxes[b];
      for (let x = Math.max(A.minX, B.minX) + 0.2; x < Math.min(A.maxX, B.maxX); x += 0.5) for (let s = Math.max(A.minS, B.minS) + 0.2; s < Math.min(A.maxS, B.maxS); s += 0.5) {
        if (!within(level.areas[a].outline, x, s) || !within(level.areas[b].outline, x, s)) continue;
        const gap = Math.abs(all[a](x, s) - all[b](x, s));
        if (gap > 0.05 && gap < 0.65) return 'Two platforms are very close above each other. The ball needs a gap of 0.7 to pass underneath.';
      }
    }
    return null;
  }

  // Whether a platform lies over, or right beside, one that is lower down. It can't
  // stand on a thick rock then, because the rock would fill the space below.
  function overAnother(level, all, a) {
    const NEAR = 0.35, { outline } = level.areas[a], A = bounds({ areas: [level.areas[a]] });
    const beside = (x, s) => outline.some((p, i) => {
      const q = outline[(i + 1) % outline.length], dx = q[0] - p[0], ds = q[1] - p[1];
      const k = Math.min(1, Math.max(0, ((x - p[0]) * dx + (s - p[1]) * ds) / (dx * dx + ds * ds || 1)));
      return Math.hypot(x - p[0] - dx * k, s - p[1] - ds * k) < NEAR;
    });
    return level.areas.some((area, b) => {
      if (b === a) return false;
      const B = bounds({ areas: [area] });
      const x0 = Math.max(A.minX - NEAR, B.minX), x1 = Math.min(A.maxX + NEAR, B.maxX), s0 = Math.max(A.minS - NEAR, B.minS), s1 = Math.min(A.maxS + NEAR, B.maxS);
      if (x0 >= x1 || s0 >= s1) return false;
      const wide = Math.min(40, Math.ceil((x1 - x0) / 0.15)), tall = Math.min(40, Math.ceil((s1 - s0) / 0.15));
      for (let i = 0; i < wide; i++) for (let j = 0; j < tall; j++) {
        const x = x0 + (i + 0.5) * (x1 - x0) / wide, s = s0 + (j + 0.5) * (s1 - s0) / tall;
        if (all[b](x, s) < all[a](x, s) - 0.3 && within(area.outline, x, s) && (within(outline, x, s) || beside(x, s))) return true;
      }
      return false;
    });
  }

  // The level in the shape that course.js takes.
  function toHole(level) {
    const hole = copy(level);
    for (const m of hole.movers) if (m.kind === 'spin') hole.objects.push({ kind: 'post', x: m.x, s: m.s, radius: 0.26, on: m.on });
    hole.height = heightOf(level);
    // What the turf of platform i depends on, for course.js. At an open side it also meets other platforms.
    const shapeOf = ({ outline, open, lift, flat, ramp }) => [outline, open, lift, !!flat, ramp];
    const everyArea = [level.ground, level.areas.map(shapeOf)];
    hole.key = JSON.stringify(everyArea);
    // A level that is all on its own ground needs only one floor, like the original holes.
    const { slopes, humps, bowl, base } = level.ground, plain = !slopes.length && !humps.length && !bowl && !base;
    if (level.hills.length || level.areas.some((a) => a.lift || a.ramp || a.tall?.length || (a.flat && !plain))) {
      const all = heights(level, hole.height);
      hole.floors = all.map((height, i) => ({ height,
        key: JSON.stringify(level.areas[i].open.length ? [i, everyArea, level.hills] : [level.ground, shapeOf(level.areas[i]), hillsOn(level, i)]),
        raised: !!(level.areas[i].lift || level.areas[i].ramp) || overAnother(level, all, i) || hillsOn(level, i).some(({ h }) => h < -0.1) }));
    }
    const on = (v) => hole.floors ? indexOn(level, v) : undefined;
    for (const k of ['tee', 'cup']) hole[k][2] = on(hole[k][2]);
    for (const o of things(hole)) o.on = on(o.on);
    for (const [index, area] of hole.areas.entries()) area.outline.forEach((a, i) => {
      const b = area.outline[(i + 1) % area.outline.length], size = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (area.open.includes(i) || size < 3) return;
      for (let d = 1; d < size - 0.5; d += 12) {
        const dx = (b[0] - a[0]) / size, ds = (b[1] - a[1]) / size;
        const x = a[0] + dx * d + ds * 0.65, s = a[1] + ds * d - dx * 0.65;
        // Not by the tee, where it would stand between the camera and the ball.
        if (Math.hypot(x - hole.tee[0], s - hole.tee[1]) > 4 && ![-0.35, 0, 0.35].some((p) => [-0.35, 0, 0.35].some((q) => inside(level, x + p, s + q)))) hole.objects.push({ kind: 'lantern', x, s, on: hole.floors ? index : undefined });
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
    const [p, q] = ends(level.areas[a], i), found = [];
    for (const [b, area] of level.areas.entries()) {
      if (b === a) continue;
      const j = area.outline.findIndex((_, k) => { const [u, v] = ends(area, k); return same(u, q) && same(v, p); });
      if (j >= 0) found.push([b, j]);
    }
    if (found.length < 2) return found[0] ?? null;
    // With platforms over each other, it is the one nearest in height.
    const all = heights(level), x = (p[0] + q[0]) / 2, s = (p[1] + q[1]) / 2, away = ([b]) => Math.abs(all[b](x, s) - all[a](x, s));
    return found.reduce((best, one) => away(one) < away(best) ? one : best);
  }
  // Distance to the nearest wall, leaving out platforms above and below.
  function wallDistance(level, [x, s, on]) {
    let least = Infinity;
    const all = heights(level), own = all[indexOn(level, on)](x, s);
    level.areas.forEach(({ outline, open }, a) => outline.forEach((p, i) => {
      if (Math.abs(all[a](x, s) - own) > 0.6) return;
      if (open.includes(i) && partner(level, a, i)) return;
      const q = outline[(i + 1) % outline.length], dx = q[0] - p[0], ds = q[1] - p[1];
      const k = Math.min(1, Math.max(0, ((x - p[0]) * dx + (s - p[1]) * ds) / (dx * dx + ds * ds || 1)));
      least = Math.min(least, Math.hypot(x - p[0] - dx * k, s - p[1] - ds * k));
    }));
    return least;
  }
  // ---- What is at each wall: true if it is open, its height if that is special, and false if it is a usual wall.
  const wallsOf = ({ outline, open, tall = [] }) => outline.map((_, i) => open.includes(i) || (tall.find(([k]) => k === i)?.[1] ?? false));
  const setWalls = (area, walls) => Object.assign(area, {
    open: walls.flatMap((w, i) => w === true ? [i] : []), tall: walls.flatMap((w, i) => typeof w === 'number' ? [[i, w]] : []),
  });
  // One wall out of two: open only if both are, and as high as the higher one.
  const oneWall = (u, v) => u === true ? v : v === true ? u : Math.max(u || USUAL, v || USUAL) === USUAL ? false : Math.max(u || USUAL, v || USUAL);

  // ---- Merging platforms
  // How two platforms meet, seen from above: whether they overlap, how many metres of wall
  // they share, and the outline around both. That is null if it would have a hole in it.
  function meet(a, b, keep = () => false) {
    const pool = [], close = 0.005;
    const point = (p) => { let q = pool.find((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < close); if (!q) pool.push(q = [tidy(p[0]), tidy(p[1])]); return q; };
    const walls = (area) => wallsOf(area).map((open, i) => ({ p: point(area.outline[i]), q: point(area.outline[(i + 1) % area.outline.length]), open }));
    const A = walls(a), B = walls(b);
    // How far along a wall a point lies on it, from 0 to 1, or -1 if it isn't on it.
    const along = ({ p, q }, r) => {
      const dx = q[0] - p[0], ds = q[1] - p[1], size = Math.hypot(dx, ds);
      if (Math.abs((r[0] - p[0]) * ds - (r[1] - p[1]) * dx) / size > close) return -1;
      const t = ((r[0] - p[0]) * dx + (r[1] - p[1]) * ds) / size ** 2;
      return t > -close / size && t < 1 + close / size ? Math.min(1, Math.max(0, t)) : -1;
    };
    // Cut the walls of one wherever the other crosses or touches them.
    const pieces = (own, others) => own.flatMap((w) => {
      const { p, q } = w, dx = q[0] - p[0], ds = q[1] - p[1], stops = [[0, p], [1, q]];
      for (const o of others) {
        const t = along(w, o.p), ox = o.q[0] - o.p[0], os = o.q[1] - o.p[1], turn = dx * os - ds * ox;
        if (t > 0 && t < 1) stops.push([t, o.p]);
        if (Math.abs(turn) < 1e-9) continue;
        const k = ((o.p[0] - p[0]) * os - (o.p[1] - p[1]) * ox) / turn, m = ((o.p[0] - p[0]) * ds - (o.p[1] - p[1]) * dx) / turn;
        if (k > 0 && k < 1 && m >= 0 && m <= 1) stops.push([k, point([p[0] + dx * k, p[1] + ds * k])]);
      }
      stops.sort((u, v) => u[0] - v[0]);
      return stops.slice(1).flatMap(([, v], n) => v === stops[n][1] ? [] : [{ p: stops[n][1], q: v, open: w.open }]);
    });
    let overlap = false, shared = 0;
    const around = (list, other, outline, first) => list.flatMap((w) => {
      const mid = [(w.p[0] + w.q[0]) / 2, (w.p[1] + w.q[1]) / 2], size = Math.hypot(w.q[0] - w.p[0], w.q[1] - w.p[1]);
      const on = other.find((o) => along(o, mid) >= 0 && along(o, w.p) >= 0 && along(o, w.q) >= 0);
      if (!on) { const covered = within(outline, ...mid); overlap ||= covered; return covered ? [] : [w]; }
      const facing = (on.q[0] - on.p[0]) * (w.q[0] - w.p[0]) + (on.q[1] - on.p[1]) * (w.q[1] - w.p[1]) < 0;
      if (facing) { if (first) shared += size; return []; }
      overlap = true;
      return first ? [{ ...w, open: oneWall(w.open, on.open) }] : [];
    });
    const rest = [...around(pieces(A, B), B, b.outline, true), ...around(pieces(B, A), A, a.outline, false)];
    // Walk around what is left. More than one loop means a hole, or a corner that only just touches.
    const loop = [];
    let w = rest[0];
    while (w && loop.length <= rest.length) {
      loop.push(w);
      const next = rest.filter((o) => o.p === w.q);
      if (next.length !== 1) break;
      w = next[0];
      if (w === rest[0]) break;
    }
    if (loop.length !== rest.length || w !== rest[0] || rest.length < 3) return { overlap, shared, shape: null };
    // Leave out corners on a straight wall.
    for (let i = 0; i < loop.length && loop.length > 3; i++) {
      const u = loop[(i || loop.length) - 1], v = loop[i], ax = u.q[0] - u.p[0], as = u.q[1] - u.p[1], bx = v.q[0] - v.p[0], bs = v.q[1] - v.p[1];
      if (u.open !== v.open || keep(v.p) || Math.abs(ax * bs - as * bx) > 0.002 * Math.hypot(ax, as) * Math.hypot(bx, bs) || ax * bx + as * bs < 0) continue;
      u.q = v.q;
      loop.splice(i, 1);
      i = -1;
    }
    const shape = setWalls({ outline: loop.map((o) => [...o.p]) }, loop.map((o) => o.open));
    return { overlap, shared, shape: badShape({ areas: [shape] }) ? null : shape };
  }
  // Whether two platforms are one flat surface, or the same hills, wherever they meet.
  function sameSurface(level, a, b) {
    const [A, B] = [level.areas[a], level.areas[b]], { slopes, humps, bowl, base } = level.ground;
    if (A.ramp || B.ramp) return false;
    if (!!A.flat === !!B.flat) return Math.abs(A.lift - B.lift) < 0.001;
    return !slopes.length && !humps.length && !bowl && Math.abs(A.lift + (A.flat ? 0 : base) - B.lift - (B.flat ? 0 : base)) < 0.001;
  }
  // Makes one platform out of two, in place. Platform a goes into b. Says whether it worked.
  function merge(level, a, b) {
    const A = level.areas[a], B = level.areas[b], others = level.areas.filter((o) => o !== A && o !== B);
    const { shape } = meet(A, B, (p) => others.some((o) => o.outline.some((q) => same(p, q))));
    if (!shape) return false;
    Object.assign(B, shape);
    for (const o of things(level)) if (o.on === A.id) o.on = B.id;
    for (const k of ['tee', 'cup']) if (level[k][2] === A.id) level[k][2] = B.id;
    level.areas.splice(a, 1);
    return true;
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
  function badShape(level) {
    for (const { outline } of level.areas) {
      if (outline.some((p, i) => same(p, outline[(i + 1) % outline.length]))) return 'Two corners are on the same spot. Move them apart.';
      if (crosses(outline)) return 'Some walls cross or touch each other. Move the corners apart.';
      let area = 0;
      outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; area += p[0] * q[1] - q[0] * p[1]; });
      if (area <= 0) return 'A platform is inside out. Move its corners back.';
    }
    return null;
  }
  function problem(level) {
    if (!level.areas.length) return 'Add a platform to play on.';
    const bad = badShape(level);
    if (bad) return bad;
    const b = bounds(level);
    if (b.maxX - b.minX > MAX_SIZE || b.maxS - b.minS > MAX_SIZE) return `The level is too big. Keep it under ${MAX_SIZE} metres each way.`;
    const stands = ([x, s, on]) => within(level.areas[indexOn(level, on)].outline, x, s);
    if (!stands(level.tee) || wallDistance(level, level.tee) < 0.15) return 'Put the tee on a platform, away from the walls.';
    if (!stands(level.cup) || wallDistance(level, level.cup) < 0.5) return 'Put the cup on a platform, half a metre from any wall.';
    if (level.tee[2] === level.cup[2] && Math.hypot(level.tee[0] - level.cup[0], level.tee[1] - level.cup[1]) < 0.6) return 'The tee and the cup are too close together.';
    for (const rail of level.rails) {
      if (rail.some((p, i) => i && Math.hypot(p[0] - rail[i - 1][0], p[1] - rail[i - 1][1]) < 0.1)) return 'Two points of a rail are on the same spot. Move them apart.';
    }
    const covers = (p, reach) => level.objects.some((o) => o.on === p[2] && Golf.solidOf(o) && Math.hypot(o.x - p[0], o.s - p[1]) < Golf.solidOf(o).radius + reach)
      || level.movers.some((m) => m.on === p[2] && m.kind === 'spin' && Math.hypot(m.x - p[0], m.s - p[1]) < 0.26 + reach)
      || level.blocks.some((q) => q.on === p[2] && Math.abs(q.x - p[0]) < q.hx + reach && Math.abs(q.s - p[1]) < q.hs + reach)
      || level.tunnels.some((t) => {
        if (t.on !== p[2]) return false;
        const c = Math.cos(t.yaw * Math.PI / 180), n = Math.sin(t.yaw * Math.PI / 180), dx = p[0] - t.x, ds = p[1] - t.s;
        const side = Math.abs(dx * c + ds * n) - t.wide / 2;
        return Math.abs(ds * c - dx * n) < t.long / 2 + reach && side > -reach && side < Golf.TUNNEL.wall + reach;
      });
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
    const label = (v) => Number.isInteger(v) && v > 0 && v < 1e6 ? v : undefined;
    const stood = (p) => [...point(p), label(p[2])];
    const text = (v, max) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
    const wall = (i, outline) => Number.isInteger(i) && i >= 0 && i < outline.length ? i : fail();
    const color = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fail();
    try {
      if (raw.format !== 1) fail();
      const g = raw.ground, path = list(g.path, 100, point);
      if (path.length < 2 || path.some((p, i) => i && same(p, path[i - 1]))) fail();
      const stretch = ([leg, from, to, rise]) => [Number.isInteger(num(leg, 0, path.length - 2)) ? leg : fail(), num(from), num(to) > from ? to : fail(), num(rise, -5, 5)];
      const level = {
        format: 1, name: text(raw.name, 30) || 'My level', par: Math.round(num(raw.par, 1, 20)), hint: text(raw.hint, 200),
        colors: { turf: [color(raw.colors.turf[0]), color(raw.colors.turf[1])], wood: Math.round(num(raw.colors.wood, 0, 0xffffff)) },
        tee: stood(raw.tee), cup: stood(raw.cup),
        ground: {
          path, base: num(g.base, -5, 10), slopes: list(g.slopes, 50, stretch), humps: list(g.humps, 50, stretch),
          bowl: g.bowl ? { x: num(g.bowl.x), s: num(g.bowl.s), r: num(g.bowl.r, 1.5, 50), depth: num(g.bowl.depth, -5, 5) } : null,
        },
        areas: list(raw.areas, 60, ({ id, outline, open, tall, lift, flat, ramp }) => ({
          id: label(id), outline: list(outline, 200, point),
          open: [...new Set(list(open || [], 200, (i) => Number.isInteger(i) && i >= 0 && i < outline.length ? i : fail()))],
          tall: list(tall || [], 200, ([i, h]) => [wall(i, outline), num(h, 0.1, 20)]).filter(([i], k, all) => !(open || []).includes(i) && all.findIndex(([j]) => j === i) === k),
          lift: num(lift ?? 0, -100, 100), flat: flat === true,
          ramp: ramp ? { from: wall(ramp.from, outline), to: ramp.to === null ? null : wall(ramp.to, outline), rise: num(ramp.rise, -200, 200) } : null,
        })),
        // Levels made before objects.js have a list of posts instead. Objects that are no
        // longer in the game are left out.
        objects: list(raw.objects ?? list(raw.posts, 200, (p) => ({ ...p, kind: 'post' })), 400, (o) => ({
          kind: o.kind, x: num(o.x), s: num(o.s), radius: Number.isFinite(o.radius) ? num(o.radius, 0.05, 3) : undefined, on: label(o.on),
        })).filter((o) => Object.hasOwn(Golf.OBJECTS, o.kind)),
        blocks: list(raw.blocks, 200, (b) => ({ x: num(b.x), s: num(b.s), hx: num(b.hx, 0.05, 10), hs: num(b.hs, 0.05, 10), on: label(b.on) })),
        movers: list(raw.movers, 100, (m) => {
          const at = { kind: m.kind, x: num(m.x), s: num(m.s), on: label(m.on), speed: num(m.speed, -6, 6) };
          if (m.kind === 'orbit') return { ...at, orbit: num(m.orbit, 0, 20), radius: num(m.radius, 0.05, 3), phase: num(m.phase) };
          const size = { hx: num(m.hx, 0.05, 10), hs: num(m.hs, 0.05, 10) };
          if (m.kind === 'spin') return { ...at, ...size };
          return m.kind === 'slide' ? { ...at, ...size, reach: num(m.reach ?? 0, 0, 20), reachS: num(m.reachS ?? 0, 0, 20) } : fail();
        }),
        rails: list(raw.rails, 30, (rail) => list(rail, 100, (p) => [...point(p), num(p[2], -150, 150)])),
        hills: list(raw.hills || [], 60, (o) => ({ x: num(o.x), s: num(o.s), r: num(o.r, 0.5, 40), h: num(o.h, -30, 30), on: label(o.on) })),
        tunnels: list(raw.tunnels || [], 40, (o) => ({ x: num(o.x), s: num(o.s), wide: num(o.wide, 0.4, 10), long: num(o.long, 0.2, 40), yaw: num(o.yaw, -360, 360), on: label(o.on) })),
      };
      // Older levels have no numbers on their platforms.
      const used = new Set();
      for (const a of level.areas) {
        if (!a.id || used.has(a.id)) a.id = nextId(level);
        used.add(a.id);
      }
      if (level.areas.some((a) => a.outline.length < 3) || level.rails.some((r) => r.length < 2)) fail();
      return settle(level);
    } catch { return null; }
  }

  const nextId = (level) => Math.max(0, ...level.areas.map((a) => a.id || 0)) + 1;

  return { USUAL, things, wallsOf, setWalls, oneWall, blank: () => settle(blank()), fromHole, toHole, heightOf, heights, below, settle, notice, isBridge, indexOn, nextId, within, partner, meet, sameSurface, merge, same, copy, bounds, badShape, problem, clean };
};
Golf.levels = Golf.createLevels();
