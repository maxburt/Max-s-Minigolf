// The holes. Plan coordinates are (x, s): s points away from the tee.
// Each hole is a road, described by the corners of its middle line. Leg 0 runs from
// corner 0 to corner 1, and so on. Most things are placed by leg and by metres along it.
// path:   corners [x, s]. Legs must run straight along x or s, except where nothing opens on them.
// half:   half the road's width. cut: how far corners are cut off, so balls bank round them.
// slopes: [leg, from, to, rise]   humps: [leg, from, to, height]. Keep both 3 from corners.
// gaps:   [leg, from, to], empty space to jump   cliffs: [leg, from, to, side], no wall
// wide:   [leg, from, to, half]
// nook:   [leg, from, to, side, depth], a side pocket that hides the start of a rail
// gates:  [leg, at, speed]   spins: [leg, at, half length, speed]
// objects: [name, leg, at, side offset, radius], anything from objects.js, such as
//          ['post', 1, 9, 0.5, 0.35]. Leave out the radius for the normal size
// blocks: [leg, at, side offset, half width]
// rails:  hidden shortcuts, as points [x, s, height] the rail's top passes through. A jump
//         reaches about 0.45 above the ground, and the ball fits under a rail 0.32
//         above it. Keep a rail 0.45 above the ground where it crosses a wall.
// A side is 1 for right and -1 for left, facing away from the tee.
// Cups and open edges must sit on multiples of 0.1, to line up with the turf grid.
window.Golf = window.Golf || {};

