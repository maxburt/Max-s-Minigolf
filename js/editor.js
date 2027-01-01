// The level editor: a plan you drag things around on, beside a live 3D preview.
// The hills of a copied hole stay where they are. They can't be changed here yet.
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
  let drag = null, trouble = null;
  const look = { x: 0, s: 0, scale: 0.05 };   // middle of the plan, and metres per pixel
  const focus = { x: 0, y: 0, z: 0 };          // what the 3D preview looks at
  let planStale = true, courseStale = true, cost = 0, builtAt = 0, clock = 0, shading = '';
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
    const count = () => [level.posts, level.blocks, level.movers, ...level.areas.map((a) => a.outline), '', ...level.rails].map((list) => list.length).join();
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
    selected = adding = drag = null;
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
  const openings = (area) => area.outline.map((_, i) => area.open.includes(i));
  const setOpenings = (area, flags) => { area.open = flags.flatMap((open, i) => open ? [i] : []); };
  const both = (a, i) => [[a, i], L.partner(level, a, i)].filter(Boolean);
  function setWall(a, i, wall) {
    for (const [b, j] of both(a, i)) {
      const flags = openings(level.areas[b]);
      flags[j] = !wall;
      setOpenings(level.areas[b], flags);
    }
  }
  function addCorner(a, i) {
    const { outline } = level.areas[a], p = outline[i], q = outline[(i + 1) % outline.length];
    const middle = [fine((p[0] + q[0]) / 2), fine((p[1] + q[1]) / 2)];
    for (const [b, j] of both(a, i)) {
      const area = level.areas[b], flags = openings(area);
      area.outline.splice(j + 1, 0, [...middle]);
      flags.splice(j + 1, 0, flags[j]);
      setOpenings(area, flags);
    }
    select({ kind: 'corner', a, i: i + 1 });
  }
  function removeCorner(a, i) {
    const spot = level.areas[a].outline[i];
    for (const area of level.areas) {
      const j = area.outline.findIndex((p) => L.same(p, spot));
      if (j < 0 || area.outline.length < 4) continue;
      const flags = openings(area), last = (j || area.outline.length) - 1;
      flags[last] = flags[last] && flags[j];
      flags.splice(j, 1);
      area.outline.splice(j, 1);
      setOpenings(area, flags);
    }
  }
  function extend(a, i) {
    const { outline } = level.areas[a], p = outline[i], q = outline[(i + 1) % outline.length], size = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const out = ([x, s]) => [snap(x + (q[1] - p[1]) / size * 3), snap(s - (q[0] - p[0]) / size * 3)];
    setWall(a, i, false);
    level.areas.push({ outline: [[...q], [...p], out(p), out(q)], open: [0] });
    select({ kind: 'edge', a: level.areas.length - 1, i: 2 });
    // Show the new part if it is off the plan.
    const off = (v, mid, size) => Math.abs(v - mid) > size * look.scale / 2 - 0.5;
    if ([out(p), out(q)].some(([x, s]) => off(x, look.x, room.clientWidth) || off(s, look.s, room.clientHeight))) fit();
  }
  function removeArea(a) {
    level.areas[a].outline.forEach((_, i) => { if (L.partner(level, a, i)) setWall(a, i, true); });
    level.areas.splice(a, 1);
  }

  // ---- Adding and removing
  function place(kind, x, s) {
    [x, s] = [snap(x), snap(s)];
    const put = (list, thing, name) => { level[list].push(thing); select({ kind: name, i: level[list].length - 1 }); };
    if (kind === 'post') put('posts', { x, s, radius: 0.3 }, 'post');
    if (kind === 'block') put('blocks', { x, s, hx: 0.7, hs: 0.15 }, 'block');
    if (kind === 'gate') put('movers', { kind: 'slide', x, s, hx: 0.5, hs: 0.15, reach: 0.9, reachS: 0, speed: 1.5 }, 'mover');
    if (kind === 'spinner') put('movers', { kind: 'spin', x, s, hx: 1.1, hs: 0.1, speed: 1.2 }, 'mover');
    if (kind === 'moon') {
      // Near other moons, join their circle.
      const ring = level.movers.findLast((m) => m.kind === 'orbit' && Math.hypot(m.x - x, m.s - s) < Math.max(1, m.orbit));
      put('movers', ring ? { ...ring, phase: fine(ring.phase + 2.094) } : { kind: 'orbit', x, s, orbit: 1.35, radius: 0.24, phase: 0, speed: 0.8 }, 'mover');
    }
    if (kind === 'rail') {
      level.rails.push([[0, 0.32], [2, 0.5], [4, 0.35]].map(([d, up]) => [x, snap(s + d), fine(height(x, snap(s + d)) + up)]));
      select({ kind: 'rail', a: level.rails.length - 1, i: 0 });
    }
    if (kind === 'platform') {
      level.areas.push({ outline: [[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([dx, ds]) => [snap(x + dx), snap(s + ds)]), open: [] });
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
    if (kind === 'post') level.posts.splice(i, 1);
    if (kind === 'block') level.blocks.splice(i, 1);
    if (kind === 'mover') level.movers.splice(i, 1);
    if (kind === 'rail') {
      if (level.rails[a].length > 2) level.rails[a].splice(i, 1); else level.rails.splice(a, 1);
    }
    selected = null;
    update();
  }

  // ---- Moving. Always worked out from the level as it was when the drag began.
  function moveSpot(next, from, to) {
    for (const area of next.areas) for (const p of area.outline) if (L.same(p, from)) p.splice(0, 2, ...to);
  }
  function movePoint(p, dx, ds) {
    const x = snap(p[0] + dx), s = snap(p[1] + ds), up = p[2] - height(p[0], p[1]);
    return p.length > 2 ? [x, s, fine(height(x, s) + up)] : [x, s];
  }
  const moveThing = (o, dx, ds) => Object.assign(o, { x: snap(o.x + dx), s: snap(o.s + ds) });
  function moved(start, what, dx, ds, at) {
    const next = L.copy(start), { kind, a, i } = what;
    if (kind === 'tee' || kind === 'cup') next[kind] = movePoint(start[kind], dx, ds);
    if (kind === 'post') moveThing(next.posts[i], dx, ds);
    if (kind === 'block') moveThing(next.blocks[i], dx, ds);
    if (kind === 'rail') next.rails[a][i] = movePoint(start.rails[a][i], dx, ds);
    if (kind === 'line') next.rails[a] = start.rails[a].map((p) => movePoint(p, dx, ds));
    if (kind === 'corner') { const p = start.areas[a].outline[i]; moveSpot(next, p, movePoint(p, dx, ds)); }
    if (kind === 'edge' || kind === 'move') {
      // Whole steps, so the walls keep their shape.
      const { outline } = start.areas[a], [x, s] = [snap(dx), snap(ds)];
      const corners = kind === 'move' ? outline : [outline[i], outline[(i + 1) % outline.length]];
      // Move every corner once, even where one lands on another's old spot.
      const spots = next.areas.flatMap((area) => area.outline).filter((p) => corners.some((c) => L.same(c, p)));
      spots.forEach((p) => p.splice(0, 2, fine(p[0] + x), fine(p[1] + s)));
      if (kind === 'move') {
        const on = (px, ps) => L.inside({ areas: [start.areas[a]] }, px, ps);
        for (const k of ['tee', 'cup']) if (on(...start[k])) next[k] = movePoint(start[k], x, s);
        for (const o of [...next.posts, ...next.blocks, ...next.movers]) if (on(o.x, o.s)) moveThing(o, x, s);
        next.rails = start.rails.map((rail) => rail.map((p) => on(p[0], p[1]) ? movePoint(p, x, s) : p));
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
    return next;
  }
  // The middle of what is selected, for the arrow in the preview.
  function spotOf(what) {
    const { kind, a, i } = what;
    if (kind === 'tee' || kind === 'cup') return level[kind];
    if (kind === 'rail' || kind === 'line') return level.rails[a][i ?? 0];
    if (kind === 'corner') return level.areas[a].outline[i];
    if (kind === 'area' || kind === 'move') return middle(level.areas[a].outline);
    if (kind === 'edge') { const o = level.areas[a].outline; return middle([o[i], o[(i + 1) % o.length]]); }
    const o = level[{ post: 'posts', block: 'blocks', mover: 'movers', hub: 'movers' }[kind]][i];
    return o.kind === 'orbit' && kind === 'mover' ? [o.x + Math.cos(o.phase) * o.orbit, o.s + Math.sin(o.phase) * o.orbit] : [o.x, o.s];
  }
  const middle = (points) => [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);

  // ---- The plan. s points up the screen, so it is drawn with y = -s.
  function shade() {
    // The higher the ground, the lighter it is.
    const { slopes, humps, bowl } = level.ground;
    shading = '';
    if (!slopes.length && !humps.length && !bowl) return;
    const b = L.bounds(level), step = 0.25, wide = Math.min(300, Math.ceil((b.maxX - b.minX) / step)), tall = Math.min(300, Math.ceil((b.maxS - b.minS) / step));
    if (!(wide > 0 && tall > 0)) return;
    const heights = [];
    for (let j = 0; j < tall; j++) for (let i = 0; i < wide; i++) heights.push(height(b.minX + (i + 0.5) * step, b.maxS - (j + 0.5) * step));
    let low = Infinity, high = -Infinity;
    for (const h of heights) { low = Math.min(low, h); high = Math.max(high, h); }
    const c = document.createElement('canvas');
    c.width = wide; c.height = tall;
    const g = c.getContext('2d'), pixels = g.createImageData(wide, tall);
    heights.forEach((h, i) => {
      pixels.data.set([255, 255, 255, high - low < 0.01 ? 0 : (h - low) / (high - low) * 120], i * 4);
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
    level.areas.forEach((area, a) => out.push(`<polygon data-k="area:${a}" class="floor${isOn('area', a)}" points="${points(area.outline)}" fill="${level.colors.turf[0]}"/>`));
    out.push(shading);
    level.areas.forEach(({ outline, open }, a) => outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length], line = `x1="${p[0]}" y1="${-p[1]}" x2="${q[0]}" y2="${-q[1]}"`;
      const way = open.includes(i) ? `stroke="#fff6e6" stroke-opacity=".55" stroke-width="${2 * k}" stroke-dasharray="${5 * k}"` : `stroke="${wood}" stroke-width="${Math.max(0.2, 3 * k)}"`;
      out.push(`<line ${line} class="edge${isOn('edge', a, i)}" ${way}/><line ${line} data-k="edge:${a}:${i}" class="grab" stroke-width="${Math.max(0.25, 14 * k)}"/>`);
    }));
    level.blocks.forEach((b, i) => out.push(`<rect data-k="block::${i}" class="piece${isOn('block', undefined, i)}" x="${b.x - b.hx}" y="${-b.s - b.hs}" width="${b.hx * 2}" height="${b.hs * 2}" fill="${wood}"/>`));
    level.posts.forEach((p, i) => out.push(`<circle data-k="post::${i}" class="piece${isOn('post', undefined, i)}" cx="${p.x}" cy="${-p.s}" r="${p.radius}" fill="#38537a"/>`));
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
    if (selected?.kind === 'area') handle(`move:${selected.a}`, middle(level.areas[selected.a].outline));
    if (selected?.kind === 'mover' && level.movers[selected.i].kind === 'orbit') handle(`hub::${selected.i}`, spotOf({ kind: 'hub', i: selected.i }));
    plan.setAttribute('viewBox', `${look.x - w / 2} ${-look.s - h / 2} ${w} ${h}`);
    plan.innerHTML = out.join('');
    plan.classList.toggle('adding', !!adding);
  }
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
    const { pan, far, what, button } = drag;
    drag = null;
    if (pan && !far && button === 0) select(what);
    if (!pan && far) update();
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
    if (kind === 'tee') return show('Tee', note('Where the ball starts. Drag it on the plan.'));
    if (kind === 'cup') return show('Cup', note('Drag it on the plan. It needs half a metre of room on every side.'));
    if (kind === 'area') return show('Platform', note('Drag the round handle to move it with everything on it.'), gone('Delete platform'));
    if (kind === 'corner') return show('Corner', note('Drag it on the plan.'), gone('Remove corner'));
    if (kind === 'edge') {
      const joined = L.partner(level, a, i), open = level.areas[a].open.includes(i), box = make('input', { type: 'checkbox', checked: !open });
      box.onchange = () => { setWall(a, i, box.checked); update(); };
      return show('Edge', make('label', { className: 'check' }, box, 'Wall here'),
        note(joined ? 'Two platforms meet here. Without a wall, the ball rolls across.' : 'Without a wall, the ball can fall off here.'),
        row(button('Add a corner', () => { addCorner(a, i); update(); }), ...(joined ? [] : [button('Extend from here', () => { extend(a, i); update(); })])));
    }
    if (kind === 'post') {
      const p = level.posts[i];
      return show('Post', slider('Size', 0.1, 1.5, 0.05, p.radius, (v) => { level.posts[i].radius = v; }), gone('Delete post'));
    }
    if (kind === 'block') {
      const b = level.blocks[i];
      return show('Block', slider('Width', 0.2, 6, 0.1, round2(b.hx * 2), (v) => { level.blocks[i].hx = v / 2; }),
        slider('Length', 0.2, 6, 0.1, round2(b.hs * 2), (v) => { level.blocks[i].hs = v / 2; }), gone('Delete block'));
    }
    if (kind === 'rail') {
      const rail = level.rails[a], [x, s, y] = rail[i];
      const add = () => {
        // Halfway to the next point, or a little further on from the last one.
        const p = rail[i], q = rail[i + 1], last = rail[i - 1];
        const [nx, ns] = q ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : [p[0] + (p[0] - last[0]) / 2, p[1] + (p[1] - last[1]) / 2];
        rail.splice(i + 1, 0, [snap(nx), snap(ns), fine(q ? (p[2] + q[2]) / 2 : p[2])]);
        select({ kind: 'rail', a, i: i + 1 });
        update();
      };
      return show(`Rail, point ${i + 1} of ${rail.length}`,
        slider('Height', 0.1, 3, 0.05, round2(y - height(x, s)), (v) => { const p = level.rails[a][i]; p[2] = fine(height(p[0], p[1]) + v); }),
        note('Height is above the ground. A jump reaches 0.45. In the game, rails only show when the ball is near.'),
        row(button('Add a point', add), button('Remove point', remove, 'quiet')),
        row(button('Delete rail', () => { level.rails.splice(a, 1); selected = null; update(); }, 'quiet')));
    }
    const m = level.movers[i], own = () => level.movers[i];
    const speed = slider('Speed', m.kind === 'slide' ? 0.2 : -4, 4, 0.1, m.speed, (v) => { own().speed = v; });
    if (m.kind === 'slide') {
      const long = m.hs > m.hx || (m.hs === m.hx && m.reachS > m.reach) ? ['hs', 'reachS'] : ['hx', 'reach'];
      return show('Moving gate', slider('Width', 0.4, 4, 0.1, round2(m[long[0]] * 2), (v) => { own()[long[0]] = v / 2; }),
        slider('Travel', 0, 5, 0.1, m[long[1]], (v) => { own()[long[1]] = v; }), speed,
        row(button('Turn', () => { Object.assign(own(), { hx: m.hs, hs: m.hx, reach: m.reachS, reachS: m.reach }); update(); }), button('Delete gate', remove, 'quiet')));
    }
    if (m.kind === 'spin') return show('Spinner', slider('Width', 0.6, 6, 0.1, round2(m.hx * 2), (v) => { own().hx = v / 2; }), speed, note('Below zero, it turns the other way.'), gone('Delete spinner'));
    return show('Moon', slider('Size', 0.1, 1, 0.02, m.radius, (v) => { own().radius = v; }), speed, note('Drag the moon to change its circle. Drag the round handle to move every moon around it.'), gone('Delete moon'));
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
    $('editorHelp').textContent = trouble ?? (adding ? 'Click on the plan to put it there. Esc cancels.' : 'Drag things to move them. Drag the floor to look around, and scroll to zoom. Click a wall, corner or piece to change it.');
    $('editorHelp').classList.toggle('trouble', !!trouble);
    $('testLevel').disabled = !!trouble;
  }
  // Once a change is finished.
  function finished(sameStep = false) {
    remember(sameStep === true);
    keepDraft();
    showPicker();
  }
  function update(sameStep) {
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
  const tools = [['platform', 'Platform'], ['post', 'Post'], ['block', 'Block'], ['gate', 'Moving gate'], ['spinner', 'Spinner'], ['moon', 'Moon'], ['rail', 'Rail']]
    .map(([kind, label]) => {
      const b = button(label, () => setAdding(adding === kind ? null : kind));
      b.setAttribute('aria-pressed', false);
      $('editorTools').append(b);
      return [kind, b];
    });
  function setAdding(kind) {
    adding = kind;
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
  $('testLevel').addEventListener('click', () => { if (!L.problem(level)) play(L.toHole(level)); });
  $('closeEditor').addEventListener('click', close);

  const editor = {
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
        view.load(Golf.buildCourse(THREE, L.toHole(level)));
        builtAt = performance.now();
        cost = builtAt - now;
      }
      let marked = null;
      if (selected) {
        const [x, s] = spotOf(selected), y = height(x, s);
        Object.assign(focus, { x, y, z: -s });
        marked = { x, y: y + 1.5 + Math.sin(clock * 4) * 0.1, z: -s };
      }
      view.inspect(focus, marked);
      const [x, s] = level.tee;
      view.render({ x, y: height(x, s) + Golf.BALL_RADIUS, z: -s }, { x: 0, y: 0, z: 0, w: 1 }, dt, clock);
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
      if (e.key === 'Escape') { if (adding) setAdding(null); else select(null); }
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
