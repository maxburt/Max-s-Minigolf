// Physics checks with the default tuning. Open tests.html to run them.
window.Golf = window.Golf || {};

Golf.runChecks = async function (THREE, RAPIER) {
  const R = Golf.BALL_RADIUS, EAST = Math.PI / 2, f = (n) => n.toFixed(3);
  const results = [];
  const check = (name, pass, detail) => {
    results.push({ name, pass, detail });
    const li = document.createElement('li');
    li.className = pass ? 'pass' : 'fail';
    li.textContent = `${pass ? 'PASS' : 'FAIL'}: ${name} (${detail})`;
    document.getElementById('out').append(li);
    console.log(li.textContent);
    return new Promise((done) => setTimeout(done));
  };
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;

  let course, sim;
  const max = Golf.DEFAULT_TUNING.maxSpeed;
  const load = (hole) => {
    sim?.free();
    course = Golf.buildCourse(THREE, hole);
    sim = Golf.createSim(RAPIER, course, { ...Golf.DEFAULT_TUNING });
  };

  // Jump when the ball is about to leave the course and there is turf to land on.
  function jumpAtGaps() {
    const v = sim.body.linvel(), p = sim.position, ahead = 0.04;
    if (sim.grounded && !course.inside(p.x + v.x * ahead, -(p.z + v.z * ahead))
      && !course.inside(p.x + v.x * 0.15, -(p.z + v.z * 0.15))
      && course.inside(p.x + v.x * 0.42, -(p.z + v.z * 0.42))) sim.jump();
  }
  // Lean against the way the ball is tipping.
  function balance() {
    const tip = sim.balance + sim.balanceSpeed * 0.4;
    sim.lean = sim.grinding && Math.abs(tip) > 0.05 ? -Math.sign(tip) : 0;
  }
  // Jump when a rail within reach will be underneath on the way down.
  function jumpAtRails() {
    if (!sim.grounded) return;
    const v = sim.body.linvel(), p = sim.position, x = p.x + v.x * 0.35, z = p.z + v.z * 0.35;
    if (Math.hypot(v.x, v.z) < 0.5) return; // too slow to get on, and it would hop there forever
    if (course.rails.some((rail) => rail.line.some((q) => Math.hypot(q.x - x, q.z - z) < 0.2 && Math.abs(q.y - p.y) < 0.35))) sim.jump();
  }
  // Play one putt from where the ball is, until it stops.
  function play(angle, speed, jumps, balanced = true, rails = jumps) {
    const r = { top: -9, low: 9, maxS: -9, time: 0, out: false };
    sim.events.length = 0;
    sim.putt(Math.sin(angle), -Math.cos(angle), speed / max);
    while (sim.state === 'moving' && r.time < 40) {
      // Having ridden a rail, let the ball roll out.
      if (rails && !sim.events.some((e) => e.distance > 5)) jumpAtRails();
      if (jumps) jumpAtGaps();
      if (balanced) balance(); else sim.lean = 0;
      sim.step();
      r.time += sim.DT;
      r.top = Math.max(r.top, sim.position.y);
      r.low = Math.min(r.low, sim.position.y);
      r.maxS = Math.max(r.maxS, -sim.position.z);
    }
    r.out = sim.events.some((e) => e.type === 'out');
    return { ...r, end: sim.state, x: sim.position.x, s: -sim.position.z };
  }
  function shot(x, s, angle, speed) {
    sim.reset();
    sim.placeAt(x, s);
    return play(angle, speed);
  }

  // Small test courses, so that changing the real holes never changes these checks.
  const BEND = {
    par: 3, tee: [0, 0], cup: [10.5, 11.5], height: (x, s) => s <= 3 || s >= 7 ? 0 : 0.225 * (1 - Math.cos(Math.PI * (s - 3) / 2)),
    areas: [{ outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 10], [7, 10], [7, 8.5], [13, 8.5], [13, 14.5], [7, 14.5], [7, 13], [1.5, 13], [-1.5, 10]] }],
    objects: [{ kind: 'post', x: 4.6, s: 11.4, radius: 0.35 }],
  };
  const GAP = {
    par: 3, tee: [0, 0], cup: [0, 17], height: () => 0, rails: [[[0, 2.6, 0.32], [0, 13.6, 0.32]]],
    areas: [{ outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 6], [-1.5, 6]], open: [2] }, { outline: [[-2, 12.5], [2, 12.5], [2, 19], [-2, 19]], open: [0] }],
  };

  // ---- Feel
  load(BEND);
  const roll = shot(8, 9.2, EAST, 3.5), expected = 3.5 ** 2 / (2 * sim.tuning.rollDrag);
  await check('Ball rolls flat, without hops', roll.top - R < 0.005 && R - roll.low < 0.005, `height ${f(roll.low)} to ${f(roll.top)}, radius ${R}`);
  await check('Ball rolls straight', Math.abs(roll.s - 9.2) < 0.01, `drift ${f(roll.s - 9.2)}`);
  await check('Putt length matches the turf drag', Math.abs(roll.x - 8 - expected) < 0.1, `${f(roll.x - 8)} against ${f(expected)}`);
  const weak = shot(0, 0, 0, 4), strong = shot(0, 0, 0, 7);
  await check('A weak putt rolls back off the hump', weak.maxS > 3 && weak.s < 3.2, `reached ${f(weak.maxS)}, stopped at ${f(weak.s)}`);
  await check('A firm putt clears the hump', strong.maxS > 7, `reached ${f(strong.maxS)}`);
  const ends = [2.2, 2.6, 3, 3.5, 4, 5, 6, 8, 10, 13].map((v) => [v, shot(8.9, 11.5, EAST, v).end]);
  await check('Gentle putts drop in the cup, hard ones skip over', ends.every(([v, e]) => v > 6 || e === 'sunk') && ends.at(-1)[1] !== 'sunk',
    ends.map(([v, e]) => `${v}:${e === 'sunk' ? 'in' : 'miss'}`).join(' '));
  let hops = 0;
  for (let i = 0; i < 72; i++) if (shot(8, 9.5, i * 5 * Math.PI / 180, 12).out) hops++;
  await check('Full-speed balls do not jump the walls', hops <= 2, `${hops} of 72 left the course`);

  // ---- Jumping
  sim.reset();
  sim.jump();
  let peak = 0, jumps = 0;
  for (let i = 0; i < 240; i++) {
    if (i === 20) sim.jump(); // in mid-air, so it must be ignored
    sim.step();
    peak = Math.max(peak, sim.position.y - R);
  }
  jumps = sim.events.filter((e) => e.type === 'jump').length;
  await check('A jump clears a wall, lands, and cannot be doubled in the air', peak > 0.37 && peak < 0.6 && jumps === 1 && sim.state === 'rest' && sim.strokes === 0,
    `peak ${f(peak)}, wall ${course.WALL_HEIGHT}, ${jumps} jump`);

  // How high a jump goes when the key is let go after this many seconds.
  const jumpFor = (hold) => {
    sim.reset();
    sim.jump();
    let top = 0;
    for (let i = 0; i < 240; i++) {
      if (i === Math.round(hold / sim.DT)) sim.endJump();
      sim.step();
      top = Math.max(top, sim.position.y - R);
    }
    return top;
  };
  const tops = [0, 0.05, 0.08, 0.12, 0.16, 0.2, 1].map(jumpFor);
  await check('A tap is a small jump, and holding jumps higher up to the full height', tops[0] > 0.1 && tops[0] < 0.25 && tops.every((t, i) => !i || t >= tops[i - 1] - 0.001) && Math.abs(tops.at(-1) - peak) < 0.001,
    tops.map(f).join(' '));

  // A long flat road, rolled once and then jumped along as fast as the game allows.
  const reach = (speed, hold) => {
    sim.reset();
    sim.putt(0, -1, speed / sim.tuning.maxSpeed);
    for (let i = 0; i < 3600 && sim.state === 'moving'; i++) {
      if (hold) { if (i % 6 === 0) sim.jump(); if (hold < 6 && i % 6 === hold) sim.endJump(); }
      sim.step();
    }
    // Hopping on the spot is fine, but by now it must not be going anywhere.
    const v = sim.body.linvel();
    return Math.hypot(v.x, v.z) > 0.05 || sim.events.some((e) => e.type === 'out') ? Infinity : -sim.position.z;
  };
  load({ par: 3, tee: [0, 0], cup: [1, 70], height: () => 0, areas: [{ outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 72], [-1.5, 72]] }] });
  const ways = [4, 8, 12].map((v) => [reach(v, 0), reach(v, 6), reach(v, 3)]);
  await check('Jumping over and over goes no further than rolling', ways.every(([rolled, ...jumped]) => jumped.every((d) => d < rolled * 1.05 + 0.2 && d > rolled * 0.7)),
    ways.map((w) => w.map(f).join('/')).join(' '));

  // Rolling off a platform 20 up, on to one 20 below the ground.
  load({
    par: 3, tee: [0, 0, 0], cup: [8, 30, 1], height: () => 0,
    areas: [{ outline: [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]], open: [2] }, { outline: [[-10, -3], [10, -3], [10, 37], [-10, 37]] }],
    floors: [{ height: () => 20, raised: true }, { height: () => -20, raised: true }],
  });
  sim.putt(0, -1, 0.5);
  for (let i = 0; i < 2400 && sim.state === 'moving'; i++) sim.step();
  await check('A ball that falls 40 m lands on the platform below', Math.abs(sim.position.y + 20 - Golf.BALL_RADIUS) < 0.01, f(sim.position.y));

  // ---- Rails
  const hole = (name) => Golf.HOLES.find((h) => h.name === name);
  const kinds = () => sim.events.map((e) => e.type);
  load(GAP);
  let r = play(0, 8, true);
  await check('A jump lands on the rail and grinds across the gap', kinds().includes('grind') && !r.out && r.maxS > 13.5,
    `reached ${f(r.maxS)}, ground ${f(sim.events.find((e) => e.type === 'grindEnd')?.distance ?? 0)}`);
  sim.reset();
  r = play(0, 8, false);
  await check('Without a jump the ball rolls under the rail and falls', !kinds().includes('grind') && r.out, kinds().join(' '));
  sim.reset();
  sim.events.length = 0;
  sim.putt(0, -1, 8 / max);
  let hopped = false;
  for (let i = 0; i < 1500 && sim.state === 'moving'; i++) {
    jumpAtRails();
    balance();
    if (sim.grinding && !hopped && sim.position.z < -8) { sim.jump(); hopped = true; }
    sim.step();
  }
  await check('Hopping on a rail lands back on it', hopped && kinds().filter((k) => k === 'grind').length === 2, kinds().join(' '));
  // Stand in front of a rail, facing along it.
  function approach(rail) {
    const a = rail.line[0], b = rail.line[5], size = Math.hypot(b.x - a.x, b.z - a.z), x = (b.x - a.x) / size, s = (a.z - b.z) / size;
    return { x: a.x - x * 1.5, s: -a.z - s * 1.5, angle: Math.atan2(x, s) };
  }
  load(hole('High Line'));
  let from = approach(course.rails[0]);
  sim.placeAt(from.x, from.s);
  r = play(from.angle, 4.5, true);
  await check('A slow ball slides back down a climbing rail', kinds().includes('grind') && !r.out && r.x < 12, `stopped at ${f(r.x)}`);

  load(hole('Corkscrew'));
  from = approach(course.rails[0]);
  sim.placeAt(from.x, from.s);
  r = play(from.angle, 6, true);
  const steady = kinds().includes('grind') && !sim.events.some((e) => e.fell) && !r.out;
  sim.reset();
  sim.placeAt(from.x, from.s);
  r = play(from.angle, 6, true, false);
  await check('Balancing rides the whole corkscrew, and doing nothing falls off', steady && sim.events.some((e) => e.fell) && r.out,
    `without balancing: ${f(sim.events.find((e) => e.fell)?.distance ?? 0)} along`);

  // ---- Platforms at different heights, as the level editor makes them: a ramp up to a
  // deck that crosses over a road, and one side of the deck is open.
  const box = (id, x0, s0, x1, s1, open, lift = 0, ramp = null) => ({ id, outline: [[x0, s0], [x1, s0], [x1, s1], [x0, s1]], open, lift, flat: true, ramp });
  const stacked = (deck) => Golf.levels.toHole(Golf.levels.settle({
    ...Golf.levels.blank(), tee: [0, 0, 1], cup: [7, 15, 4], areas: [
      box(1, -1.5, -1.5, 1.5, 6, [2]), box(2, -1.5, 6, 1.5, 12, [0, 2], 0, { from: 0, to: 2, rise: deck }),
      box(3, -1.5, 12, 1.5, 18, [0, 1], deck), box(4, -8, 13.5, 8, 16.5, []),
    ],
  }));
  load(stacked(1.5));
  r = play(0, 10.2, false);
  const climbed = r;
  sim.reset();
  r = play(0, 4, false);
  await check('A firm putt climbs the ramp onto the deck, and a weak one rolls back', climbed.end === 'rest' && !climbed.out && climbed.s > 12 && Math.abs(climbed.top - 1.5 - R) < 0.05 && r.s < 7,
    `top ${f(climbed.top)}, stopped at ${f(climbed.s)}, weak one at ${f(r.s)}`);
  sim.reset();
  sim.placeAt(-6, 15, 0);
  r = play(EAST, 6.3, false);
  await check('A ball rolls under the deck', !r.out && r.x > 3 && r.top - R < 0.01, `reached x ${f(r.x)}, height ${f(r.low)} to ${f(r.top)}`);
  sim.reset();
  sim.placeAt(0, 15, 1.5);
  r = play(EAST, 4, false);
  await check('A ball drops off the open side of the deck onto the road', !r.out && r.x > 1.5 && Math.abs(sim.position.y - R) < 0.01, `landed at ${f(r.x)}, ${f(r.s)}, height ${f(sim.position.y)}`);
  load(stacked(0.8));
  let highest = 0;
  for (let i = 0; i < 20; i++) {
    sim.reset();
    sim.placeAt(-3 + i * 0.1, 15, 0);
    sim.putt(1, 0, 0.35);
    for (let k = 0; k < 400; k++) {
      if (k % 30 === 10) sim.jump();
      sim.step();
      if (Math.abs(sim.position.x) < 1.4) highest = Math.max(highest, sim.position.y);
    }
  }
  await check('Jumping under a low deck does not go through it', highest + R <= 0.8 - course.SLAB + 0.03, `top of the ball at ${f(highest + R)}, underside at ${f(0.8 - course.SLAB)}`);
  // A ramp 1 m high, with an open end and a road below it.
  load(Golf.levels.toHole(Golf.levels.settle({ ...Golf.levels.blank(), tee: [0, 0, 1], cup: [3, 38, 3], areas: [
    box(1, -2, -2, 2, 5, [2]), box(2, -2, 5, 2, 8, [0, 2], 0, { from: 0, to: null, rise: 1 }), box(3, -4, 8, 4, 40, []),
  ] })));
  r = play(0, max, false);
  const flew = r.top - R - 1;
  sim.reset();
  r = play(0, max * 0.6, false);
  const launches = sim.events.filter((e) => e.type === 'launch').length;
  await check('A fast ball launches off a ramp, and a soft putt stays on it', flew > 0.8 && !launches && r.s < 5, `${f(flew)} above the top, the soft one stopped at ${f(r.s)}`);

  // Two players on the same green, each with their own simulation, as they play online.
  load(Golf.levels.toHole(Golf.levels.settle({ ...Golf.levels.blank(), tee: [0, 0, 1], cup: [4, 18, 1], areas: [box(1, -6, -3, 6, 20, [])] })));
  const two = [0, 1].map(() => Golf.createSim(RAPIER, course, { ...Golf.DEFAULT_TUNING }));
  // Puts the second ball at [x, s], putts the first one at it, and returns how both went.
  const meet = (x, s, speed, second = null, apart = true) => {
    two.forEach((one) => { one.reset(); one.strokes = 1; });
    if (apart) two[1].placeAt(x, s);
    two[0].putt(0, -1, speed / max);
    if (second) two[1].putt(...second);
    const hits = [], from = two.map((one) => ({ ...one.position }));
    for (let i = 0; i < 1500; i++) {
      two.forEach((one, me) => {
        const other = two[1 - me];
        one.others = [{ id: 1 - me, p: { ...other.position }, v: { ...other.body.linvel() } }];
        one.step();
        for (const e of one.events.splice(0)) if (e.type === 'bump') { hits.push(Math.hypot(e.push.x, e.push.z)); other.knock(me, e.push); }
      });
    }
    return { hits, went: two.map((one, i) => [one.position.x - from[i].x, from[i].z - one.position.z]), strokes: two.map((one) => one.strokes), ends: two.map((one) => one.state) };
  };
  const full = meet(0, 4, 6), side = meet(0.12, 4, 6), miss = meet(0.3, 4, 6), same = meet(0, 0, 6, null, false), both = meet(0, 8, 5, [0, 1, 4 / max]), fast = meet(0, 9, max);
  two.forEach((one) => one.free());
  await check('A ball that is hit straight on rolls away, and the other nearly stops', full.hits.length === 1 && full.went[1][1] > 2 && full.went[0][1] < 4.2 && full.strokes.join() === '2,1' && full.ends.join() === 'rest,rest', `they rolled ${f(full.went[0][1])} and ${f(full.went[1][1])}`);
  await check('A ball that is hit on its side goes off at an angle', side.hits.length === 1 && side.went[1][0] > 0.5 && side.went[0][0] < -0.2, `${f(side.went[1][0])} and ${f(side.went[0][0])} to the side`);
  await check('Balls hit each other only when they touch', !miss.hits.length && !miss.went[1][1] && both.hits.length === 1 && fast.hits.length > 0, `${miss.hits.length}, ${both.hits.length} and ${fast.hits.length} hits`);
  await check('Balls that start on the same spot roll free', !same.hits.length && same.went[0][1] > 5 && !same.went[1][1], `rolled ${f(same.went[0][1])}`);

  // Two balls on one long rail. Returns whether each is knocked off, and who did it.
  load(Golf.levels.toHole(Golf.levels.settle({ ...Golf.levels.blank(), tee: [0, -2, 1], cup: [4, 28, 1], areas: [box(1, -6, -3, 6, 30, [])], rails: [[[0, 2, 0.32], [0, 9, 0.34], [0, 16, 0.34], [0, 24, 0.32]]] })));
  const riders = [0, 1].map(() => Golf.createSim(RAPIER, course, { ...Golf.DEFAULT_TUNING }));
  // Each rider is [s, way, speed]: where it gets on, which way it goes and how fast.
  const railHit = (...starts) => {
    riders.forEach((one, i) => {
      const [s, way, speed] = starts[i];
      one.reset();
      one.placeAt(0, s);
      one.putt(0, -way, speed / max);
      one.jump();
    });
    const off = [false, false], by = [], rode = [false, false];
    for (let i = 0; i < 900; i++) {
      riders.forEach((one, me) => {
        const other = riders[1 - me], tip = one.balance + one.balanceSpeed * 0.4;
        one.lean = one.grinding && Math.abs(tip) > 0.05 ? -Math.sign(tip) : 0;
        one.others = [{ id: 1 - me, p: { ...other.position }, v: { ...other.body.linvel() } }];
        one.step();
        rode[me] ||= one.grinding;
        for (const e of one.events.splice(0)) {
          if (e.type === 'bump') { by.push(me); other.knock(me, e.push); }
        }
        for (const e of other.events) if (e.type === 'bumped' && e.rail) off[1 - me] = true;
      });
    }
    return { off, by, rode, x: riders.map((one) => one.position.x), ends: riders.map((one) => one.state) };
  };
  const behind = railHit([1, 1, 11], [5, 1, 5]), headOn = railHit([1, 1, 9], [22, -1, 7]);
  riders.forEach((one) => one.free());
  const fine = (r) => r.rode.every(Boolean) && r.by[0] === 0 && r.off[1] && r.ends.join() === 'rest,rest';
  await check('A ball on a rail knocks another one off it, from behind and head-on', fine(behind) && fine(headOn), `hits by ${behind.by} and ${headOn.by}, ended ${f(behind.x[1])} and ${f(headOn.x[1])} to the side`);

  // A short, steep bridge: the hidden edges at its ends must never touch the ball, so the
  // same putts have to roll the same without them.
  const steep = Golf.buildCourse(THREE, Golf.levels.toHole(Golf.levels.settle({ ...Golf.levels.blank(), tee: [0, 0, 1], cup: [1, 10, 2], areas: [
    box(1, -1.5, -1.5, 1.5, 5, [2]), box(2, -1.5, 6.5, 1.5, 12, [0], 2), box(3, -1.5, 5, 1.5, 6.5, [0, 2], 0, { from: 0, to: 2, rise: 2 }),
  ] })));
  const pair = [steep, { ...steep, edges: steep.edges.filter((e) => !e.open) }].map((c) => Golf.createSim(RAPIER, c, { ...Golf.DEFAULT_TUNING }));
  let touched = 0;
  for (let i = 0; i < 40; i++) {
    const ends = pair.map((one) => {
      one.reset();
      one.placeAt(-1 + i % 5 * 0.5, i % 2 ? 8.5 : 3, i % 2 ? 2 : 0);
      one.putt(0.1, i % 2 ? 1 : -1, 0.2 + i * 0.02);
      for (let k = 0; k < 500; k++) one.step();
      return one.position;
    });
    if (Math.hypot(ends[0].x - ends[1].x, ends[0].y - ends[1].y, ends[0].z - ends[1].z) > 0.02) touched++;
  }
  pair.forEach((one) => one.free());
  await check("The ball never touches the hidden ends of a steep bridge", !touched, `${touched} of 40 putts`);

  // ---- Hills, tunnels and tall walls from the level editor
  const built = (parts) => Golf.levels.toHole(Golf.levels.settle({ ...Golf.levels.blank(), cup: [2, 16, 1], areas: [box(1, -3, -1.5, 3, 18, [])], ...parts }));
  load(built({ hills: [{ x: 0, s: 5, r: 2, h: 0.6, on: 1 }] }));
  r = play(0, 9.7, false);
  const over = r;
  sim.reset();
  r = play(0, 5, false);
  await check('A firm putt goes over a hill, and a weak one rolls back', !over.out && over.s > 7 && over.top > 0.6 && r.s < 3, `reached ${f(over.s)} and ${f(r.s)}`);
  load(built({ tunnels: [{ x: 0, s: 5, wide: 1, long: 3, yaw: 0, on: 1 }] }));
  sim.putt(0, -1, 0.6);
  let roof = 0;
  for (let i = 0; i < 180; i++) { if (i % 20 === 0) sim.jump(); sim.step(); if (-sim.position.z > 4 && -sim.position.z < 6) roof = Math.max(roof, sim.position.y + R); }
  const through = -sim.position.z;
  sim.reset();
  sim.placeAt(0.6, 0);
  r = play(0, 4, false);
  await check('A ball goes through a tunnel, but not through its walls or roof', through > 7 && roof < Golf.TUNNEL.room + 0.02 && r.s < 3.5, `reached ${f(through)}, top ${f(roof)}, wall stopped it at ${f(r.s)}`);
  const leaves = (tall) => {
    load(built({ cup: [1, 1, 1], areas: [{ ...box(1, -1.5, -1.5, 1.5, 3.5, []), tall }] }));
    sim.putt(0, -1, 0.7);
    for (let i = 0; i < 200 && !sim.events.some((e) => e.type === 'out'); i++) { if (-sim.position.z > 2.1) sim.jump(); sim.step(); }
    return sim.events.some((e) => e.type === 'out');
  };
  await check('A jump clears a usual wall, but not a tall one', leaves([]) && !leaves([[2, 1.5]]), 'tall one 1.5 m');

  load(stacked(1.5));
  let strays = 0, left2 = 0;
  for (let i = 0; i < 200; i++) {
    sim.reset();
    const [x, s, y] = [[0, 0, 0], [0, 15, 1.5], [-5, 15, 0], [5, 15, 0]][i % 4];
    sim.placeAt(x, s, y);
    r = play(random() * Math.PI * 2, 2 + random() * 11, false);
    if (r.out) left2++;
    const on = course.floorAt(r.x, r.s, sim.position.y);
    if (r.end === 'moving' || (r.end === 'rest' && (!on || Math.abs(sim.position.y - R - on.height(r.x, r.s)) > 0.03))) strays++;
  }
  await check('Random putts over and under the deck always come to rest on a platform', strays === 0, `${strays} of 200 stuck, ${left2} went out`);

  // ---- Every hole. tests.html?holes=1,2 checks only those.
  // How far each spot is from the cup along the road.
  function distances() {
    // Holes made of platforms have a route instead, as [x, s, height].
    if (course.route) {
      const legs = course.route.slice(1).map((q, i) => ({ p: course.route[i], q, size: Math.hypot(...q.map((v, k) => v - course.route[i][k])) }));
      return (x, s, y = course.floorAt(x, s, Infinity)?.height(x, s) ?? 0) => {
        let best = 99, left = 0, later = 0;
        for (const { p, q, size } of legs.slice().reverse()) {
          const spot = [x, s, y], t = Math.min(1, Math.max(0, p.reduce((sum, v, k) => sum + (spot[k] - v) * (q[k] - v), 0) / size ** 2));
          const off = Math.hypot(...p.map((v, k) => (v + (q[k] - v) * t - spot[k]) * (k === 2 ? 3 : 1)));
          if (off < best - 0.01) { best = off; left = later + size * (1 - t) + off * 0.5; }
          later += size;
        }
        return left;
      };
    }
    const { cup, along, bowl } = course, end = along(cup.x, cup.s);
    return (x, s) => Math.abs(end - along(x, s)) + (bowl ? Math.min(bowl.r, Math.hypot(x - cup.x, s - cup.s)) : 0);
  }
  // A patient player: tries many putts from each spot and keeps the best two.
  async function bestRound(limit) {
    const left = distances(), gaps = course.drops && !course.route, ground = () => course.route ? sim.position.y - R : undefined;
    let spots = [{ x: course.tee.x, s: course.tee.s, t: 0 }];
    for (let stroke = 1; stroke <= limit; stroke++) {
      const next = [];
      for (const spot of spots) {
        for (let i = 0; i < 44; i++) {
          sim.reset();
          sim.setTime(spot.t + random() * 4);
          sim.placeAt(spot.x, spot.s, spot.y);
          const dx = course.cup.x - spot.x, ds = course.cup.s - spot.s, gap = Math.hypot(dx, ds);
          const aimed = i < 10, angle = aimed ? Math.atan2(dx, ds) + (random() - 0.5) * 0.15 : random() * Math.PI * 2;
          const speed = aimed ? Math.min(max, Math.sqrt(3.4 * gap) + 0.4 + random() * 2.5) : 3 + random() * 10;
          const r = play(angle, speed, gaps, true, false);
          if (r.end === 'sunk') return stroke;
          if (r.end === 'rest' && !r.out) next.push({ x: r.x, s: r.s, y: ground(), t: sim.time, left: left(r.x, r.s, ground()) });
        }
        await new Promise((done) => setTimeout(done));
      }
      next.sort((a, b) => a.left - b.left);
      if (next.length) spots = next.slice(0, 2);
    }
    return 99;
  }
  const only = new URLSearchParams(location.search).get('holes')?.split(',').map(Number);
  for (const [i, hole] of Golf.HOLES.entries()) {
    if (only && !only.includes(i + 1)) continue;
    seed = 7 + i; // the same putts whichever holes are checked
    load(hole);
    let out = 0, longest = 0, slowest = "", lost = 0;
    const SHOTS = 100, gaps = hole.drops;
    sim.reset();
    for (let i = 0; i < SHOTS; i++) {
      if (i % 5 === 0 || sim.state !== 'rest') sim.reset();
      const r = play(random() * Math.PI * 2, 1 + random() * (max - 1), gaps);
      if (r.out) out++;
      if (r.time > longest) { longest = r.time; slowest = `${kinds().join(" ")} at ${f(r.x)}, ${f(r.s)}`; }
      if (sim.state === 'moving' || (sim.state === 'rest' && !course.inside(r.x, r.s))) lost++;
    }
    await check(`${hole.name}: random putts stay playable`, lost === 0 && longest < 29 && (gaps || out / SHOTS < 0.05),
      `${out} of ${SHOTS} went out, longest ${f(longest)} s: ${slowest}`);
    const rails = course.rails;
    course.rails = [];
    const normal = await bestRound(hole.par);
    course.rails = rails;
    await check(`${hole.name}: can be finished within par ${hole.par} without rails`, normal <= hole.par, `${normal} strokes`);
    // From the same spot, the better tries at a rail must end nearer the cup than the best ordinary putts.
    const left = distances(), total = left(course.tee.x, course.tee.s);
    for (const [n, rail] of rails.entries()) {
      const spot = approach(rail), start = left(spot.x, spot.s);
      const reach = (tries, share, aim, useRails) => {
        const ends = [];
        for (let i = 0; i < tries; i++) {
          sim.reset();
          sim.setTime(random() * 6);
          sim.placeAt(spot.x, spot.s);
          const r = play(aim(), 5 + random() * 8, gaps, true, useRails);
          ends.push(r.end === 'sunk' ? 0 : r.out ? start : left(r.x, r.s, course.route ? sim.position.y - R : undefined));
        }
        return ends.sort((a, b) => a - b)[Math.floor(tries * share)];
      };
      course.rails = [];
      const plain = reach(120, 0.05, () => random() * Math.PI * 2, false);
      course.rails = rails;
      const grinding = reach(50, 0.25, () => spot.angle + (random() - 0.5) * 0.12, true);
      await check(`${hole.name}: rail ${n + 1} is a shortcut`, grinding < plain - 6, `${f(grinding)} m left from ${f(start)}, against ${f(plain)} the normal way`);
      const away = Math.hypot(rail.line[0].x - course.tee.x, -rail.line[0].z - course.tee.s);
      await check(`${hole.name}: rail ${n + 1} starts away from the tee`, away > 7 && course.inside(spot.x, spot.s), `${f(away)} m away`);
    }
    await check(`${hole.name}: is long`, total > (hole.route ? 50 : 60), `${f(total)} m from tee to cup`);
  }

  Golf.results = results;
  document.getElementById('done').textContent = results.every((r) => r.pass) ? 'All checks passed.' : 'Some checks failed.';
};