(() => {
  const ease = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const tidy = (v) => Math.round(v * 1000) / 1000;
  // Math.hypot can differ in the last digit between browsers, and every player needs the same holes.
  const span = (a, b) => Math.sqrt(a * a + b * b);

  // The ground under a road: a height for every distance along it, taken from the
  // nearest leg. Levels from the editor use it too.
  Golf.groundOf = function ({ path, base = 0, slopes = [], humps = [], bowl }) {
    let length = 0;
    const legs = path.slice(1).map(([x, s], i) => {
      const [x0, s0] = path[i], size = span(x - x0, s - s0);
      length += size;
      return { x: x0, s: s0, dx: (x - x0) / size, ds: (s - s0) / size, size, start: length - size };
    });
    const rises = slopes.map(([leg, from, to, rise]) => [legs[leg].start + from, to - from, rise]);
    const bumps = humps.map(([leg, from, to, top]) => [legs[leg].start + from, to - from, top]);
    const along = (x, s) => {
      let nearest = Infinity, far = 0;
      for (const l of legs) {
        const d = Math.min(l.size, Math.max(0, (x - l.x) * l.dx + (s - l.s) * l.ds));
        const away = (x - l.x - l.dx * d) ** 2 + (s - l.s - l.ds * d) ** 2;
        if (away < nearest) { nearest = away; far = l.start + d; }
      }
      return far;
    };
    const height = (x, s) => {
      const far = along(x, s);
      let h = base;
      for (const [from, size, rise] of rises) h += rise * ease((far - from) / size);
      for (const [from, size, top] of bumps) if (far > from && far < from + size) h += top / 2 * (1 - Math.cos(Math.PI * 2 * (far - from) / size));
      if (bowl) h -= bowl.depth * (1 - ease((span(x - bowl.x, s - bowl.s) - 0.6) / (bowl.r - 1)));
      return h;
    };
    return { legs, length, along, height };
  };

  function build(spec) {
    const { path, half = 1.5, cut = 1.5, base = 0, slopes = [], humps = [], gaps = [], cliffs = [], wide = [], nooks = [], bowl } = spec;
    const { legs, length, along, height } = Golf.groundOf(spec);
    // A point on a leg, and optionally to its right.
    const at = (leg, d, side = 0) => {
      const l = legs[leg];
      return [tidy(l.x + l.dx * d + l.ds * side), tidy(l.s + l.ds * d - l.dx * side)];
    };

    // ---- Outlines: walk along the road, noting where its width or its edges change.
    const stops = [];
    legs.forEach((l, i) => {
      const marks = new Map([[i ? cut : 0, half], [i < legs.length - 1 ? l.size - cut : l.size, half]]);
      for (const [leg, from, to] of [...gaps, ...cliffs, ...nooks]) if (leg === i) marks.set(from, half).set(to, half);
      for (const [leg, from, to, w] of wide) if (leg === i) marks.set(from, half).set(from + 0.8, w).set(to - 0.8, w).set(to, half);
      for (const [d, w] of [...marks].sort((a, b) => a[0] - b[0])) {
        const on = (list, side) => list.some(([leg, from, to, which]) => leg === i && d >= from && d < to && (!side || which === side));
        const [x, s] = at(i, d);
        if (stops.length && span(stops.at(-1).x - x, stops.at(-1).s - s) < 0.01) stops.pop();
        stops.push({ x, s, w, gap: on(gaps), open: { 1: on(cliffs, 1) || on(nooks, 1), [-1]: on(cliffs, -1) || on(nooks, -1) } });
      }
    });
    const areas = [];
    let run = [];
    const finish = (endOpen) => {
      const n = run.length, way = run.slice(1).map((p, i) => {
        const q = run[i], size = span(p.x - q.x, p.s - q.s);
        return [(p.x - q.x) / size, (p.s - q.s) / size];
      });
      const edge = (side) => run.map((p, i) => {
        const a = way[Math.max(0, i - 1)], b = way[Math.min(n - 2, i)], k = p.w * side / (1 + a[0] * b[0] + a[1] * b[1]);
        return [tidy(p.x + (a[1] + b[1]) * k), tidy(p.s - (a[0] + b[0]) * k)];
      });
      const open = [];
      for (let i = 0; i < n - 1; i++) {
        if (run[i].open[1]) open.push(i);
        if (run[i].open[-1]) open.push(2 * n - 2 - i);
      }
      if (endOpen) open.push(n - 1);
      if (areas.length) open.push(2 * n - 1);
      areas.push({ outline: [...edge(1), ...edge(-1).reverse()], open });
      run = [];
    };
    for (const stop of stops) {
      run.push(stop);
      if (stop.gap) finish(true);
    }
    finish(!!bowl);
    for (const [leg, from, to, side, depth] of nooks) {
      const [a, b] = [at(leg, from, side * half), at(leg, to, side * half)], [c, d] = [at(leg, to, side * (half + depth)), at(leg, from, side * (half + depth))];
      areas.push(side > 0 ? { outline: [a, d, c, b], open: [3] } : { outline: [a, b, c, d], open: [0] });
    }
    if (bowl) {
      const corners = [], r = bowl.r / Math.cos(Math.PI / 8);
      for (let i = 0; i < 8; i++) corners.push([-67.5 + i * 45].map((a) => [tidy(bowl.x + r * Math.cos(a * Math.PI / 180)), tidy(bowl.s + r * Math.sin(a * Math.PI / 180))])[0]);
      areas.push({ outline: [...corners, [bowl.x - half, bowl.s - bowl.r], [bowl.x + half, bowl.s - bowl.r]], open: [8] });
    }

    // ---- Things on the road. Boxes line up with the axes.
    const box = (leg, across, along) => legs[leg].dx === 0 ? { hx: across, hs: along } : { hx: along, hs: across };
    const place = (leg, d, side) => { const [x, s] = at(leg, d, side); return { x, s }; };
    const movers = [
      ...(spec.gates || []).map(([leg, d, speed]) => ({ kind: 'slide', ...place(leg, d), ...box(leg, 0.5, 0.15), ...(legs[leg].dx === 0 ? { reach: 0.9 } : { reach: 0, reachS: 0.9 }), speed })),
      ...(spec.spins || []).map(([leg, d, size, speed]) => ({ kind: 'spin', ...place(leg, d), hx: size, hs: 0.1, speed })),
      ...(spec.moons || []).map(([orbit, phase, speed]) => ({ kind: 'orbit', x: bowl.x, s: bowl.s, orbit, radius: 0.24, phase, speed })),
    ];
    // The ones marked auto are added by themselves: a post in every spinner, and the lanterns.
    const objects = [
      ...(spec.spins || []).map(([leg, d]) => ({ kind: 'post', ...place(leg, d), radius: 0.26, auto: true })),
      ...(spec.objects || []).map(([kind, leg, d, side, radius]) => ({ kind, ...place(leg, d, side), radius })),
    ];
    const blocks = (spec.blocks || []).map(([leg, d, side, size]) => ({ ...place(leg, d, side), ...box(leg, size, 0.15) }));

    // Lanterns line the road wherever they fit.
    const inside = (x, s) => areas.some(({ outline }) => {
      let hit = false;
      outline.forEach(([xi, si], i) => {
        const [xj, sj] = outline[(i || outline.length) - 1];
        if ((si > s) !== (sj > s) && x < (xj - xi) * (s - si) / (sj - si) + xi) hit = !hit;
      });
      return hit;
    });
    legs.forEach((l, i) => {
      for (let d = 1, side = 1; d < l.size; d += 5, side = -side) {
        const [x, s] = at(i, d, side * (half + 0.65));
        if (![-0.35, 0, 0.35].some((a) => [-0.35, 0, 0.35].some((b) => inside(x + a, s + b)))) objects.push({ kind: 'lantern', x, s, auto: true });
      }
    });

    const last = legs.length - 1, tenth = (p) => p.map((v) => Math.round(v * 10) / 10);
    return {
      name: spec.name, par: spec.par, hint: spec.hint, colors: spec.colors, rails: spec.rails,
      tee: at(0, 1.5), cup: bowl ? [bowl.x, bowl.s] : tenth(at(last, legs[last].size - 1.5)),
      length: Math.round(length), drops: gaps.length + cliffs.length > 0,
      path, base, slopes, humps, bowl, areas, height, along, movers, objects, blocks,
    };
  }

  // A rail that leaves a high nook, winds down one and a quarter turns and lands.
  const corkscrew = [[6.8, 10.6, 2.72], [8.8, 10.8, 2.88], [10.2, 12.2, 2.95], [10.9, 15, 2.85]];
  for (let i = 0; i <= 15; i++) {
    const a = i * Math.PI / 6;
    corkscrew.push([tidy(8 + 3 * Math.cos(a)), tidy(18 + 3 * Math.sin(a)), tidy(2.7 - 1.6 * i / 15)]);
  }
  corkscrew.push([3, 20.6, 0.95], [-3, 19.4, 0.85], [-7, 17.2, 0.75], [-8.5, 14.6, 0.6], [-8.8, 12.6, 0.35]);

  Golf.HOLES = [
    {
      name: 'Lantern Bend', par: 6,
      hint: 'Drag back from the ball and let go to putt. Space jumps, and holding it jumps higher. Every hole hides a rail somewhere off the road. Jump on, and balance with A and D.',
      path: [[0, -1.5], [0, 14], [12, 14], [12, 2], [22, 2], [22, 24], [10, 24]],
      humps: [[0, 5, 9, 0.45], [4, 14.5, 18, 0.4]],
      wide: [[4, 5, 13, 2.6]],
      objects: [['post', 1, 9, 0.5, 0.35], ['post', 4, 7.5, 1, 0.35], ['post', 4, 9, -1, 0.35], ['post', 4, 10.5, 1, 0.35]],
      blocks: [[2, 6, 0.8, 0.7], [5, 5, -0.8, 0.7]],
      gates: [[3, 5, 1.3]],
      nooks: [[1, 2.4, 7.4, -1, 2]],
      rails: [[[5, 16.6, 0.32], [6.6, 17, 0.5], [8, 18.6, 0.7], [9.4, 21, 0.8], [11.4, 22.8, 0.6], [13.4, 23.6, 0.35]]],
      colors: { turf: ['#3d9a80', '#46a58a'], wood: 0xd96f57 },
    },
    {
      name: 'Skipping Stones', par: 7,
      hint: 'Hold Space while the ball rolls to jump the gaps. There are seven of them.',
      path: [[0, -1.5], [0, 18], [-12, 18], [-12, 34], [6, 34], [6, 24], [16, 24]],
      gaps: [[0, 7.5, 8.9], [0, 11.5, 12.9], [1, 7.4, 8.8], [2, 5, 6.4], [2, 9, 10.4], [3, 7, 8.4], [5, 3.5, 4.9]],
      objects: [['post', 1, 6.6, 0.9, 0.3], ['post', 3, 12, 0, 0.3]],
      gates: [[3, 4.5, 1.5], [4, 5, 1.7]],
      nooks: [[1, 2.2, 6.6, 1, 2.2]],
      rails: [[[-3.9, 20.2, 0.32], [-5.1, 21.5, 0.5], [-5.2, 23.6, 0.7], [-2.6, 26.4, 0.85], [1.6, 28.6, 0.9], [6, 29, 0.9], [9.6, 28, 0.8], [11.8, 26, 0.6], [13, 24.2, 0.35]]],
      colors: { turf: ['#3f8fa8', '#4a9bb3'], wood: 0xe0a04f },
    },
    {
      name: 'Turnstile', par: 7,
      hint: 'The road spirals in to the cup, with a turnstile or a gate on every stretch.',
      path: [[0, -1.5], [0, 20], [-20, 20], [-20, 2], [-5.5, 2], [-5.5, 14], [-14, 14]],
      wide: [[0, 7, 13, 2.2], [2, 5.5, 11.5, 2.2]],
      spins: [[0, 10, 1.6, 1.1], [1, 11.5, 1.1, -1.2], [2, 8.5, 1.6, 1.2], [4, 6, 1.1, -1.3]],
      gates: [[0, 16, 1.5], [1, 16, 1.6], [3, 5, 1.7], [3, 9.5, 1.3]],
      nooks: [[1, 3, 8.4, 1, 2]],
      rails: [[[-5.6, 22.6, 0.32], [-7.4, 22.9, 0.5], [-9.6, 22.8, 0.8], [-11.8, 21, 0.95], [-12.4, 18, 0.9], [-11.6, 15.6, 0.65], [-11.2, 14, 0.35]]],
      colors: { turf: ['#8a9a45', '#96a650'], wood: 0xb8597a },
    },
    {
      name: 'Cloud Step', par: 7,
      hint: 'Three ramps climb to the cup. Hit them hard, or you roll back down.',
      path: [[0, -1.5], [0, 12], [10, 12], [10, -2], [20, -2], [20, 18], [6, 18]],
      slopes: [[0, 2.8, 6.8, 0.7], [2, 4, 9, 0.7], [4, 4, 9, 0.4]],
      objects: [['post', 1, 5, 0, 0.35], ['post', 3, 5, 0.6, 0.35], ['post', 5, 7, -0.5, 0.35]],
      gates: [[2, 10.6, 1.3], [4, 13, 1.5]],
      nooks: [[0, 7, 11, -1, 2]],
      rails: [[[-2.6, 7.4, 1.02], [-2.7, 9.4, 1.1], [-2.6, 11.8, 1.25], [-1, 15.2, 1.7], [2.4, 17.6, 2.15], [6, 18, 2.3], [8.4, 18, 2.14]]],
      colors: { turf: ['#5b86b8', '#6691c2'], wood: 0xe8e0ee },
    },
    {
      name: 'Moonwell', par: 7,
      hint: 'Four long bends lead to the bowl, where five moons guard the cup.',
      path: [[0, -1.5], [0, 12], [16, 12], [16, 28], [0, 28], [0, 36]],
      base: 0.6, bowl: { x: 0, s: 40, r: 4, depth: 0.6 },
      humps: [[1, 5, 9, 0.4]],
      moons: [[1.35, 0, 0.8], [1.35, 2.094, 0.8], [1.35, 4.189, 0.8], [2.6, 0, -0.6], [2.6, 3.142, -0.6]],
      objects: [['post', 0, 7, 0, 0.3], ['post', 2, 11, 0, 0.3], ['post', 3, 11, 0.6, 0.3], ['post', 3, 11, -0.6, 0.3]],
      spins: [[3, 6, 1.1, 1.2]],
      gates: [[1, 12, 1.5], [4, 4, 1.6]],
      nooks: [[2, 4, 9, -1, 2]],
      rails: [[[13.6, 18.6, 0.92], [13, 20.2, 1.1], [11.4, 23, 1.35], [8, 27.4, 1.5], [4.6, 32, 1.45], [2.4, 35.8, 1.25], [1.6, 37.6, 0.95]]],
      colors: { turf: ['#5a4f96', '#655aa3'], wood: 0xd6b25e },
    },
    {
      name: 'Rail Yard', par: 7,
      hint: 'The road goes right around the yard and ends in the middle. This yard hides two rails.',
      path: [[0, -1.5], [0, 10], [18, 10], [18, 28], [0, 28], [0, 19], [9, 19]],
      wide: [[3, 5, 12, 2.4]],
      objects: [['post', 0, 6, 0, 0.3], ['post', 3, 7, 0.9, 0.35], ['post', 3, 10, -0.9, 0.35]],
      blocks: [[1, 10.5, -0.8, 0.7], [1, 12.5, 0.8, 0.7], [5, 3.6, 0.8, 0.7]],
      spins: [[2, 13, 1.1, 1.2], [3, 8.5, 1.1, -1.1]],
      gates: [[2, 3.4, 1.4], [4, 4.5, 1.5]],
      nooks: [[1, 2.6, 7.6, -1, 2], [2, 4.6, 10, 1, 2]],
      rails: [
        [[5.4, 12.6, 0.32], [7, 12.9, 0.5], [9.8, 13.8, 0.7], [12, 16, 0.8], [11.8, 18.4, 0.75], [10, 19.2, 0.6], [7.6, 19, 0.35]],
        [[20.6, 17, 0.32], [20.6, 18.6, 0.5], [19.8, 21.2, 0.85], [16.6, 23.4, 0.95], [11, 23.8, 0.9], [4, 24, 0.75], [1.2, 23.2, 0.55], [0, 21.6, 0.35]],
      ],
      colors: { turf: ['#3f7f8c', '#4a8b98'], wood: 0xd9544f },
    },
    {
      name: 'Crosswinds', par: 7,
      hint: 'Up one side, over the top and down the other, past eight things that want to knock you back.',
      path: [[0, -1.5], [0, 8], [8, 16], [8, 30], [-4, 42], [-16, 30], [-16, 16]], cut: 0.6,
      gates: [[0, 4.5, 1.5], [2, 3, 1.8], [2, 11, 1.5], [5, 4, 1.6], [5, 8, 1.9]],
      spins: [[1, 5.6, 1.1, 1.3], [3, 8.5, 1.1, -1.4], [4, 8.5, 1.1, 1.4]],
      nooks: [[2, 4.4, 9.4, -1, 2]],
      rails: [[[5.6, 23.2, 0.32], [5.4, 24.8, 0.5], [4, 27.4, 0.75], [0.6, 29.6, 0.9], [-5, 30, 0.95], [-10.6, 28.8, 0.9], [-14.2, 26.4, 0.65], [-15.8, 23.8, 0.35]]],
      colors: { turf: ['#b07f4a', '#bb8a55'], wood: 0x4f7f8f },
    },
    {
      name: 'High Line', par: 8,
      hint: 'Two ramps lead to the top deck. Watch the edges: some of them have no wall.',
      path: [[0, -1.5], [0, 14], [16, 14], [16, 30], [30, 30], [30, 10], [20.5, 10]],
      slopes: [[0, 4, 9, 0.7], [2, 3, 8, 0.7]],
      cliffs: [[1, 9, 13, 1], [3, 4, 9, -1], [4, 9, 13, -1]],
      objects: [['post', 1, 11, 0, 0.3], ['post', 3, 6.5, 0, 0.3], ['post', 5, 4, 0.5, 0.3]],
      gates: [[2, 11, 1.5], [4, 5, 1.6], [4, 15.5, 1.8]],
      nooks: [[1, 2.6, 7.8, -1, 2]],
      rails: [[[4.6, 16.5, 1.02], [6.8, 16.6, 1.12], [9.4, 17.2, 1.28], [14, 20.2, 1.75], [20, 21.4, 1.9], [26, 20.4, 1.93], [28.8, 18.2, 1.87], [29.9, 16.2, 1.73]]],
      colors: { turf: ['#56883f', '#61944a'], wood: 0x7a5aa8 },
    },
    {
      name: 'Corkscrew', par: 9,
      hint: 'The longest road of all winds down from the sky, with a cliff on the back stretch.',
      path: [[0, -1.5], [0, 8], [18, 8], [18, 30], [-14, 30], [-14, 12], [-6, 12]],
      base: 2.4, slopes: [[1, 10, 15, -0.8], [2, 5, 11, -0.8], [3, 10, 17, -0.8]],
      cliffs: [[3, 20, 25, 1]],
      objects: [['post', 0, 6, 0, 0.3], ['post', 2, 13, 0.5, 0.3], ['post', 3, 22.5, 0, 0.3], ['post', 4, 7, 0, 0.3]],
      spins: [[2, 16.5, 1.1, 1.3]],
      gates: [[3, 7, 1.4], [3, 28, 1.6], [4, 11.5, 1.7]],
      nooks: [[1, 3.6, 9.2, -1, 2]],
      rails: [corkscrew],
      colors: { turf: ['#9a4f6e', '#a65a79'], wood: 0xe3b04f },
    },
  ].map(build);
})();
