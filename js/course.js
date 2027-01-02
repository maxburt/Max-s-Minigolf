// Turns a hole from holes.js into shapes that the physics and renderer share.
// World z is -s.
window.Golf = window.Golf || {};

Golf.BALL_RADIUS = 0.12;

// A tunnel's walls and roof. Its room is as high as a jump, and the roof is rounded, so a
// ball that lands on it rolls off. roof gives the outline from above the walls, as [across, up].
Golf.TUNNEL = {
  wall: 0.2, room: 0.85, edge: 0.12,
  roof(wide) {
    const half = wide / 2 + this.wall, rise = 0.25 + half * 0.35;
    return Array.from({ length: 13 }, (_, i) => { const k = 1 - i / 6; return [half * k, this.room + this.edge + rise * (1 - k * k)]; });
  },
};

// Where a moving piece is at a given time.
Golf.moverPose = function (m, time) {
  if (m.kind === 'spin') return { x: m.x, s: m.s, yaw: time * m.speed };
  if (m.kind === 'slide') return { x: m.x + Math.sin(time * m.speed) * m.reach, s: m.s + Math.sin(time * m.speed) * (m.reachS || 0), yaw: 0 };
  const a = m.phase + time * m.speed;
  return { x: m.x + Math.cos(a) * m.orbit, s: m.s + Math.sin(a) * m.orbit, yaw: 0 };
};

