// Turns a hole from holes.js into shapes that the physics and renderer share.
// World z is -s.
window.Golf = window.Golf || {};

Golf.BALL_RADIUS = 0.12;

// Where a moving piece is at a given time.
Golf.moverPose = function (m, time) {
  if (m.kind === 'spin') return { x: m.x, s: m.s, yaw: time * m.speed };
  if (m.kind === 'slide') return { x: m.x + Math.sin(time * m.speed) * m.reach, s: m.s + Math.sin(time * m.speed) * (m.reachS || 0), yaw: 0 };
  const a = m.phase + time * m.speed;
  return { x: m.x + Math.cos(a) * m.orbit, s: m.s + Math.sin(a) * m.orbit, yaw: 0 };
};

Golf.buildCourse = function (THREE, hole) {
  const WALL_THICKNESS = 0.25, WALL_HEIGHT = 0.35, GRID = 0.1;
  const { height } = hole;
  const cup = { x: hole.cup[0], s: hole.cup[1], y: height(...hole.cup), radius: 0.28, depth: 0.45 };
  const tee = { x: hole.tee[0], s: hole.tee[1] };

  function within(outline, x, s) {
    let hit = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [xi, si] = outline[i], [xj, sj] = outline[j];
      if ((si > s) !== (sj > s) && x < (xj - xi) * (s - si) / (sj - si) + xi) hit = !hit;
    }
    return hit;
  }
  const inside = (x, s) => hole.areas.some((a) => within(a.outline, x, s));

  // Unit normal of the ground, in world axes.
  function normalAt(x, s) {
    const e = 0.001;
    const dx = (height(x + e, s) - height(x - e, s)) / (2 * e);
    const ds = (height(x, s + e) - height(x, s - e)) / (2 * e);
    const length = Math.hypot(dx, 1, ds);
    return { x: -dx / length, y: 1 / length, z: ds / length };
  }

  // ---- Turf, for drawing only: a fine grid that follows the ground. Its rough
  // edges hide under the walls.
  const floor = { positions: [], normals: [], indices: [] };
  const known = new Map();
  const vertex = (x, s) => {
    const n = normalAt(x, s);
    floor.positions.push(x, height(x, s), -s);
    floor.normals.push(n.x, n.y, n.z);
    return floor.positions.length / 3 - 1;
  };
  const gridVertex = (i, j) => {
    const key = i + ',' + j;
    if (!known.has(key)) known.set(key, vertex(i * GRID, j * GRID));
    return known.get(key);
  };
  const all = hole.areas.flatMap((a) => a.outline);
  const bounds = {
    minX: Math.min(...all.map((p) => p[0])), maxX: Math.max(...all.map((p) => p[0])),
    minS: Math.min(...all.map((p) => p[1])), maxS: Math.max(...all.map((p) => p[1])),
  };
  const cupI = Math.round(cup.x / GRID), cupJ = Math.round(cup.s / GRID), HALF = 5;
  const nudge = GRID * 0.1;
  for (let i = Math.floor(bounds.minX / GRID) - 1; i <= bounds.maxX / GRID; i++) {
    for (let j = Math.floor(bounds.minS / GRID) - 1; j <= bounds.maxS / GRID; j++) {
      if (i >= cupI - HALF && i < cupI + HALF && j >= cupJ - HALF && j < cupJ + HALF) continue;
      const x0 = i * GRID + nudge, x1 = (i + 1) * GRID - nudge, s0 = j * GRID + nudge, s1 = (j + 1) * GRID - nudge;
      if (!inside(x0, s0) && !inside(x1, s0) && !inside(x1, s1) && !inside(x0, s1)) continue;
      const a = gridVertex(i, j), b = gridVertex(i + 1, j), c = gridVertex(i + 1, j + 1), d = gridVertex(i, j + 1);
      floor.indices.push(a, b, c, a, c, d);
    }
  }

  // A square patch with a round hole fills the space around the cup.
  const SEGMENTS = 40, ring = [], h = HALF * GRID;
  for (let i = 0; i < SEGMENTS; i++) {
    const a = i / SEGMENTS * Math.PI * 2;
    ring.push([cup.x + Math.cos(a) * cup.radius, cup.s + Math.sin(a) * cup.radius]);
  }
  const square = [[cup.x - h, cup.s - h], [cup.x + h, cup.s - h], [cup.x + h, cup.s + h], [cup.x - h, cup.s + h]];
  const toV2 = (p) => new THREE.Vector2(p[0], p[1]);
  const inner = ring.slice().reverse(), points = [...square, ...inner];
  const base = floor.positions.length / 3;
  points.forEach(([x, s]) => vertex(x, s));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(square.map(toV2), [inner.map(toV2)])) {
    const [A, B, C] = [points[a], points[b], points[c]];
    const ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0;
    floor.indices.push(base + a, base + (ccw ? b : c), base + (ccw ? c : b));
  }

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
  for (const { outline, open = [] } of hole.areas) {
    const n = outline.length;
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
      const from = -grow(before, a, b, (i + n - 1) % n);
      const to = length + grow(a, b, after, (i + 1) % n);
      const cuts = [from];
      if (sloped) for (let k = 0; k <= steps; k++) {
        // A straight stretch needs no extra pieces.
        if (k > 0 && k < steps && Math.abs(heights[k - 1] + heights[k + 1] - 2 * heights[k]) < 1e-6) continue;
        cuts.push(length * k / steps);
      }
      cuts.push(to);
      edges.push({
        a, dir, out: [dir[1], -dir[0]], from, to, open: isOpen, low, high, sloped, ground,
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
      const drop = p.y - height(p.x, -p.z);
      if (drop < 0.6 && feet.every((foot) => inside(foot.x, foot.s))) {
        legs.push({ top: p.y, yaw: Math.atan2(along.x, along.z), x: p.x, s: -p.z, feet: feet.map((foot) => ({ ...foot, ground: height(foot.x, foot.s) })) });
      }
    }
  }

  return {
    ...hole, tee, cup, posts: hole.posts || [], blocks: hole.blocks || [], movers: hole.movers || [],
    rails, legs, RAIL_RADIUS, LEG_RADIUS: 0.035, edges, floor, cupMesh, bounds, inside, normalAt, WALL_THICKNESS, WALL_HEIGHT, POST_HEIGHT: 0.6, MOVER_HEIGHT: 0.4,
  };
};
