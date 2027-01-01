// The level editor: a plan you drag things around on, beside a live 3D preview.
// Platforms can be raised, sloped, stacked and joined with bridges. The hills of a
// copied hole stay where they are. They can't be changed here yet.
window.Golf = window.Golf || {};

Golf.createEditor = function (THREE, { store, view, toast, play, close }) {
  const $ = (id) => document.getElementById(id), L = Golf.levels, plan = $('plan'), room = $('planBox');
  const snap = (v) => Math.round(v * 10) / 10, fine = (v) => Math.round(v * 1000) / 1000;

  let level = null;         // the level being edited
  let id = null;            // its place in the saved levels, or null for a new one
  let before = '';          // the level as it was opened or last saved
  let height;               // its ground
  let selected = null;      // { kind, a, i }: what is selected, as indexes into the level
  let adding = null;        // the kind of piece the next click on the plan puts down
  const HIGHEST = 20;       // how far platforms can go up, and down
  let linking = null;       // { a, i }: the wall to connect, while choosing the other one
  let drag = null, trouble = null, lastPress = null;
  const look = { x: 0, s: 0, scale: 0.05 };   // middle of the plan, and metres per pixel
  const focus = { x: 0, y: 0, z: 0 };          // what the 3D preview looks at
  let planStale = true, courseStale = true, cost = 0, built = null, builtAt = 0, clock = 0, shading = '';
  let ownOrbit = { yaw: 0, pitch: 0.95, distance: 30 }, gameOrbit;

  // ---- Undo and redo: the level as text, after every change since it was opened.
  let past = [], future = [], present = '';
  // A held-down arrow key keeps adding to one step.
  function remember(sameStep) {
    const now = JSON.stringify(level);
    if (now !== present) {
      if (!sameStep || !past.length) past.push(present);
      future = [];
      present = now;
    }
    $('undo').disabled = !past.length;
    $('redo').disabled = !future.length;
  }
  function travel(from, to) {
    if (drag || !from.length) return;
    // Keep the selection only if nothing was added or removed, as it is kept by number.
    const count = () => [level.objects, level.blocks, level.movers, level.hills, level.tunnels, ...level.areas.map((a) => a.outline), '', ...level.rails].map((list) => list.length).join();
    const before = count();
    to.push(present);
    present = from.pop();
    level = JSON.parse(present);
    if (count() !== before) selected = null;
    update();
  }
  const undo = () => travel(past, future), redo = () => travel(future, past);

  // ---- Saved levels, in this browser only
  function saved() {
    const list = store.get('levels');
    return (Array.isArray(list) ? list : []).map((e) => ({ id: String(e?.id), level: L.clean(e?.level) })).filter((e) => e.level);
  }
  const changed = () => JSON.stringify(level) !== before;
  function keepDraft() { store.set('draft', { id, level, before }); }
  function use(next, nextId = null, was) {
    level = next;
    id = nextId;
    present = JSON.stringify(level);
    before = was ?? present;
    past = [];
    future = [];
    height = L.heightOf(level);
    selected = adding = linking = drag = null;
    const b = L.bounds(level);
    Object.assign(focus, { x: (b.minX + b.maxX) / 2, y: 0, z: -(b.minS + b.maxS) / 2 });
    update();
    fit();
  }
  function save() {
    // Read the list again, in case the game is open in another tab too.
    const list = saved(), nextId = id ?? Date.now().toString(36), at = list.findIndex((e) => e.id === nextId);
    const tidy = L.clean(level);
    if (!tidy) return toast('This level could not be saved.');
    if (at >= 0) list[at].level = tidy; else list.push({ id: nextId, level: tidy });
    if (!store.set('levels', list)) return toast('This browser would not save it. Use “Save to a file” instead.');
    level = tidy;
    id = nextId;
    before = JSON.stringify(level);
    update();
    toast('Level saved');
  }
  const mayLeave = () => !changed() || confirm(`Lose the unsaved changes to “${level.name}”?`);
  function removeLevel() {
    if (!confirm(`Delete “${level.name}” for good?`)) return;
    store.set('levels', saved().filter((e) => e.id !== id));
    use(L.blank());
  }
  function toFile() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(level, null, 1)], { type: 'application/json' }));
    link.download = `${level.name.replace(/[^\w -]/g, '').trim() || 'level'}.minigolf.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  $('levelFile').addEventListener('change', async () => {
    const file = $('levelFile').files[0];
    $('levelFile').value = '';
    if (!file) return;
    let next = null;
    try { if (file.size < 2e6) next = L.clean(JSON.parse(await file.text())); } catch { /* not JSON */ }
    if (!next) return toast('That file is not a level from this game.');
    if (mayLeave()) use(next);
  });

  // ---- Changing walls. Platforms that share a wall keep sharing it.
  const openings = L.wallsOf, setOpenings = L.setWalls;
  const both = (a, i) => [[a, i], L.partner(level, a, i)].filter(Boolean);
  function setWall(a, i, wall) {
    for (const [b, j] of both(a, i)) {
      const flags = openings(level.areas[b]);
      flags[j] = !wall;
      setOpenings(level.areas[b], flags);
    }
  }
  // Sets how high a wall is, on both sides if two platforms share it.
  function setTall(a, i, h) {
    for (const [b, j] of both(a, i)) {
      const flags = openings(level.areas[b]);
      flags[j] = Math.abs(h - L.USUAL) < 0.01 ? false : h;
      setOpenings(level.areas[b], flags);
    }
  }
  // Every corner that is joined to this one by shared walls, as [platform, corner].
  function joinedAt(from, a, spot) {
    const seen = new Set([a]), found = [];
    for (const b of seen) {
      const { outline } = from.areas[b];
      outline.forEach((p, k) => {
        if (!L.same(p, spot)) return;
        found.push([b, k]);
        for (const e of [k, (k || outline.length) - 1]) { const other = L.partner(from, b, e); if (other) seen.add(other[0]); }
      });
    }
    return found;
  }
  // Ramps know their walls by number, so the numbers follow when corners come and go.
  function renumber(area, change) {
    if (!area.ramp) return;
    area.ramp.from = change(area.ramp.from);
    if (area.ramp.to !== null) area.ramp.to = change(area.ramp.to);
    if (area.ramp.from === area.ramp.to) area.ramp.to = null;
  }
  function addCorner(a, i, at) {
    const { outline } = level.areas[a], p = outline[i], q = outline[(i + 1) % outline.length], dx = q[0] - p[0], ds = q[1] - p[1];
    // Halfway, or at the point that was clicked, but not right beside another corner.
    const k = at ? Math.min(0.9, Math.max(0.1, ((at.x - p[0]) * dx + (at.s - p[1]) * ds) / (dx * dx + ds * ds))) : 0.5;
    const middle = [fine(p[0] + dx * k), fine(p[1] + ds * k)];
    for (const [b, j] of both(a, i)) {
      const area = level.areas[b], flags = openings(area);
      area.outline.splice(j + 1, 0, [...middle]);
      flags.splice(j + 1, 0, flags[j]);
      setOpenings(area, flags);
      renumber(area, (n) => n > j ? n + 1 : n);
    }
    select({ kind: 'corner', a, i: i + 1 });
  }
  function removeCorner(a, i) {
    for (const [b, j] of joinedAt(level, a, level.areas[a].outline[i])) {
      const area = level.areas[b];
      if (area.outline.length < 4) continue;
      const flags = openings(area), last = (j || area.outline.length) - 1;
      flags[last] = L.oneWall(flags[last], flags[j]);
      flags.splice(j, 1);
      area.outline.splice(j, 1);
      setOpenings(area, flags);
      renumber(area, (n) => { n = n === j ? last : n; return n > j ? n - 1 : n; });
    }
  }
  function extend(a, i) {
    const { outline } = level.areas[a], p = outline[i], q = outline[(i + 1) % outline.length], size = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const out = ([x, s]) => [snap(x + (q[1] - p[1]) / size * 3), snap(s - (q[0] - p[0]) / size * 3)];
    const [x, s] = middle([p, q]), lift = fine(heightsNow()[a](x, s));
    setWall(a, i, false);
    level.areas.push({ id: L.nextId(level), outline: [[...q], [...p], out(p), out(q)], open: [0], tall: [], lift, flat: true, ramp: null });
    select({ kind: 'edge', a: level.areas.length - 1, i: 2 });
    // Show the new part if it is off the plan.
    const off = (v, mid, size) => Math.abs(v - mid) > size * look.scale / 2 - 0.5;
    if ([out(p), out(q)].some(([x, s]) => off(x, look.x, room.clientWidth) || off(s, look.s, room.clientHeight))) fit();
  }
  // A floor across the ends of two walls that face the same way, like the tips of a U.
  // Returns null if the walls are not side by side.
  function across([p, q], [u, v]) {
    const d = [q[0] - p[0], q[1] - p[1]], e = [v[0] - u[0], v[1] - u[1]], size = Math.hypot(...d), other = Math.hypot(...e);
    if ((d[0] * e[0] + d[1] * e[1]) / size / other < 0.7) return null;
    const way = [d[0] / size + e[0] / other, d[1] / size + e[1] / other], long = Math.hypot(...way), n = [way[1] / long, -way[0] / long];
    const along = ([x, s]) => x * -n[1] + s * n[0], ahead = ([x, s]) => x * n[0] + s * n[1];
    if (along(p) > along(u)) [p, q, u, v] = [u, v, p, q];
    if (along(q) > along(u) - 0.1) return null;
    const far = Math.max(...[p, q, u, v].map(ahead)) + 3, out = (c) => [snap(c[0] + n[0] * (far - ahead(c))), snap(c[1] + n[1] * (far - ahead(c)))];
    return [[...v], [...u], [...q], [...p], out(p), out(v)];
  }
  // A bridge between two walls, which can be on the same platform. It slopes if they are at different heights.
  function connect(a, i, b, j) {
    const ends = (n, k) => { const { outline } = level.areas[n]; return [outline[k], outline[(k + 1) % outline.length]]; };
    if (a === b && i === j) return toast('Choose a different wall to connect it to.');
    if (L.partner(level, a, i) || L.partner(level, b, j)) return toast('One of those walls is already joined to a platform.');
    const [p, q] = ends(a, i), [u, v] = ends(b, j), from = middle([p, q]), to = middle([u, v]);
    const faces = ([c, d], [x, s], [tx, ts]) => (d[1] - c[1]) * (tx - x) - (d[0] - c[0]) * (ts - s) > 0;
    const all = heightsNow(), low = fine(all[a](...from)), next = L.copy(level);
    next.areas.push({
      id: L.nextId(level), outline: [[...q], [...p], [...v], [...u]], open: [0, 2], tall: [],
      lift: low, flat: true, ramp: { from: 0, to: 2, rise: fine(all[b](...to) - low) },
    });
    next.areas[a].open.push(i);
    next.areas[b].open.push(j);
    const added = next.areas.at(-1), lies = () => !L.badShape({ ...next, areas: [added] });
    if (!faces([p, q], from, to) || !faces([u, v], to, from) || !lies()) {
      const outline = across([p, q], [u, v]);
      if (!outline) return toast('Those two walls need to face each other, or be side by side, with some space in between.');
      if (![p, q].every((c) => Math.abs(all[a](...c) - low) < 0.05) || ![u, v].every((c) => Math.abs(all[b](...c) - low) < 0.05)) return toast('Walls side by side can only be connected at the same height.');
      Object.assign(added, { outline, ramp: null });
      if (!lies()) return toast('There is no room to connect those two walls.');
    }
    if (next.areas.some((area) => area !== added && [a, b].includes(next.areas.indexOf(area)) && L.meet(added, area).overlap)) return toast('Something is in the way between those two walls.');
    // Where a side of the new floor lies against the platform, as at the bottom of a U, there is no wall in between.
    const now = heightsNow(L.settle(next)), last = next.areas.length - 1;
    added.outline.forEach((c, k) => {
      const other = L.partner(next, last, k);
      if (!other || added.open.includes(k) || ![c, added.outline[(k + 1) % added.outline.length]].every((r) => Math.abs(now[last](...r) - now[other[0]](...r)) < 0.05)) return;
      added.open.push(k);
      if (!next.areas[other[0]].open.includes(other[1])) next.areas[other[0]].open.push(other[1]);
    });
    level = next;
    select({ kind: 'area', a: level.areas.length - 1 });
    update();
  }
  // ---- Merging. Platforms at the same height become one when they are dragged together.
  // A ramp can't be part of a flat platform, but it can lead onto it: where their walls touch
  // at the same height, both get corners at the ends of the shared part, and it is opened.
  function joinWalls(a, b) {
    const all = heightsNow(), wall = (n, i) => { const { outline } = level.areas[n]; return [outline[i], outline[(i + 1) % outline.length]]; };
    const on = ([p, q], r) => {
      const dx = q[0] - p[0], ds = q[1] - p[1], size = Math.hypot(dx, ds), t = ((r[0] - p[0]) * dx + (r[1] - p[1]) * ds) / size;
      return Math.abs((r[0] - p[0]) * ds - (r[1] - p[1]) * dx) / size < 0.005 && t > 0.01 && t < size - 0.01;
    };
    const split = (n, other) => {
      const area = level.areas[n];
      for (let i = 0; i < area.outline.length; i++) {
        const extra = level.areas[other].outline.find((r) => on(wall(n, i), r) && Math.abs(all[a](...r) - all[b](...r)) < 0.05);
        if (!extra) continue;
        const flags = openings(area);
        area.outline.splice(i + 1, 0, [...extra]);
        flags.splice(i + 1, 0, flags[i]);
        setOpenings(area, flags);
        renumber(area, (k) => k > i ? k + 1 : k);
        i--;
      }
    };
    // A wall that was already shared stays as it is.
    const kept = level.areas[a].outline.flatMap((_, i) => L.partner(level, a, i)?.[0] === b ? [wall(a, i)] : []);
    split(a, b);
    split(b, a);
    let joined = false;
    level.areas[a].outline.forEach((_, i) => {
      if (L.partner(level, a, i)?.[0] !== b) return;
      const [p, q] = wall(a, i);
      if (kept.some(([u, v]) => L.same(u, p) && L.same(v, q))) return;
      if (![p, q].every((r) => Math.abs(all[a](...r) - all[b](...r)) < 0.05)) return;
      setWall(a, i, false);
      joined = true;
    });
    return joined;
  }
  // After a drag: merge or join what was moved with what it now touches.
  function mergeMoved(start) {
    const moved = new Set(level.areas.filter((area, a) => JSON.stringify(area.outline) !== JSON.stringify(start.areas[a]?.outline)).map((area) => area.id));
    const now = (id) => level.areas.findIndex((area) => area.id === id);
    const before = (x, y) => { const [p, q] = [x, y].map((id) => start.areas.find((area) => area.id === id)); return p && q ? L.meet(p, q) : { shared: 0 }; };
    let merged = false, hole = false, joined = false;
    for (const id of moved) for (let again = true; again;) {
      again = false;
      for (const { id: other } of L.copy(level.areas)) {
        const a = now(id), b = now(other);
        if (a < 0 || a === b) continue;
        const { overlap, shared } = L.meet(level.areas[a], level.areas[b]), touched = before(id, other).shared > 0.05;
        // How much they touch beyond the walls they already share.
        const shares = level.areas[a].outline.reduce((sum, p, i) => {
          const q = level.areas[a].outline[(i + 1) % level.areas[a].outline.length];
          return L.partner(level, a, i)?.[0] === b ? sum + Math.hypot(q[0] - p[0], q[1] - p[1]) : sum;
        }, 0);
        const canJoin = !overlap && shared - shares > 0.3 && !L.isBridge(level.areas[a]) && !L.isBridge(level.areas[b]);
        if (L.sameSurface(level, a, b) && (overlap || (shared > 0.3 && !touched))) {
          const wasSelected = [a, b].includes(selected?.a);
          // Around a hole they stay two platforms, but the wall between them can go.
          if (!L.merge(level, a, b)) {
            if (canJoin && joinWalls(a, b)) joined = true; else hole = true;
            continue;
          }
          // What was moved goes on as the other platform.
          const into = now(other);
          level.areas[into].id = id;
          for (const o of L.things(level)) if (o.on === other) o.on = id;
          for (const k of ['tee', 'cup']) if (level[k][2] === other) level[k][2] = id;
          selected = wasSelected ? { kind: 'area', a: into } : null;
          merged = again = true;
          break;
        }
        if (canJoin && joinWalls(a, b)) joined = true;
      }
    }
    if (merged) toast('Merged into one platform. To put one above another, give it a height first.');
    else if (joined) toast('Joined the platforms');
    else if (hole) toast('These can’t merge, because that would leave a hole in the middle. Put them wall to wall to join them.');
  }
  function removeArea(a) {
    level.areas[a].outline.forEach((_, i) => { if (L.partner(level, a, i)) setWall(a, i, true); });
    level.areas.splice(a, 1);
  }

  // ---- Heights
  const heightsNow = (of = level) => L.heights(of, height);
  const levelsAt = (x, s) => {
    const all = heightsNow();
    return level.areas.flatMap((area, a) => L.within(area.outline, x, s) ? [a] : []).sort((a, b) => all[b](x, s) - all[a](x, s));
  };
  // Changes platforms' heights, and takes the rails above them along.
  function reshape(change) {
    const old = heightsNow(), under = level.rails.map((rail) => rail.map(([x, s, y]) => L.below(level, old, x, s, y)));
    change();
    L.settle(level);
    const now = heightsNow();
    level.rails.forEach((rail, r) => rail.forEach((p, k) => {
      const a = under[r][k];
      if (a >= 0) p[2] = fine(p[2] + now[a](p[0], p[1]) - old[a](p[0], p[1]));
    }));
  }
  function setRise(a, rise, from) {
    reshape(() => {
      const area = level.areas[a];
      const joined = area.outline.findIndex((_, i) => L.partner(level, a, i));
      area.ramp = rise ? { from: from ?? area.ramp?.from ?? Math.max(0, joined), to: null, rise } : null;
    });
  }
  // A copy of a platform above it, or below it if up is negative.
  function addOver(a, up) {
    const area = level.areas[a], [x, s] = middle(area.outline);
    level.areas.push({ id: L.nextId(level), outline: L.copy(area.outline), open: [], tall: [], lift: snap(Math.min(HIGHEST, Math.max(-HIGHEST, heightsNow()[a](x, s) + up))), flat: true, ramp: null });
    select({ kind: 'area', a: level.areas.length - 1 });
    update();
  }

  // ---- Adding and removing
  function place(kind, x, s) {
    [x, s] = [snap(x), snap(s)];
    const on = levelsAt(x, s)[0], top = on === undefined ? null : heightsNow()[on](x, s);
    const put = (list, thing, name) => { level[list].push(thing); select({ kind: name, i: level[list].length - 1 }); };
    if (kind.startsWith('object ')) put('objects', { kind: kind.slice(7), x, s }, 'object');
    if (kind === 'block') put('blocks', { x, s, hx: 0.7, hs: 0.15 }, 'block');
    if (kind === 'hill') reshape(() => put('hills', { x, s, r: 1.5, h: 0.5, on: level.areas[on ?? 0].id }, 'hill'));
    if (kind === 'tunnel') put('tunnels', { x, s, wide: 1, long: 2, yaw: 0 }, 'tunnel');
    if (kind === 'gate') put('movers', { kind: 'slide', x, s, hx: 0.5, hs: 0.15, reach: 0.9, reachS: 0, speed: 1.5 }, 'mover');
    if (kind === 'spinner') put('movers', { kind: 'spin', x, s, hx: 1.1, hs: 0.1, speed: 1.2 }, 'mover');
    if (kind === 'moon') {
      // Near other moons, join their circle.
      const ring = level.movers.findLast((m) => m.kind === 'orbit' && Math.hypot(m.x - x, m.s - s) < Math.max(1, m.orbit));
      put('movers', ring ? { ...ring, phase: fine(ring.phase + 2.094) } : { kind: 'orbit', x, s, orbit: 1.35, radius: 0.24, phase: 0, speed: 0.8 }, 'mover');
    }
    if (kind === 'rail') {
      level.rails.push([[0, 0.32], [2, 0.5], [4, 0.35]].map(([d, up]) => {
        const at = levelsAt(x, snap(s + d))[0];
        return [x, snap(s + d), fine((at === undefined ? top ?? 0 : heightsNow()[at](x, snap(s + d))) + up)];
      }));
      select({ kind: 'rail', a: level.rails.length - 1, i: 0 });
    }
    if (kind === 'platform') {
      // On top of another platform, it goes above it.
      const lift = top === null ? 0 : snap(Math.min(HIGHEST, top + 1.5));
      level.areas.push({ id: L.nextId(level), lift, flat: true, ramp: null, outline: [[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([dx, ds]) => [snap(x + dx), snap(s + ds)]), open: [], tall: [] });
      select({ kind: 'area', a: level.areas.length - 1 });
    }
    update();
  }
  function remove() {
    if (!selected) return;
    const { kind, a, i } = selected;
    if (kind === 'tee' || kind === 'cup') return toast(`Every level needs its ${kind}.`);
    if (kind === 'edge') return toast('Select a corner or the floor to remove it.');
    if (kind === 'area') {
      if (level.areas.length === 1) return toast('Every level needs a platform.');
      removeArea(a);
    }
    if (kind === 'corner') {
      if (level.areas[a].outline.length < 4) return toast('A platform needs at least three corners.');
      removeCorner(a, i);
    }
    if (kind === 'object') level.objects.splice(i, 1);
    if (kind === 'block') level.blocks.splice(i, 1);
    if (kind === 'mover') level.movers.splice(i, 1);
    if (kind === 'hill') reshape(() => level.hills.splice(i, 1));
    if (kind === 'tunnel') level.tunnels.splice(i, 1);
    if (kind === 'rail') {
      if (level.rails[a].length > 2) level.rails[a].splice(i, 1); else level.rails.splice(a, 1);
    }
    selected = null;
    update();
  }

  // ---- Moving. Always worked out from the level as it was when the drag began.
  const movePoint = (p, dx, ds) => [snap(p[0] + dx), snap(p[1] + ds), ...p.slice(2)];
  // Rail points keep their distance from the platform below, if there is one.
  function moveRail(start, next, p, dx, ds) {
    const [x, s, y] = movePoint(p, dx, ds), old = heightsNow(start), now = heightsNow(next);
    const was = L.below(start, old, p[0], p[1], y), is = L.below(next, now, x, s, y + 0.5);
    if (is < 0) return [x, s, y];
    const floor = now[is](x, s);
    return [x, s, fine(was < 0 ? Math.max(y, floor + 0.1) : floor + y - old[was](p[0], p[1]))];
  }
  // While dragging, corners line up with the corners of platforms close by at the same height.
  // moving holds [platform, corner] for everything that moves along. Returns the new step.
  function lineUp(start, a, moving, x, s) {
    const NEAR = 0.25, all = heightsNow(start), own = new Set(moving.map(([b]) => b));
    const mine = moving.filter(([b]) => b === a).map(([b, k]) => start.areas[b].outline[k]);
    const box = L.bounds({ areas: [{ outline: start.areas[a].outline.map((p, k) => moving.some(([b, n]) => b === a && n === k) ? [p[0] + x, p[1] + s] : p) }] });
    let pair = null, least = NEAR, across = null, up = null;
    start.areas.forEach((area, b) => {
      if (own.has(b)) return;
      const o = L.bounds({ areas: [area] });
      if (o.minX > box.maxX + 0.5 || o.maxX < box.minX - 0.5 || o.minS > box.maxS + 0.5 || o.maxS < box.minS - 0.5) return;
      for (const p of mine) for (const q of area.outline) {
        if (Math.abs(all[a](...p) - all[b](...q)) > 0.05) continue;
        const dx = q[0] - p[0] - x, ds = q[1] - p[1] - s, away = Math.hypot(dx, ds);
        if (away < least) { least = away; pair = [q[0] - p[0], q[1] - p[1]]; }
        if (Math.abs(dx) < Math.abs(across?.[0] ?? NEAR)) across = [dx, q[0] - p[0]];
        if (Math.abs(ds) < Math.abs(up?.[0] ?? NEAR)) up = [ds, q[1] - p[1]];
      }
    });
    return pair ?? [across ? across[1] : x, up ? up[1] : s];
  }
  const moveThing = (o, dx, ds) => Object.assign(o, { x: snap(o.x + dx), s: snap(o.s + ds) });
  function moved(start, what, dx, ds, at) {
    const next = L.copy(start), { kind, a, i } = what;
    if (kind === 'tee' || kind === 'cup') next[kind] = movePoint(start[kind], dx, ds);
    if (kind === 'object') moveThing(next.objects[i], dx, ds);
    if (kind === 'block') moveThing(next.blocks[i], dx, ds);
    if (kind === 'hill') moveThing(next.hills[i], dx, ds);
    if (kind === 'tunnel') moveThing(next.tunnels[i], dx, ds);
    if (kind === 'rail') next.rails[a][i] = moveRail(start, start, start.rails[a][i], dx, ds);
    if (kind === 'line') next.rails[a] = start.rails[a].map((p) => moveRail(start, start, p, dx, ds));
    if (kind === 'corner') {
      const p = start.areas[a].outline[i], linked = joinedAt(start, a, p);
      let to = movePoint(p, dx, ds);
      if (at) { const [x, s] = lineUp(start, a, linked, to[0] - p[0], to[1] - p[1]); to = [fine(p[0] + x), fine(p[1] + s)]; }
      for (const [b, k] of linked) next.areas[b].outline[k] = [...to];
    }
    if (kind === 'edge' || kind === 'move') {
      // Whole steps, so the walls keep their shape.
      const { outline } = start.areas[a];
      const corners = kind === 'move' ? outline : [outline[i], outline[(i + 1) % outline.length]];
      const linked = corners.flatMap((c) => joinedAt(start, a, c));
      const [x, s] = at ? lineUp(start, a, linked, snap(dx), snap(ds)) : [snap(dx), snap(ds)];
      for (const [b, k] of linked) {
        const p = start.areas[b].outline[k];
        next.areas[b].outline[k] = [fine(p[0] + x), fine(p[1] + s)];
      }
      if (kind === 'move') {
        const on = start.areas[a].id, all = heightsNow(start);
        for (const k of ['tee', 'cup']) if (start[k][2] === on) next[k] = movePoint(start[k], x, s);
        for (const o of L.things(next)) if (o.on === on) moveThing(o, x, s);
        next.rails = start.rails.map((rail) => rail.map((p) => L.below(start, all, ...p) === a ? moveRail(start, next, p, x, s) : p));
      }
    }
    if (kind === 'hub') {
      const hub = start.movers[i];
      for (const m of next.movers) if (m.kind === 'orbit' && m.x === hub.x && m.s === hub.s) moveThing(m, dx, ds);
    }
    if (kind === 'mover') {
      const m = next.movers[i];
      if (m.kind !== 'orbit') moveThing(m, dx, ds);
      else if (at) Object.assign(m, { orbit: Math.min(10, Math.max(0.3, fine(Math.round(Math.hypot(at.x - m.x, at.s - m.s) * 20) / 20))), phase: fine(Math.atan2(at.s - m.s, at.x - m.x)) });
    }
    return L.settle(next);
  }
  // The middle of what is selected, for the arrow in the preview.
  function spotOf(what) {
    const { kind, a, i } = what;
    if (kind === 'tee' || kind === 'cup') return level[kind].slice(0, 2);
    if (kind === 'rail' || kind === 'line') return level.rails[a][i ?? 0].slice(0, 2);
    if (kind === 'corner') return level.areas[a].outline[i];
    if (kind === 'area' || kind === 'move') return middle(level.areas[a].outline);
    if (kind === 'edge') { const o = level.areas[a].outline; return middle([o[i], o[(i + 1) % o.length]]); }
    const o = thingOf(what);
    return o.kind === 'orbit' && kind === 'mover' ? [o.x + Math.cos(o.phase) * o.orbit, o.s + Math.sin(o.phase) * o.orbit] : [o.x, o.s];
  }
  const thingOf = ({ kind, i }) => level[{ object: 'objects', block: 'blocks', mover: 'movers', hub: 'movers', hill: 'hills', tunnel: 'tunnels' }[kind]]?.[i];
  function heightAt(what) {
    const { kind, a, i } = what, [x, s] = spotOf(what);
    if (kind === 'rail') return level.rails[a][i][2];
    const on = kind === 'tee' || kind === 'cup' ? level[kind][2] : thingOf(what)?.on;
    return heightsNow()[a ?? L.indexOn(level, on)](x, s);
  }
  const middle = (points) => [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);

  // ---- The plan. s points up the screen, so it is drawn with y = -s.
  function shade() {
    // The higher the ground, the lighter it is.
    shading = '';
    if (!L.toHole(level).floors && !level.ground.slopes.length && !level.ground.humps.length && !level.ground.bowl) return;
    const b = L.bounds(level), step = 0.25, wide = Math.min(300, Math.ceil((b.maxX - b.minX) / step)), tall = Math.min(300, Math.ceil((b.maxS - b.minS) / step));
    if (!(wide > 0 && tall > 0)) return;
    const heights = new Array(wide * tall).fill(-Infinity), all = heightsNow();
    level.areas.forEach((area, a) => {
      for (let n = 0; n < heights.length; n++) {
        const x = b.minX + (n % wide + 0.5) * step, s = b.maxS - (Math.floor(n / wide) + 0.5) * step;
        if (L.within(area.outline, x, s)) heights[n] = Math.max(heights[n], all[a](x, s));
      }
    });
    let low = Infinity, high = -Infinity;
    for (const h of heights) if (h > -Infinity) { low = Math.min(low, h); high = Math.max(high, h); }
    const c = document.createElement('canvas');
    c.width = wide; c.height = tall;
    const g = c.getContext('2d'), pixels = g.createImageData(wide, tall);
    heights.forEach((h, i) => {
      pixels.data.set([255, 255, 255, high - low < 0.01 || h === -Infinity ? 0 : (h - low) / (high - low) * 120], i * 4);
    });
    g.putImageData(pixels, 0, 0);
    shading = `<image href="${c.toDataURL()}" x="${b.minX}" y="${-b.maxS}" width="${wide * step}" height="${tall * step}" clip-path="url(#floors)" pointer-events="none"/>`;
  }
  // Level data is only numbers and checked colours by now, so it is safe in markup.
  function drawPlan() {
    planStale = false;
    const width = room.clientWidth || 1, tall = room.clientHeight || 1, k = look.scale, w = width * k, h = tall * k;
    const isOn = (kind, a, i) => selected && selected.kind === kind && selected.a === a && selected.i === i ? ' on' : '';
    const points = (list) => list.map(([x, s]) => `${x},${-s}`).join(' ');
    const wood = '#' + level.colors.wood.toString(16).padStart(6, '0');
    const out = [`<defs><pattern id="metre" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M0 0H1M0 0V1" stroke="#fff" stroke-opacity=".09" stroke-width="${k}"/></pattern>
      <clipPath id="floors">${level.areas.map((a) => `<polygon points="${points(a.outline)}"/>`).join('')}</clipPath></defs>
      <rect x="${look.x - w / 2}" y="${-look.s - h / 2}" width="${w}" height="${h}" fill="url(#metre)"/>`];
    const all = heightsNow(), middles = level.areas.map((area) => middle(area.outline));
    // Higher platforms go on top.
    const order = level.areas.map((_, a) => a).sort((a, b) => all[a](...middles[a]) - all[b](...middles[b]));
    order.forEach((a) => out.push(`<polygon data-k="area:${a}" class="floor${isOn('area', a)}" points="${points(level.areas[a].outline)}" fill="${level.colors.turf[0]}"/>`));
    out.push(shading);
    level.hills.forEach((o) => out.push(`<circle class="track" cx="${o.x}" cy="${-o.s}" r="${o.r}" stroke-width="${1.5 * k}" stroke-dasharray="${4 * k}"/>`));
    level.areas.forEach(({ outline, open, tall = [] }, a) => outline.forEach((p, i) => {
      const high = tall.find(([j]) => j === i)?.[1], q = outline[(i + 1) % outline.length], line = `x1="${p[0]}" y1="${-p[1]}" x2="${q[0]}" y2="${-q[1]}"`;
      const way = open.includes(i) ? `stroke="#fff6e6" stroke-opacity=".55" stroke-width="${2 * k}" stroke-dasharray="${5 * k}"` : `stroke="${wood}" stroke-width="${Math.max(0.2, 3 * k)}"`;
      out.push(`<line ${line} class="edge${isOn('edge', a, i)}" ${way}/><line ${line} data-k="edge:${a}:${i}" class="grab" stroke-width="${Math.max(0.25, 14 * k)}"/>`);
      if (high) out.push(`<text class="height" x="${(p[0] + q[0]) / 2}" y="${-(p[1] + q[1]) / 2}" dy=".35em" font-size="${11 * k}" stroke-width="${3 * k}">${round2(high)}</text>`);
    }));
    // Raised platforms show their height, and ramps an arrow that points uphill.
    level.areas.forEach((area, a) => {
      if (!area.lift && !area.ramp) return;
      const [x, s] = middles[a], { ramp } = area, from = ramp && wallMiddle(a, ramp.from);
      const to = ramp && (ramp.to !== null ? wallMiddle(a, ramp.to) : [2 * x - from[0], 2 * s - from[1]]);
      let text = all[a](x, s).toFixed(1);
      if (ramp) {
        const [low, high] = ramp.rise < 0 ? [to, from] : [from, to], part = (k) => [low[0] + (high[0] - low[0]) * k, low[1] + (high[1] - low[1]) * k];
        const p = part(0.15), q = part(0.85), turn = Math.atan2(-(q[1] - p[1]), q[0] - p[0]) * 180 / Math.PI;
        if (Math.abs(ramp.rise) > 0.05) out.push(`<path class="uphill" d="M${p[0]} ${-p[1]}L${q[0]} ${-q[1]}" stroke-width="${2 * k}"/><path class="uphill" transform="translate(${q[0]} ${-q[1]}) rotate(${turn}) scale(${k})" d="M-9-6 0 0-9 6" stroke-width="2"/>`);
        text = `${all[a](...from).toFixed(1)} to ${all[a](...to).toFixed(1)}`;
      }
      out.push(`<text class="height" x="${x}" y="${-s - 16 * k}" font-size="${13 * k}" stroke-width="${3 * k}">${text} m</text>`);
    });
    if (linking) { const [p, q] = ((o) => [o[linking.i], o[(linking.i + 1) % o.length]])(level.areas[linking.a].outline); out.push(`<line class="edge on" x1="${p[0]}" y1="${-p[1]}" x2="${q[0]}" y2="${-q[1]}" stroke-width="${6 * k}"/>`); }
    level.blocks.forEach((b, i) => out.push(`<rect data-k="block::${i}" class="piece${isOn('block', undefined, i)}" x="${b.x - b.hx}" y="${-b.s - b.hs}" width="${b.hx * 2}" height="${b.hs * 2}" fill="${wood}"/>`));
    level.tunnels.forEach((t, i) => {
      const half = t.wide / 2 + Golf.TUNNEL.wall, side = (x) => `<rect x="${x}" y="${-t.long / 2}" width="${Golf.TUNNEL.wall}" height="${t.long}"/>`;
      out.push(`<g data-k="tunnel::${i}" class="piece${isOn('tunnel', undefined, i)}" transform="translate(${t.x} ${-t.s}) rotate(${-t.yaw})" fill="${wood}"><rect x="${-half}" y="${-t.long / 2}" width="${half * 2}" height="${t.long}" fill-opacity=".45"/>${side(-half)}${side(half - Golf.TUNNEL.wall)}</g>`);
    });
    level.hills.forEach((o, i) => {
      const size = Math.max(0.2, 9 * k), up = o.h < 0 ? -1 : 1;
      out.push(`<g data-k="hill::${i}" class="piece${isOn('hill', undefined, i)}"><circle cx="${o.x}" cy="${-o.s}" r="${size}" fill="#8fd0a8"/><path d="M${o.x - size * 0.55} ${-o.s + size * 0.35 * up}L${o.x} ${-o.s - size * 0.5 * up}L${o.x + size * 0.55} ${-o.s + size * 0.35 * up}Z" fill="#2a2444"/></g>`);
    });
    // Decoration has a dashed edge: the ball rolls through it.
    level.objects.forEach((o, i) => {
      const solid = Golf.solidOf(o);
      out.push(`<circle data-k="object::${i}" class="piece${isOn('object', undefined, i)}"${solid ? '' : ' stroke-dasharray="3 3"'} cx="${o.x}" cy="${-o.s}" r="${solid?.radius ?? 0.2}" fill="${Golf.OBJECTS[o.kind].color ?? '#f3ecd0'}"/>`);
    });
    level.movers.forEach((m, i) => {
      const at = `data-k="mover::${i}" class="piece${isOn('mover', undefined, i)}"`, faint = `class="track" stroke-width="${1.5 * k}" stroke-dasharray="${4 * k}"`;
      if (m.kind === 'slide') out.push(`<rect ${faint} x="${m.x - m.hx - m.reach}" y="${-m.s - m.hs - m.reachS}" width="${(m.hx + m.reach) * 2}" height="${(m.hs + m.reachS) * 2}"/><rect ${at} x="${m.x - m.hx}" y="${-m.s - m.hs}" width="${m.hx * 2}" height="${m.hs * 2}" fill="#5f86bd"/>`);
      if (m.kind === 'spin') out.push(`<circle ${faint} cx="${m.x}" cy="${-m.s}" r="${m.hx}"/><g ${at} fill="#5f86bd"><rect x="${m.x - m.hx}" y="${-m.s - m.hs}" width="${m.hx * 2}" height="${m.hs * 2}"/><circle cx="${m.x}" cy="${-m.s}" r=".26"/></g>`);
      if (m.kind === 'orbit') {
        const [x, s] = spotOf({ kind: 'mover', i });
        out.push(`<circle ${faint} cx="${m.x}" cy="${-m.s}" r="${m.orbit}"/><circle ${at} cx="${x}" cy="${-s}" r="${m.radius}" fill="#f3ecd0"/>`);
      }
    });
    level.rails.forEach((rail, a) => {
      const curve = new THREE.CatmullRomCurve3(rail.map(([x, s, y]) => new THREE.Vector3(x, y, -s)), false, 'centripetal');
      const line = curve.getPoints(rail.length * 8).map((p) => `${p.x},${p.z}`).join(' ');
      out.push(`<polyline class="rail" points="${line}" stroke-width="${Math.max(0.08, 3 * k)}"/><polyline data-k="line:${a}" class="grab" points="${line}" stroke-width="${14 * k}"/>`);
      rail.forEach(([x, s], i) => out.push(`<circle data-k="rail:${a}:${i}" class="dot rail${isOn('rail', a, i)}" cx="${x}" cy="${-s}" r="${6 * k}" stroke-width="${3 * k}"/>`));
    });
    level.areas.forEach(({ outline }, a) => outline.forEach(([x, s], i) => {
      out.push(`<circle class="dot corner${isOn('corner', a, i)}" cx="${x}" cy="${-s}" r="${4.5 * k}" stroke-width="${1.5 * k}"/><circle data-k="corner:${a}:${i}" class="grab" cx="${x}" cy="${-s}" r="${9 * k}"/>`);
    }));
    const big = Math.max(0.28, 9 * k), mark = (kind, letter, fill) => {
      const [x, s] = level[kind];
      out.push(`<g data-k="${kind}" class="piece${isOn(kind)}"><circle cx="${x}" cy="${-s}" r="${big}" fill="${fill}"/><text x="${x}" y="${-s}" dy=".35em" font-size="${big * 1.2}">${letter}</text></g>`);
    };
    mark('cup', 'C', '#ffc24d');
    mark('tee', 'T', '#fffaf0');
    const handle = (key, [x, s]) => out.push(`<g data-k="${key}" class="handle"><circle cx="${x}" cy="${-s}" r="${12 * k}"/><path transform="translate(${x} ${-s}) scale(${k})" d="M0-8V8M-8 0H8M-3-5 0-8 3-5M-3 5 0 8 3 5M-5-3-8 0-5 3M5-3 8 0 5 3"/></g>`);
    if (selected?.kind === 'area') out.push(`<polygon class="floor on" points="${points(level.areas[selected.a].outline)}" fill="none" pointer-events="none"/>`);
    if (selected?.kind === 'area') handle(`move:${selected.a}`, middle(level.areas[selected.a].outline));
    if (selected?.kind === 'mover' && level.movers[selected.i].kind === 'orbit') handle(`hub::${selected.i}`, spotOf({ kind: 'hub', i: selected.i }));
    plan.setAttribute('viewBox', `${look.x - w / 2} ${-look.s - h / 2} ${w} ${h}`);
    plan.innerHTML = out.join('');
    plan.classList.toggle('adding', !!adding || !!linking);
  }
  const wallMiddle = (a, i) => { const { outline } = level.areas[a]; return middle([outline[i], outline[(i + 1) % outline.length]]); };
  function fit() {
    const b = L.bounds(level), pad = 1.5;
    look.x = (b.minX + b.maxX) / 2;
    look.s = (b.minS + b.maxS) / 2;
    look.scale = Math.max((b.maxX - b.minX + pad * 2) / (room.clientWidth || 600), (b.maxS - b.minS + pad * 2) / (room.clientHeight || 600));
    planStale = true;
  }
  const planPoint = (e) => {
    const r = plan.getBoundingClientRect();
    return { x: look.x + (e.clientX - r.left - r.width / 2) * look.scale, s: look.s - (e.clientY - r.top - r.height / 2) * look.scale };
  };
  function zoom(by, at = look) {
    const scale = Math.min(0.25, Math.max(0.004, look.scale * by)), k = scale / look.scale;
    look.x = at.x + (look.x - at.x) * k;
    look.s = at.s + (look.s - at.s) * k;
    look.scale = scale;
    planStale = true;
  }

  plan.addEventListener('pointerdown', (e) => {
    if (drag) return;
    document.activeElement?.blur();
    const at = planPoint(e);
    if (adding && e.button === 0) {
      const kind = adding;
      setAdding(null);
      return place(kind, at.x, at.s);
    }
    const key = e.button === 0 && e.target.closest('[data-k]')?.dataset.k, [kind, a, i] = key ? key.split(':') : [];
    const what = kind ? { kind, a: a ? Number(a) : undefined, i: i ? Number(i) : undefined } : null;
    if (linking) {
      const from = linking;
      linking = null;
      if (kind === 'edge') connect(from.a, from.i, what.a, what.i);
      return refresh();
    }
    // A double-click on a wall puts a corner there.
    const again = kind === 'edge' && lastPress?.key === key && e.timeStamp - lastPress.time < 400 && Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) < 6;
    lastPress = again ? null : { key, time: e.timeStamp, x: e.clientX, y: e.clientY };
    if (again) {
      addCorner(what.a, what.i, at);
      return update();
    }
    const pan = !what || kind === 'area';
    drag = { id: e.pointerId, button: e.button, what, pan, at, x: e.clientX, y: e.clientY, far: false, start: L.copy(level), middle: { ...look } };
    plan.setPointerCapture(e.pointerId);
    // Dragging a rail's line moves all of it, and a handle keeps what it belongs to selected.
    if (!pan && !['move', 'hub'].includes(kind)) select(kind === 'line' ? { kind: 'rail', a: what.a, i: nearestPoint(what.a, at) } : what);
  });
  const nearestPoint = (a, at) => {
    const away = level.rails[a].map(([x, s]) => Math.hypot(x - at.x, s - at.s));
    return away.indexOf(Math.min(...away));
  };
  plan.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.far && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.far = true;
    if (drag.pan) {
      look.x = drag.middle.x - (e.clientX - drag.x) * look.scale;
      look.s = drag.middle.s + (e.clientY - drag.y) * look.scale;
      planStale = true;
      return;
    }
    const at = planPoint(e);
    level = moved(drag.start, drag.what, at.x - drag.at.x, at.s - drag.at.s, at);
    refresh();
  });
  plan.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { pan, far, what, button, at, start } = drag;
    drag = null;
    if (pan && !far && button === 0) {
      // Clicking the same spot again selects the platform underneath.
      const stack = what ? levelsAt(at.x, at.s) : [], now = selected?.kind === 'area' ? stack.indexOf(selected.a) : -1;
      select(stack.length > 1 ? { kind: 'area', a: stack[(now + 1) % stack.length], i: undefined } : what);
    }
    if (!pan && far) {
      if (['corner', 'edge', 'move'].includes(what.kind)) mergeMoved(start);
      update();
    }
  });
  plan.addEventListener('pointercancel', () => {
    if (drag && !drag.pan) level = drag.start;
    drag = null;
    update();
  });
  plan.addEventListener('contextmenu', (e) => e.preventDefault());
  plan.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001), planPoint(e)); }, { passive: false });
  new ResizeObserver(() => { planStale = true; }).observe(plan);

  // ---- Panel for what is selected, or for the whole level
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const panel = $('editorPanel');
  const button = (label, action, className = '') => make('button', { type: 'button', textContent: label, className, onclick: action });
  const note = (text) => make('p', { textContent: text });
  const row = (...buttons) => make('div', { className: 'row' }, ...buttons);
  // A slider with a box beside it, for a number that can also be typed.
  function typed(label, max, value, set, min = -max, step = 0.1) {
    const input = make('input', { type: 'range', min, max, step }), box = make('input', { type: 'number', min, max, step, value });
    input.value = value;
    box.setAttribute('aria-label', label);
    input.oninput = () => { set(Number(input.value)); box.value = input.value; refresh(); };
    box.oninput = () => {
      if (!Number.isFinite(box.valueAsNumber)) return;
      input.value = box.valueAsNumber; // keeps it within the limits
      set(Number(input.value));
      refresh();
    };
    input.onchange = box.onchange = () => finished();
    return make('div', { className: 'slide typed' }, make('span', { textContent: label }), input, box);
  }
  function slider(label, min, max, step, value, set) {
    const output = make('output', { textContent: value }), input = make('input', { type: 'range', min, max, step });
    input.value = value;
    input.oninput = () => { set(Number(input.value)); output.textContent = input.value; refresh(); };
    input.onchange = finished;
    return make('label', { className: 'slide' }, make('span', { textContent: label }), input, output);
  }
  function textBox(label, maxLength, value, set) {
    const input = make('input', { type: 'text', maxLength, value, autocomplete: 'off' });
    input.oninput = () => set(input.value);
    input.onchange = finished;
    return make('label', {}, label, input);
  }
  function colour(label, value, set) {
    const input = make('input', { type: 'color', value });
    input.oninput = () => { set(input.value); refresh(); };
    input.onchange = finished;
    return make('label', { className: 'colour' }, label, input);
  }
  const lighter = (hex) => '#' + [1, 3, 5].map((i) => Math.min(255, parseInt(hex.slice(i, i + 2), 16) + 10).toString(16).padStart(2, '0')).join('');
  const round2 = (v) => Math.round(v * 100) / 100;
  function showPanel() {
    const show = (title, ...rest) => panel.replaceChildren(make('h2', { textContent: title }), ...rest);
    const gone = (label) => row(button(label, remove, 'quiet'));
    // With platforms over each other, a thing can be on any of them.
    const onLevel = (on, set) => {
      const [x, s] = spotOf(selected.kind === 'mover' ? { ...selected, kind: 'hub' } : selected), stack = levelsAt(x, s);
      if (stack.length < 2) return [];
      const now = stack.findIndex((n) => level.areas[n].id === on), next = stack[(now + 1) % stack.length];
      return [row(button(`Move to the platform ${now === stack.length - 1 ? 'on top' : 'below'}`, () => { set(level.areas[next].id); update(); }))];
    };
    const thing = selected && thingOf(selected), level2 = () => onLevel(thing.on, (v) => { thingOf(selected).on = v; });
    if (!selected) {
      const { colors } = level;
      return show('This level',
        textBox('Name', 30, level.name, (v) => { level.name = v; }),
        textBox('Hint at the start', 200, level.hint, (v) => { level.hint = v; }),
        slider('Par', 1, 20, 1, level.par, (v) => { level.par = v; }),
        colour('Turf', colors.turf[0], (v) => { colors.turf = [v, lighter(v)]; }),
        colour('Walls', '#' + colors.wood.toString(16).padStart(6, '0'), (v) => { colors.wood = parseInt(v.slice(1), 16); }),
        row(button('Save to a file', toFile, 'quiet'), button('Open a file', () => $('levelFile').click(), 'quiet')),
        row(...(changed() ? [button(id ? 'Go back to last save' : 'Start over', () => {
          level = JSON.parse(before);
          selected = null;
          update();
        }, 'quiet')] : []), ...(id ? [button('Delete level', removeLevel, 'quiet')] : [])));
    }
    const { kind, a, i } = selected;
    const marker = () => onLevel(level[kind][2], (v) => { level[kind][2] = v; });
    if (kind === 'tee') return show('Tee', note('Where the ball starts. Drag it on the plan.'), ...marker());
    if (kind === 'cup') return show('Cup', note('Drag it on the plan. It needs half a metre of room on every side.'), ...marker());
    if (kind === 'area') {
      const area = level.areas[a];
      if (L.isBridge(area)) return show('Bridge', note('It joins two platforms, and its ends follow their heights. Change the height of either platform to make it steeper or flatter.'), gone('Delete bridge'));
      return show('Platform',
        typed('Height', HIGHEST, round2(area.lift), (v) => reshape(() => { level.areas[a].lift = v; })),
        typed('Ramp', HIGHEST, round2(area.ramp?.rise ?? 0), (v) => setRise(a, v)),
        note('Height 0 is the starting level, and below zero is under it. Ramp is how much it climbs from one side to the other. The arrow on the plan points uphill.'),
        row(button('Turn ramp', () => { setRise(a, area.ramp?.rise || 1, area.ramp ? (area.ramp.from + 1) % area.outline.length : undefined); update(); }), button('Add one above', () => addOver(a, 1.5)), button('Add one below', () => addOver(a, -1.5))),
        note('Drag the round handle to move it with everything on it. Click again to select a platform underneath.'), gone('Delete platform'));
    }
    if (kind === 'corner') return show('Corner', note('Drag it on the plan.'), gone('Remove corner'));
    if (kind === 'edge') {
      const joined = L.partner(level, a, i), open = level.areas[a].open.includes(i), box = make('input', { type: 'checkbox', checked: !open });
      box.onchange = () => { setWall(a, i, box.checked); update(); };
      const now = openings(level.areas[a])[i] || L.USUAL;
      const everyWall = () => {
        const h = openings(level.areas[a])[i] || L.USUAL;
        level.areas[a].outline.forEach((_, j) => { if (!level.areas[a].open.includes(j)) setTall(a, j, h); });
        update();
      };
      return show('Edge', make('label', { className: 'check' }, box, 'Wall here'),
        ...(open ? [] : [typed('Wall height', 5, round2(now), (v) => setTall(a, i, v), 0.1, 0.05), row(button('Same height all around', everyWall, 'quiet'))]),
        note(joined ? 'Two platforms meet here. Without a wall, the ball rolls across.' : 'Without a wall, the ball can fall off here.'),
        row(button(L.isBridge(level.areas[a]) ? 'Select the bridge' : 'Raise or ramp the platform', () => select({ kind: 'area', a, i: undefined }))),
        row(button('Add a corner', () => { addCorner(a, i); update(); }), ...(joined ? [] : [button('Extend from here', () => { extend(a, i); update(); }),
          button('Connect to a wall', () => { linking = { a, i }; refresh(); })])),
        ...(joined ? [] : [note('Connect makes a bridge to a wall of another platform. It becomes a ramp if their heights differ.')]));
    }
    if (kind === 'object') {
      const o = level.objects[i], { name, sizes } = Golf.OBJECTS[o.kind], solid = Golf.solidOf(o);
      return show(name, ...(solid && sizes ? [slider('Size', ...sizes, 0.05, solid.radius, (v) => { level.objects[i].radius = v; })] : []),
        ...(solid ? [] : [note('This is decoration. The ball rolls through it.')]), ...level2(), gone(`Delete ${name.toLowerCase()}`));
    }
    if (kind === 'block') {
      const b = level.blocks[i];
      return show('Block', slider('Width', 0.2, 6, 0.1, round2(b.hx * 2), (v) => { level.blocks[i].hx = v / 2; }),
        slider('Length', 0.2, 6, 0.1, round2(b.hs * 2), (v) => { level.blocks[i].hs = v / 2; }), ...level2(), gone('Delete block'));
    }
    if (kind === 'hill') {
      const o = level.hills[i], own = () => level.hills[i];
      return show(o.h < 0 ? 'Crater' : 'Hill', typed('Height', 10, round2(o.h), (v) => reshape(() => { own().h = v; })),
        typed('Size', 20, round2(o.r * 2), (v) => reshape(() => { own().r = v / 2; }), 1),
        note('The ball rolls over it. Make it tall for a mountain, or go below zero for a crater. A wide hill is easier to get over than a narrow one.'), ...level2(), gone('Delete hill'));
    }
    if (kind === 'tunnel') {
      const o = level.tunnels[i], own = () => level.tunnels[i];
      return show('Tunnel', slider('Width', 0.6, 4, 0.1, o.wide, (v) => { own().wide = v; }), typed('Length', 20, o.long, (v) => { own().long = v; }, 0.5),
        slider('Turn', -90, 90, 5, o.yaw, (v) => { own().yaw = v; }), note('The ball rolls through it. Put it on level ground.'), ...level2(), gone('Delete tunnel'));
    }
    if (kind === 'rail') {
      const rail = level.rails[a], [x, s, y] = rail[i], all = heightsNow(), on = L.below(level, all, x, s, y), floor = on < 0 ? 0 : all[on](x, s);
      const add = () => {
        // Halfway to the next point, or a little further on from the last one.
        const p = rail[i], q = rail[i + 1], last = rail[i - 1];
        const [nx, ns] = q ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : [p[0] + (p[0] - last[0]) / 2, p[1] + (p[1] - last[1]) / 2];
        rail.splice(i + 1, 0, [snap(nx), snap(ns), fine(q ? (p[2] + q[2]) / 2 : p[2])]);
        select({ kind: 'rail', a, i: i + 1 });
        update();
      };
      return show(`Rail, point ${i + 1} of ${rail.length}`,
        slider('Height', 0.1, Math.max(3, Math.ceil(y - floor + 1)), 0.05, round2(y - floor), (v) => { level.rails[a][i][2] = fine(floor + v); }),
        note('Height is above the platform below it, or above zero. A jump reaches 0.45. In the game, rails only show when the ball is near.'),
        row(button('Add a point', add), button('Remove point', remove, 'quiet')),
        row(button('Delete rail', () => { level.rails.splice(a, 1); selected = null; update(); }, 'quiet')));
    }
    const m = level.movers[i], own = () => level.movers[i];
    const speed = slider('Speed', m.kind === 'slide' ? 0.2 : -4, 4, 0.1, m.speed, (v) => { own().speed = v; });
    if (m.kind === 'slide') {
      const long = m.hs > m.hx || (m.hs === m.hx && m.reachS > m.reach) ? ['hs', 'reachS'] : ['hx', 'reach'];
      return show('Moving gate', slider('Width', 0.4, 4, 0.1, round2(m[long[0]] * 2), (v) => { own()[long[0]] = v / 2; }),
        slider('Travel', 0, 5, 0.1, m[long[1]], (v) => { own()[long[1]] = v; }), speed,
        row(button('Turn', () => { Object.assign(own(), { hx: m.hs, hs: m.hx, reach: m.reachS, reachS: m.reach }); update(); }), button('Delete gate', remove, 'quiet')), ...level2());
    }
    if (m.kind === 'spin') return show('Spinner', slider('Width', 0.6, 6, 0.1, round2(m.hx * 2), (v) => { own().hx = v / 2; }), speed, note('Below zero, it turns the other way.'), ...level2(), gone('Delete spinner'));
    return show('Moon', slider('Size', 0.1, 1, 0.02, m.radius, (v) => { own().radius = v; }), speed, note('Drag the moon to change its circle. Drag the round handle to move every moon around it.'), ...level2(), gone('Delete moon'));
  }

  // ---- Keeping everything up to date
  function select(what) {
    selected = what;
    planStale = true;
    showPanel();
  }
  // While something is being dragged.
  function refresh() {
    planStale = courseStale = true;
    trouble = L.problem(level);
    const doing = linking ? 'Click the wall to connect it to, on this platform or another. Esc cancels.' : adding ? 'Click on the plan to put it there. Esc cancels.' : null;
    const warning = trouble || doing || drag ? null : L.notice(level);
    $('editorHelp').textContent = trouble ?? doing ?? warning ?? 'Drag things to move them. Drag the floor to look around, and scroll to zoom. Drag platforms into each other to merge them. Click a wall, corner or floor to change it. Double-click a wall to add a corner.';
    $('editorHelp').classList.toggle('trouble', !!trouble);
    $('editorHelp').classList.toggle('warning', !!warning);
    $('testLevel').disabled = !!trouble;
  }
  // Once a change is finished.
  function finished(sameStep = false) {
    remember(sameStep === true);
    keepDraft();
    showPicker();
  }
  function update(sameStep) {
    L.settle(level);
    shade();
    refresh();
    showPanel();
    finished(sameStep);
  }
  function showPicker() {
    const option = (value, text) => make('option', { value, textContent: text });
    const mine = saved().filter((e) => e.id !== id).map((e) => option(`my:${e.id}`, e.level.name));
    $('levelPicker').replaceChildren(option('now', level.name || 'My level'),
      ...(mine.length ? [make('optgroup', { label: 'My levels' }, ...mine)] : []),
      make('optgroup', { label: 'Start a new level' }, option('blank', 'Empty level'), ...Golf.HOLES.map((hole, i) => option(`copy:${i}`, `Copy of ${i + 1}. ${hole.name}`))));
    $('levelPicker').value = 'now';
    $('saveState').textContent = changed() ? 'Unsaved changes' : id ? 'Saved' : 'Not saved yet';
  }
  $('levelPicker').addEventListener('change', () => {
    const [kind, which] = $('levelPicker').value.split(':');
    if (!mayLeave()) return showPicker();
    if (kind === 'blank') use(L.blank());
    if (kind === 'copy') use(L.fromHole(Golf.HOLES[which]));
    if (kind === 'my') { const found = saved().find((e) => e.id === which); if (found) use(found.level, which); }
    $('levelPicker').blur();
  });
  const tools = [['platform', 'Platform'], ['hill', 'Hill'], ['tunnel', 'Tunnel'], ['block', 'Block'], ['gate', 'Moving gate'], ['spinner', 'Spinner'], ['moon', 'Moon'], ['rail', 'Rail'],
    // Everything in objects.js gets a button.
    ...Object.entries(Golf.OBJECTS).map(([kind, { name }]) => [`object ${kind}`, name])]
    .map(([kind, label]) => {
      const b = button(label, () => setAdding(adding === kind ? null : kind));
      b.setAttribute('aria-pressed', false);
      $('editorTools').append(b);
      return [kind, b];
    });
  function setAdding(kind) {
    adding = kind;
    linking = null;
    tools.forEach(([other, b]) => b.setAttribute('aria-pressed', other === kind));
    plan.classList.toggle('adding', !!kind);
    refresh();
  }
  $('planIn').addEventListener('click', () => zoom(0.8));
  $('planOut').addEventListener('click', () => zoom(1.25));
  $('planFit').addEventListener('click', fit);
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('saveLevel').addEventListener('click', save);
  $('testLevel').addEventListener('click', () => { if (!L.problem(level)) play(L.copy(level)); });
  $('closeEditor').addEventListener('click', close);

  const editor = {
    saved,
    // Opens on what was last being edited, or on a copy of the hole being played.
    open(hole) {
      gameOrbit = { ...view.orbit };
      Object.assign(view.orbit, ownOrbit);
      view.grinding = false;
      view.balance = 0;
      if (level) { courseStale = true; return update(); }
      const draft = store.get('draft'), found = L.clean(draft?.level);
      if (!found) return use(L.fromHole(hole));
      // Older text only counts if it is still a level.
      let was = null;
      try { was = L.clean(JSON.parse(draft.before)); } catch { /* start from the draft */ }
      use(found, typeof draft.id === 'string' && saved().some((e) => e.id === draft.id) ? draft.id : null, was ? JSON.stringify(was) : undefined);
    },
    leave() {
      ownOrbit = { ...view.orbit };
      Object.assign(view.orbit, gameOrbit);
      view.inspect(null);
      drag = null;
      setAdding(null);
    },
    draw(dt) {
      clock += dt;
      if (planStale) drawPlan();
      const now = performance.now();
      // A big level takes a moment to build, so leave time in between for the drag itself.
      if (courseStale && !trouble && (!drag || now - builtAt > cost * 1.5)) {
        courseStale = false;
        built = Golf.buildCourse(THREE, L.toHole(level), built);
        view.load(built);
        builtAt = performance.now();
        cost = builtAt - now;
      }
      let marked = null;
      if (selected) {
        const [x, s] = spotOf(selected), y = heightAt(selected);
        Object.assign(focus, { x, y, z: -s });
        marked = { x, y: y + 1.5 + Math.sin(clock * 4) * 0.1, z: -s };
      }
      view.inspect(focus, marked);
      const [x, s] = level.tee;
      view.render({ x, y: heightAt({ kind: 'tee' }) + Golf.BALL_RADIUS, z: -s }, { x: 0, y: 0, z: 0, w: 1 }, dt, clock);
    },
    key(e) {
      const on = e.target;
      if (e.ctrlKey || e.metaKey) {
        // Text boxes have their own undo.
        const k = e.key.toLowerCase();
        if (e.altKey || on.type === 'text' || (k !== 'z' && k !== 'y')) return;
        e.preventDefault();
        return k === 'y' || e.shiftKey ? redo() : undo();
      }
      if (e.altKey) return;
      if (on.matches('select, input:not([type=range])')) return;
      const nudge = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
      if (e.key === 'Escape') { if (adding || linking) setAdding(null); else select(null); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.repeat && !drag) { e.preventDefault(); remove(); }
      if (nudge && selected && !drag && on.type !== 'range') {
        e.preventDefault();
        const what = selected.kind === 'area' ? { ...selected, kind: 'move' } : selected;
        level = moved(level, what, ...nudge);
        update(e.repeat);
      }
    },
  };
  return editor;
};