// before is an earlier course of the same level, if there is one. Turf that is still the same
// is taken from it, so the level editor can follow a drag.
Golf.buildCourse = function (THREE, hole, before = null) {
  const WALL_THICKNESS = 0.25, WALL_HEIGHT = 0.35, GRID = 0.1;
  const SLAB = 0.35; // thickness of a raised platform
  const { height } = hole;

  function within(outline, x, s) {
    let hit = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [xi, si] = outline[i], [xj, sj] = outline[j];
      if ((si > s) !== (sj > s) && x < (xj - xi) * (s - si) / (sj - si) + xi) hit = !hit;
    }
    return hit;
  }
  const inside = (x, s) => hole.areas.some((a) => within(a.outline, x, s));

  // ---- Floors. A hole from holes.js is one floor with one height for every spot.
  // A level from the editor can have a floor for each platform, over and under each other:
  // hole.floors holds { height, raised } for each area, and things say which one they are on.
  const floors = hole.floors
    ? hole.floors.map((f, i) => ({ ...f, areas: [hole.areas[i]], inside: (x, s) => within(hole.areas[i].outline, x, s) }))
    : [{ height, inside, raised: false, areas: hole.areas }];
  const floorOf = (thing) => floors[thing.on ?? 0];
  const heightOf = (thing, x = thing.x, s = thing.s) => floorOf(thing).height(x, s);
  // The floor a ball at height y rests on or falls towards, or null if there is none.
  function floorAt(x, s, y) {
    if (!hole.floors) return inside(x, s) ? floors[0] : null;
    let best = null, top = -Infinity;
    for (const f of floors) {
      if (!f.inside(x, s)) continue;
      const h = f.height(x, s);
      if (h > top && y > h - Golf.BALL_RADIUS / 3) { best = f; top = h; }
    }
    return best;
  }
  const tee = { x: hole.tee[0], s: hole.tee[1], on: hole.tee[2] };
  tee.y = heightOf(tee);
  const cup = { x: hole.cup[0], s: hole.cup[1], on: hole.cup[2], radius: 0.28, depth: 0.45 };
  cup.y = heightOf(cup);

  // Unit normal of the ground, in world axes.
  function normalAt(x, s, height = hole.height) {
    const e = 0.001;
    const dx = (height(x + e, s) - height(x - e, s)) / (2 * e);
    const ds = (height(x, s + e) - height(x, s - e)) / (2 * e);
    const length = Math.hypot(dx, 1, ds);
    return { x: -dx / length, y: 1 / length, z: ds / length };
  }

  const SEGMENTS = 40, ring = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a = i / SEGMENTS * Math.PI * 2;
    ring.push([cup.x + Math.cos(a) * cup.radius, cup.s + Math.sin(a) * cup.radius]);
  }

  // ---- Turf, for drawing only: a fine grid that follows the ground. Its rough
  // edges hide under the walls.
  const boundsOf = (areas) => {
    const all = areas.flatMap((a) => a.outline);
    return {
      minX: Math.min(...all.map((p) => p[0])), maxX: Math.max(...all.map((p) => p[0])),
      minS: Math.min(...all.map((p) => p[1])), maxS: Math.max(...all.map((p) => p[1])),
    };
  };
  const bounds = boundsOf(hole.areas);
  // The grid squares that a line from a to b passes through.
  function squaresAlong(a, b, each) {
    const N = GRID * 0.001, [p, q] = a[0] <= b[0] ? [a, b] : [b, a], upright = q[0] - p[0] < 1e-9;
    for (let i = Math.floor(p[0] / GRID); i <= q[0] / GRID; i++) {
      const x0 = Math.max(p[0], i * GRID + N), x1 = Math.min(q[0], (i + 1) * GRID - N);
      if (x0 > x1) continue;
      const at = (x) => upright ? p[1] : p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0]);
      const ends = upright ? [p[1], q[1]] : [at(x0), at(x1)], low = Math.min(...ends), high = Math.max(...ends);
      for (let j = Math.floor(low / GRID); j <= high / GRID; j++) if (high > j * GRID + N && low < (j + 1) * GRID - N) each(i, j);
    }
  }
  // The part of an outline within one grid square.
  function cutToSquare(outline, i, j) {
    let shape = outline;
    for (const [axis, line, side] of [[0, i * GRID, 1], [0, (i + 1) * GRID, -1], [1, j * GRID, 1], [1, (j + 1) * GRID, -1]]) {
      const from = shape, room = (p) => (p[axis] - line) * side;
      shape = [];
      from.forEach((p, n) => {
        const q = from[(n + 1) % from.length], a = room(p), b = room(q);
        if (a >= 0) shape.push(p);
        if (a * b < 0) shape.push([p[0] + (q[0] - p[0]) * a / (a - b), p[1] + (q[1] - p[1]) * a / (a - b)]);
      });
    }
    return shape.filter((p, n) => { const q = shape[(n + 1) % shape.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  }
  if (!hole.floors) floors[0].key = hole.key;
  const turfs = floors.map((f) => {
    const { height, inside } = f, bounds = boundsOf(f.areas);
    // Leave room for the cup, in every floor that meets there.
    const HALF = 5, hasCup = f === floorOf(cup), atCup = hasCup || Math.abs(height(cup.x, cup.s) - cup.y) < 0.3;
    // Everything that this turf depends on, if the level says so.
    const near = atCup && cup.x > bounds.minX - 1 && cup.x < bounds.maxX + 1 && cup.s > bounds.minS - 1 && cup.s < bounds.maxS + 1;
    const key = f.key && JSON.stringify([f.key, f.raised, hasCup, near && [cup.x, cup.s]]);
    const again = key && before?.turfs.find((t) => t.key === key);
    if (again) return again;
    const floor = { positions: [], normals: [], indices: [], raised: f.raised, key };
    const firstI = Math.floor(bounds.minX / GRID) - 1, firstJ = Math.floor(bounds.minS / GRID) - 1;
    const tall = Math.floor(bounds.maxS / GRID) - firstJ + 2;
    const known = new Int32Array((Math.floor(bounds.maxX / GRID) - firstI + 2) * tall).fill(-1);
    const vertex = (x, s) => {
      const n = normalAt(x, s, height);
      floor.positions.push(x, height(x, s), -s);
      floor.normals.push(n.x, n.y, n.z);
      return floor.positions.length / 3 - 1;
    };
    const gridVertex = (i, j) => {
      const spot = (i - firstI) * tall + j - firstJ;
      if (known[spot] < 0) known[spot] = vertex(i * GRID, j * GRID);
      return known[spot];
    };
    const cupI = Math.round(cup.x / GRID), cupJ = Math.round(cup.s / GRID);
    const nudge = GRID * 0.1;
    // Flat pieces between any points, as [x, s], with an optional round hole.
    const addShape = (outer, holes = []) => {
      const toV2 = (p) => new THREE.Vector2(p[0], p[1]), points = [outer, ...holes].flat(), base = floor.positions.length / 3;
      points.forEach(([x, s]) => vertex(x, s));
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer.map(toV2), holes.map((h) => h.map(toV2)))) {
        const [A, B, C] = [points[a], points[b], points[c]];
        const ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0;
        floor.indices.push(base + a, base + (ccw ? b : c), base + (ccw ? c : b));
      }
    };
    // No wall hides the turf's edge where a side is open, so it is cut exactly there.
    const onEdge = new Set();
    for (const { outline, open = [] } of f.areas) {
      for (const n of open) squaresAlong(outline[n], outline[(n + 1) % outline.length], (i, j) => onEdge.add(i + ',' + j));
    }
    // Where another platform carries on at the same height, there is no edge to see.
    const goesOn = (x, s) => inside(x, s) || floors.some((o) => o !== f && o.inside(x, s) && Math.abs(o.height(x, s) - height(x, s)) < 0.01);
    // The same test as inside, a row at a time: where each outline crosses the row.
    const crossings = (s) => f.areas.map(({ outline }) => outline.flatMap(([xi, si], n) => {
      const [xj, sj] = outline[(n || outline.length) - 1];
      return (si > s) !== (sj > s) ? [(xj - xi) * (s - si) / (sj - si) + xi] : [];
    })).filter((row) => row.length);
    const inRow = (row, x) => {
      for (const places of row) {
        let hit = false;
        for (const at of places) if (x < at) hit = !hit;
        if (hit) return true;
      }
      return false;
    };
    const rows = [];
    for (let j = firstJ; j <= bounds.maxS / GRID; j++) rows.push([crossings(j * GRID + nudge), crossings((j + 1) * GRID - nudge)]);
    for (let i = firstI; i <= bounds.maxX / GRID; i++) {
      for (let j = firstJ; j <= bounds.maxS / GRID; j++) {
        if (atCup && i >= cupI - HALF && i < cupI + HALF && j >= cupJ - HALF && j < cupJ + HALF) continue;
        const hair = GRID * 0.001, [l, r, n, u] = [i * GRID + hair, (i + 1) * GRID - hair, j * GRID + hair, (j + 1) * GRID - hair];
        if (onEdge.size && onEdge.has(i + ',' + j) && ![[l, n], [r, n], [r, u], [l, u]].every((p) => goesOn(...p))) {
          for (const { outline } of f.areas) {
            const shape = cutToSquare(outline, i, j);
            if (shape.length > 2) addShape(shape);
          }
          continue;
        }
        const x0 = i * GRID + nudge, x1 = (i + 1) * GRID - nudge, [lower, upper] = rows[j - firstJ];
        if (!inRow(lower, x0) && !inRow(lower, x1) && !inRow(upper, x1) && !inRow(upper, x0)) continue;
        const a = gridVertex(i, j), b = gridVertex(i + 1, j), c = gridVertex(i + 1, j + 1), d = gridVertex(i, j + 1);
        floor.indices.push(a, b, c, a, c, d);
      }
    }

    // A square patch with a round hole fills the space around the cup.
    if (!hasCup) return floor;
    const h = HALF * GRID;
    const square = [[cup.x - h, cup.s - h], [cup.x + h, cup.s - h], [cup.x + h, cup.s + h], [cup.x - h, cup.s + h]];
    addShape(square, [ring.slice().reverse()]);
    return floor;
  });

  // ---- Cup: a real hole with a wall and a bottom, so lip-outs happen naturally.
  const cupMesh = { positions: [], indices: [] };
  for (const [x, s] of ring) cupMesh.positions.push(x, cup.y, -s, x, cup.y - cup.depth, -s);
  cupMesh.positions.push(cup.x, cup.y - cup.depth, -cup.s);
  for (let i = 0; i < SEGMENTS; i++) {
    const top = i * 2, bottom = top + 1, nextTop = ((i + 1) % SEGMENTS) * 2, nextBottom = nextTop + 1;
    cupMesh.indices.push(top, nextTop, nextBottom, top, nextBottom, bottom);
    cupMesh.indices.push(SEGMENTS * 2, bottom, nextBottom);
  }

  // ---- Edges: a wall just outside the outline, or an open lip just inside it.
  const edges = [];
  const floorAbout = (index) => floors[hole.floors ? index : 0];
  // Where the wall of one platform carries on as the wall of another, as beside a bridge.
  // Gives the direction of that other wall at corner c, or null. starts: whether it starts there.
  function carriesOn(index, c, starts, dir) {
    if (!hole.key) return null;
    let best = null, most = -Infinity;
    for (const [other, { outline, open = [] }] of hole.areas.entries()) {
      if (other === index) continue;
      const n = outline.length;
      outline.forEach((p, k) => {
        if (Math.hypot(p[0] - c[0], p[1] - c[1]) > 0.01 || Math.abs(floorAbout(other).height(...c) - floorAbout(index).height(...c)) > 0.05) return;
        const [wall, gap] = starts ? [k, (k + n - 1) % n] : [(k + n - 1) % n, k];
        if (open.includes(wall) || !open.includes(gap)) return;
        const u = outline[wall], v = outline[(wall + 1) % n], size = Math.hypot(v[0] - u[0], v[1] - u[1]), way = [(v[0] - u[0]) / size, (v[1] - u[1]) / size];
        const straight = way[0] * dir[0] + way[1] * dir[1];
        if (straight > most) { best = way; most = straight; }
      });
    }
    return best;
  }
  for (const [index, { outline, open = [], tall = [] }] of hole.areas.entries()) {
    const n = outline.length, floor = floors[hole.floors ? index : 0], { height } = floor;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % n], before = outline[(i + n - 1) % n], after = outline[(i + 2) % n];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const convex = (p, q, r) => (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 1e-6;
      const isOpen = open.includes(i);
      // Walls reach just far enough past an outer corner to meet.
      const reach = (p, q, r) => {
        const ax = q[0] - p[0], as = q[1] - p[1], bx = r[0] - q[0], bs = r[1] - q[1];
        return WALL_THICKNESS * Math.min(1, (ax * bs - as * bx) / (Math.hypot(ax, as) * Math.hypot(bx, bs) + ax * bx + as * bs));
      };
      const grow = (p, q, r, neighbour) => convex(p, q, r) && !isOpen && !open.includes(neighbour) ? reach(p, q, r) : 0;
      const ground = (d) => height(a[0] + dir[0] * d, a[1] + dir[1] * d);
      const steps = Math.ceil(length / 0.2), heights = [];
      for (let k = 0; k <= steps; k++) heights.push(ground(length * k / steps));
      const low = Math.min(...heights), high = Math.max(...heights), sloped = high - low > 0.001;
      let from = -grow(before, a, b, (i + n - 1) % n);
      let to = length + grow(a, b, after, (i + 1) % n);
      const cuts = [from];
      if (sloped) for (let k = 0; k <= steps; k++) {
        // A straight stretch needs no extra pieces.
        if (k > 0 && k < steps && Math.abs(heights[k - 1] + heights[k + 1] - 2 * heights[k]) < 1e-6) continue;
        cuts.push(length * k / steps);
      }
      cuts.push(to);
      // Two walls that carry on are cut at the same slant, so that they meet. slant is how much
      // longer the outside of the wall is than the inside, at its start and its end.
      const slant = [0, 0], out = [dir[1], -dir[0]];
      if (!isOpen) for (const end of [0, 1]) {
        const way = open.includes(end ? (i + 1) % n : (i + n - 1) % n) && carriesOn(index, end ? b : a, !!end, dir);
        if (!way) continue;
        const [p, q] = end ? [dir, way] : [way, dir], turn = Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]);
        slant[end] = Math.max(-length * 0.45, WALL_THICKNESS * Math.max(-3, Math.min(1, Math.tan(turn / 2))));
        // On a very sharp inward bend, a square end would stick out into the other platform.
        const trim = turn < -Math.PI / 2 ? Math.min(length * 0.45, WALL_THICKNESS * Math.tan(-turn - Math.PI / 2)) : 0;
        if (end) to -= trim; else from += trim;
      }
      // Just inside an open edge the ground can be lower, and the lip must stay under it.
      const inner = (d) => height(a[0] + dir[0] * d - out[0] * WALL_THICKNESS, a[1] + dir[1] * d - out[1] * WALL_THICKNESS);
      const under = isOpen && hole.floors ? Math.min(low, ...heights.map((_, k) => inner(length * k / steps))) : low;
      // An open edge with another platform right behind it can't be seen.
      const joined = isOpen && !!hole.key && [0.02, 0.25, 0.5, 0.75, 0.98].every((k) => {
        const x = a[0] + dir[0] * length * k + out[0] * 0.02, s = a[1] + dir[1] * length * k + out[1] * 0.02;
        return hole.areas.some((o, other) => other !== index && within(o.outline, x, s) && Math.abs(floorAbout(other).height(x, s) - ground(length * k)) < 0.05);
      });
      edges.push({
        slant, inner, under, joined,
        a, dir, out, length, from, to, open: isOpen, wall: tall.find(([k]) => k === i)?.[1] ?? WALL_HEIGHT, low, high, sloped, ground, floor: floors.indexOf(floor),
        // The sides of a raised platform end at its underside. Others go down to the rock.
        raised: floor.raised, bottom: floor.raised ? low - SLAB : -0.6,
        cuts: cuts.filter((c, k) => k === 0 || c - cuts[k - 1] > 1e-6),
      });
    });
  }

  // ---- Rails: a smooth line through the given points, cut into short pieces.
  // Legs stand in pairs, wide enough apart for a ball to roll between them.
  const RAIL_RADIUS = 0.035, rails = [], legs = [];
  for (const points of hole.rails || []) {
    const curve = new THREE.CatmullRomCurve3(points.map(([x, s, y]) => new THREE.Vector3(x, y, -s)), false, 'centripetal');
    const pieces = Math.ceil(curve.getLength() / 0.1);
    const line = curve.getSpacedPoints(pieces), ends = [0];
    for (let i = 1; i <= pieces; i++) ends.push(ends[i - 1] + line[i].distanceTo(line[i - 1]));
    rails.push({ curve, line, ends, pieces, length: ends[pieces] });
    for (let i = 3; i <= pieces; i += 18) {
      const p = line[i], along = line[i].clone().sub(line[i - 1]).setY(0).normalize();
      const feet = [-0.32, 0.32].map((side) => ({ x: p.x - along.z * side, s: -(p.z + along.x * side) }));
      const below = hole.floors ? floorAt(p.x, -p.z, p.y) : floors[0];
      if (below && p.y - below.height(p.x, -p.z) < 0.6 && feet.every((foot) => below.inside(foot.x, foot.s) && p.y - below.height(foot.x, foot.s) > 0.05)) {
        legs.push({ top: p.y, yaw: Math.atan2(along.x, along.z), x: p.x, s: -p.z, feet: feet.map((foot) => ({ ...foot, ground: below.height(foot.x, foot.s) })) });
      }
    }
  }

  // The lowest and highest points, and how far a ball can fall before it is off the course.
  let low = 0, high = 0;
  if (hole.floors) {
    low = Infinity; high = -Infinity;
    for (const turf of turfs) {
      if (!turf.reach) {
        turf.reach = [Infinity, -Infinity];
        for (let i = 1; i < turf.positions.length; i += 3) turf.reach = [Math.min(turf.reach[0], turf.positions[i]), Math.max(turf.reach[1], turf.positions[i])];
      }
      low = Math.min(low, turf.reach[0]); high = Math.max(high, turf.reach[1]);
    }
    for (const { line } of rails) for (const { y } of line) { low = Math.min(low, y); high = Math.max(high, y); }
  }

  return {
    ...hole, low, high, lost: low - 1.5, tee, cup, objects: (hole.objects || []).map((o) => ({ ...o, solid: Golf.solidOf(o) })), blocks: hole.blocks || [], movers: hole.movers || [], tunnels: hole.tunnels || [], hilly: !!hole.hills?.length,
    layered: !!hole.floors, floors, floorAt, heightOf, SLAB,
    rails, legs, RAIL_RADIUS, LEG_RADIUS: 0.035, edges, turfs, cupMesh, bounds, inside, normalAt, WALL_THICKNESS, WALL_HEIGHT, MOVER_HEIGHT: 0.4,
  };
};
