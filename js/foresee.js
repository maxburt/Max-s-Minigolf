// What a friend's ball does after you hit it, before the news arrives.
//
// The hit has to travel to the friend's computer, and their ball's new path has to travel
// back. Until then this plays the hit out here, with the same physics, so the ball rolls
// away at once. Then the picture slides over to what really happened, bit by bit.
window.Golf = window.Golf || {};

Golf.createForesight = function (makeSim) {
  const LONGEST = 5;
  const ease = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const plays = new Map();
  let sim = null;

  const mix = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k });

  // Where the ball is on the foreseen path, t seconds after the hit.
  function along(path, t) {
    const at = Math.min(path.length - 1, Math.max(0, t / sim.DT)), i = Math.floor(at), a = path[i], b = path[Math.min(path.length - 1, i + 1)];
    return { p: mix(a.p, b.p, at - i), q: a.q };
  }

  return {
    // A new hole. The simulation is made now, so that the first hit doesn't wait for it.
    load() {
      plays.clear();
      sim?.free();
      sim = makeSim();
    },
    clear() { plays.clear(); sim?.free(); sim = null; },

    // This player's ball just hit a friend's: from where, how fast it goes now, and how many
    // seconds later the real ball will be seen doing that.
    hit(id, time, from, velocity, late) {
      if (!sim) return;
      sim.setTime(time);
      sim.toss(from, velocity);
      const path = [{ p: { ...from }, q: { ...sim.body.rotation() } }];
      while (path.length * sim.DT < LONGEST && sim.state === 'moving' && !sim.events.some((e) => e.type === 'out')) {
        sim.step();
        path.push({ p: { ...sim.position }, q: { ...sim.body.rotation() } });
      }
      // Off the course: it stays where it fell until the real one is back.
      if (sim.events.some((e) => e.type === 'out')) path.pop();
      plays.set(id, { path, since: performance.now(), late });
    },

    // Where to draw a friend's ball. real is what online.js says, and comes back as it is
    // when there is nothing to foresee.
    at(id, real) {
      const play = plays.get(id);
      if (!play || !real) return real;
      const t = (performance.now() - play.since) / 1000, { path } = play, now = mix(real.a, real.b, real.k);
      const k = ease((t - play.late) / Math.min(3, 0.3 + 3.5 * play.late));
      if (k >= 1) { plays.delete(id); return real; }
      // Fall back along the path to where the real ball is, and make up for what was foreseen wrong.
      const shown = along(path, t - play.late * k), then = along(path, t - play.late).p, { q } = shown;
      const p = { x: shown.p.x + (now.x - then.x) * k, y: shown.p.y + (now.y - then.y) * k, z: shown.p.z + (now.z - then.z) * k };
      const before = play.last, dt = t - (before?.t ?? t);
      const speed = dt > 0.002 ? { x: (p.x - before.p.x) / dt, y: (p.y - before.p.y) / dt, z: (p.z - before.p.z) / dt } : before?.speed ?? { x: 0, y: 0, z: 0 };
      if (!before || dt > 0.002) play.last = { t, p, speed };
      return { a: p, b: p, qa: q, qb: real.qb, k: 1, turn: k, speed, sunk: real.sunk };
    },
  };
};
