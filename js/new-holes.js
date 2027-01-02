// Holes made of the level editor's pieces: platforms at different heights, ramps, hills,
// tunnels and tall walls. They are written as level data, explained in levels.js, and
// follow the holes from holes.js. To add one, give it an entry here.
//
// platform(outline, more)   corners run counter-clockwise. Two platforms join by themselves
//                           where they have a wall with the same two corners
// box(x0, s0, x1, s1)       the outline of a rectangle. Its walls are 0 near, 1 right, 2 far, 3 left
// more                      lift: its height   open: walls to leave out   tall: [[wall, height]]
//                           climb: [from wall, to wall, rise] makes it a ramp. to is null if
//                           nothing follows, and then the ball launches off its far end
// route                     the way to the cup, as [x, s, height], for the checks
window.Golf = window.Golf || {};

(() => {
  const box = (x0, s0, x1, s1) => [[x0, s0], [x1, s0], [x1, s1], [x0, s1]];
  const platform = (outline, { lift = 0, open = [], tall = [], climb = null } = {}) => ({
    outline, open: [...open], tall, lift, flat: true, ramp: climb && { from: climb[0], to: climb[1], rise: climb[2] },
  });
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];

  const list = [
    {
      name: 'Big Air', par: 6,
      hint: 'Hit the ramp as hard as you can. A fast ball flies over the gap, and a slow one rolls back or falls in.',
      colors: { turf: ['#4a8f6a', '#549a74'], wood: 0xe07b4f },
      tee: [0, 0, 1], cup: [21, 0.5, 9],
      areas: [
        platform([[-1.5, -1.5], [1.5, -1.5], [1.5, 3.5], [1.5, 9], [-1.5, 9]]),
        platform(box(-1.5, 9, 1.5, 12), { open: [2], climb: [0, null, 1] }),
        platform([[-3, 14], [3, 14], [3, 20], [3, 23.5], [3, 25], [-3, 25]], { lift: 0.8, open: [0], tall: [[4, 1.2]] }),
        platform(box(3, 20, 9, 23.5), { lift: 0.8, climb: [3, 1, -0.8] }),
        platform([[9, 19.5], [19.5, 19.5], [22.5, 19.5], [24, 19.5], [24, 24.5], [9, 24.5], [9, 23.5], [9, 20]]),
        platform(box(19.5, 12, 22.5, 19.5)),
        platform(box(19.5, 9, 22.5, 12), { open: [0], climb: [2, null, 1] }),
        platform(box(1.5, 3.5, 3.5, 9)),
        platform(box(17, -3, 25, 7), { lift: 0.8, open: [2], tall: [[0, 1.2]] }),
      ],
      hills: [{ x: 14.5, s: 22, r: 2, h: -1, on: 5 }],
      objects: [{ kind: 'post', x: 18.6, s: 2.4, on: 9 }, { kind: 'post', x: 23.4, s: 2.4, on: 9 }],
      rails: [[[2.5, 6.6, 0.32], [2.6, 8, 0.43], [3, 9.6, 0.58], [4.8, 11.8, 0.85], [9, 13.4, 1.25], [14, 12.8, 1.5], [18.4, 10, 1.5], [20.5, 6.6, 1.33], [21, 4.6, 1.13]]],
      route: [[0, 0, 0], [0, 12, 1], [0, 21.7, 0.8], [9, 21.8, 0], [21, 21.8, 0], [21, 9, 1], [21, 0.5, 0.8]],
    },
    {
      name: 'Two Peaks', par: 5,
      hint: 'Go around the mountain, or hit it hard and fly over the top. The cup waits in a crater down below.',
      colors: { turf: ['#6b8f4a', '#769a55'], wood: 0x8a5f9e },
      tee: [0, 0, 1], cup: [12.5, 6.5, 6],
      areas: [
        platform(box(-1.5, -1.5, 1.5, 6)),
        platform([[-6, 6], [-1.5, 6], [1.5, 6], [6, 6], [6, 14.5], [6, 20], [6, 22], [1.5, 22], [-1.5, 22], [-6, 22]]),
        platform(box(-1.5, 22, 1.5, 28), { climb: [0, 2, -2] }),
        platform([[-1.5, 28], [1.5, 28], [10, 28], [13, 28], [14, 29], [14, 33], [-1.5, 33]], { lift: -2 }),
        platform(box(10, 14, 13, 28), { lift: -2 }),
        platform([[8, 1], [17, 1], [17, 14], [13, 14], [10, 14], [8, 14]], { lift: -2, tall: [[0, 1]] }),
        platform(box(6, 14.5, 8, 20)),
      ],
      hills: [{ x: 0, s: 13.5, r: 4, h: 2.6, on: 2 }, { x: 4, s: 30.5, r: 1.8, h: 0.6, on: 4 }, { x: 12.5, s: 6.5, r: 3.6, h: -1, on: 6 }],
      tunnels: [{ x: -5, s: 13, wide: 1.2, long: 3, yaw: 0, on: 2 }, { x: 11.5, s: 21, wide: 1.2, long: 4, yaw: 0, on: 5 }],
      movers: [{ kind: 'slide', x: 5, s: 11, hx: 0.5, hs: 0.15, reach: 0.4, reachS: 0, speed: 1.4, on: 2 }],
      rails: [[[7, 16.6, 0.32], [7.2, 18.2, 0.52], [8.4, 19.8, 0.6], [11, 19.8, 0.3], [13.4, 17.4, -0.4], [13.6, 14, -1.1], [13, 11.2, -1.66]]],
      route: [[0, 0, 0], [0, 7, 0], [4.9, 11, 0], [4.9, 16, 0], [0, 21, 0], [0, 28, -2], [0, 30.5, -2], [11.5, 30.5, -2], [11.5, 14, -2], [12.5, 6.5, -3]],
    },
    {
      name: 'Tall Order', par: 7,
      hint: 'Climb over your own road, then take the ramp at the top and leap to the cup far below.',
      colors: { turf: ['#4f6fa5', '#5a7ab0'], wood: 0xe3b04f },
      tee: [0, 0, 1], cup: [-22.5, 4.5, 7],
      areas: [
        platform([[-1.5, -1.5], [1.5, -1.5], [1.5, 9], [1.5, 12], [-1.5, 12], [-1.5, 11.4], [-1.5, 6.6]]),
        platform(box(1.5, 9, 8, 12), { climb: [3, 1, 1.2] }),
        platform([[8, 3], [11, 3], [11, 12], [8, 12], [8, 9], [8, 6]], { lift: 1.2 }),
        platform(box(2, 3, 8, 6), { lift: 1.2, climb: [1, 3, 1.2] }),
        platform(box(-9, 3, 2, 6), { lift: 2.4 }),
        platform(box(-12, 3, -9, 6), { lift: 2.4, open: [3], climb: [1, null, 0.8] }),
        platform(box(-28, 0, -14, 9), { open: [1], tall: [[0, 0.8], [2, 0.8], [3, 2]] }),
        platform(box(-3.5, 6.6, -1.5, 11.4)),
      ],
      objects: [{ kind: 'post', x: 9.5, s: 7.5, on: 3 }],
      movers: [
        { kind: 'spin', x: -0.5, s: 4.5, hx: 1.1, hs: 0.1, speed: 1.2, on: 5 },
        ...[0, 2.094, 4.189].map((phase) => ({ kind: 'orbit', x: -22.5, s: 4.5, orbit: 1.35, radius: 0.24, phase, speed: 0.8, on: 7 })),
      ],
      rails: [[[-2.5, 8.6, 0.32], [-2.6, 10.2, 0.5], [-3.8, 11.7, 0.72], [-6.4, 12, 0.85], [-10, 11, 0.85], [-13.4, 8.4, 0.65], [-16, 6.4, 0.48], [-17.8, 5.6, 0.33]]],
      route: [[0, 0, 0], [0, 10.5, 0], [8, 10.5, 1.2], [9.5, 10.5, 1.2], [9.5, 4.5, 1.2], [8, 4.5, 1.2], [2, 4.5, 2.4], [-12, 4.5, 3.2], [-22.5, 4.5, 0]],
    },
  ];

  for (const { route, ...spec } of list) {
    const { areas } = spec;
    areas.forEach((area, n) => { area.id = n + 1; });
    for (const a of areas) for (const b of areas) {
      if (a === b) continue;
      const ends = ({ outline }, i) => [outline[i], outline[(i + 1) % outline.length]];
      a.outline.forEach((_, i) => {
        const [p, q] = ends(a, i);
        if (!a.open.includes(i) && b.outline.some((_, k) => { const [u, v] = ends(b, k); return same(p, v) && same(q, u); })) a.open.push(i);
      });
    }
    const level = Golf.levels.clean({ ...Golf.levels.blank(), blocks: [], movers: [], tunnels: [], hills: [], ...spec });
    if (!level || Golf.levels.problem(level)) throw new Error(`${spec.name}: ${level ? Golf.levels.problem(level) : 'not a level'}`);
    Golf.HOLES.push({ ...Golf.levels.toHole(level), level, route, drops: true });
  }
})();
