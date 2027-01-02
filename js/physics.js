// Ball physics. Rapier handles collisions, gravity, moving pieces and the cup.
// Rapier has no rolling resistance, so the turf's drag is applied here: a
// constant slow-down, like a real green, which makes putts stop cleanly.
window.Golf = window.Golf || {};

Golf.DEFAULT_TUNING = {
  maxSpeed: 13,      // ball speed at full power
  rollDrag: 1.7,     // how quickly the turf slows the ball
  wallBounce: 0.75,  // speed kept after hitting a wall
  gravity: 18,       // higher than 9.81 because the ball is drawn oversized
  jump: 4.2,         // upward speed of a full jump
  launch: 1.4,       // how much steeper than a ramp a fast ball leaves it
};

Golf.createSim = function (RAPIER, course, tuning) {
  const R = Golf.BALL_RADIUS, DT = 1 / 120, FLOOR_BOUNCE = 0.25;
  const { cup, heightOf } = course;
  const world = new RAPIER.World({ x: 0, y: -tuning.gravity, z: 0 });
  world.timestep = DT;

  // The turf is one flat plane, re-laid under the ball every step to match the
  // slope there. A triangle mesh would be simpler, but fast balls trip on the
  // seams between its triangles and jump off the course.
  const turf = world.createCollider(new RAPIER.ColliderDesc(new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 }))
    .setFriction(0).setRestitution(FLOOR_BOUNCE));
  // The cup is a real hole. It takes over from the turf once the ball is above it.
  const cupCollider = world.createCollider(RAPIER.ColliderDesc.trimesh(
    new Float32Array(course.cupMesh.positions), new Uint32Array(course.cupMesh.indices),
  ).setFriction(0).setRestitution(FLOOR_BOUNCE));

  const turn = (yaw) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
  const bouncy = [], slopedWalls = [];

  for (const e of course.edges) {
    // A lip sits inside an open edge, just under the turf, and is the face a
    // ball hits if it falls short. A wall sits outside its edge.
    const top = e.open ? e.under - 0.05 : e.high + e.wall;
    const bottom = e.bottom, mid = (e.from + e.to) / 2, t = course.WALL_THICKNESS / 2, side = e.open ? -t : t;
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid((e.to - e.from) / 2, (top - bottom) / 2, t)
        .setTranslation(e.a[0] + e.dir[0] * mid + e.out[0] * side, (top + bottom) / 2, -(e.a[1] + e.dir[1] * mid + e.out[1] * side))
        .setRotation(turn(Math.atan2(e.dir[1], e.dir[0])))
        .setFriction(0));
    bouncy.push(collider);
    // A wall beside a slope is one tall box, so it has no joints to catch on.
    if (e.sloped && !(course.layered && e.open)) slopedWalls.push({ e, collider });
  }
  for (const o of course.objects) {
    if (!o.solid) continue;
    const { radius, height } = o.solid;
    bouncy.push(world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, radius)
      .setTranslation(o.x, heightOf(o) + height / 2, -o.s).setFriction(0)));
  }
  for (const b of course.blocks) {
    bouncy.push(world.createCollider(RAPIER.ColliderDesc.cuboid(b.hx, course.WALL_HEIGHT / 2, b.hs)
      .setTranslation(b.x, heightOf(b) + course.WALL_HEIGHT / 2, -b.s).setFriction(0)));
  }
  for (const t of course.tunnels) {
    const { wall, room, roof } = Golf.TUNNEL, yaw = t.yaw * Math.PI / 180, y = heightOf(t), DOWN = 0.5;
    const put = (shape, across, up) => bouncy.push(world.createCollider(shape
      .setTranslation(t.x + Math.cos(yaw) * across, y + up, -(t.s + Math.sin(yaw) * across)).setRotation(turn(yaw)).setFriction(0)));
    for (const side of [-1, 1]) put(RAPIER.ColliderDesc.cuboid(wall / 2, (room + DOWN) / 2, t.long / 2), side * (t.wide + wall) / 2, (room - DOWN) / 2);
    const half = t.wide / 2 + wall, line = [...roof.call(Golf.TUNNEL, t.wide), [half, room], [-half, room]];
    put(RAPIER.ColliderDesc.convexHull(new Float32Array(line.flatMap(([x, h]) => [x, h, -t.long / 2, x, h, t.long / 2]))), 0, 0);
  }
  for (const leg of course.legs) {
    for (const foot of leg.feet) {
      const half = (leg.top - foot.ground) / 2;
      bouncy.push(world.createCollider(RAPIER.ColliderDesc.cylinder(half, course.LEG_RADIUS)
        .setTranslation(foot.x, foot.ground + half, -foot.s).setFriction(0)));
    }
  }
  const movers = course.movers.map((m) => {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const half = course.MOVER_HEIGHT / 2;
    const shape = m.radius ? RAPIER.ColliderDesc.cylinder(half, m.radius) : RAPIER.ColliderDesc.cuboid(m.hx, half, m.hs);
    bouncy.push(world.createCollider(shape.setFriction(0), body));
    return { m, body };
  });
  const moverPlace = (m, time) => {
    const p = Golf.moverPose(m, time);
    return [{ x: p.x, y: heightOf(m, p.x, p.s) + course.MOVER_HEIGHT / 2, z: -p.s }, turn(p.yaw)];
  };

  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false));
  const ballCollider = world.createCollider(
    RAPIER.ColliderDesc.ball(R).setFriction(0).setRestitution(0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max), body);

  const zero = { x: 0, y: 0, z: 0 };
  const sim = {
    DT, body, tuning,
    state: 'rest',            // rest | moving | sunk
    strokes: 0,
    time: 0,                  // drives the moving pieces
    grounded: true,
    grinding: false,
    lean: 0,                  // the player's balance keys on a rail: -1, 0 or 1
    balance: 0,               // -1..1 on a rail. The ball falls off at either end
    balanceSpeed: 0,
    position: { ...zero },
    previous: { ...zero },
    events: [],
    others: [],
  };
  let knocked = false;
  let safe, slowTime = 0, movingTime = 0, jumpWanted = 0, jumpRest = 0;
  // Letting go early cuts a jump short. rising is the time since it began, or null.
  const SHORTEST_JUMP = 0.03, CUT_SPEED = 0.6;
  let held = false, rising = null;
  // The turf can't slow a ball in the air, so a jump would save speed, and jumping over
  // and over would keep the ball going forever. Landing takes that speed back, and a
  // little more, because the ball flew at full speed until then.
  const SETTLED = 0.1, LANDING_DRAG = 1.25;
  let airTime = null, landed = 0;
  let normal = { x: 0, y: 1, z: 0 }, floor = course.floors[0];
  let grind = null, railRest = 0, lastRide = { time: -9, balance: 0 };

  function layGround() {
    const { x, y, z } = sim.position, s = -z, inside = course.floorAt(x, s, y);
    floor = inside || floor;
    const ground = floor.height(x, s), d = Math.hypot(x - cup.x, s - cup.s);
    // A ball on a platform below the cup is not at the cup.
    const overCup = (!course.layered || y > cup.y - cup.depth - R) && (d < cup.radius || (y < cup.y + R / 2 && d < cup.radius + R));
    const onTurf = !overCup && inside && y > ground - R / 3;
    cupCollider.setEnabled(overCup);
    turf.setEnabled(onTurf);
    // Let a high jump pass over a tall box where the wall you see is lower.
    const overWall = !inside || y - R / 3 > ground + course.WALL_HEIGHT;
    for (const { e, collider } of slopedWalls) {
      if (!course.layered) { collider.setEnabled(!overWall); continue; }
      // With platforms over each other, a box counts only where you see the wall:
      // not above it, and not below the underside of a ramp.
      const wall = e.ground(Math.min(e.length, Math.max(0, (x - e.a[0]) * e.dir[0] + (s - e.a[1]) * e.dir[1])));
      collider.setEnabled(y - R / 3 <= wall + e.wall && (!e.raised || y + R >= wall - course.SLAB));
    }
    if (!onTurf) return false;
    normal = course.normalAt(x, s, floor.height);
    const length = Math.hypot(normal.z, normal.x, 1 + normal.y);
    turf.setTranslation({ x, y: ground, z });
    turf.setRotation({ x: normal.z / length, y: 0, z: -normal.x / length, w: (1 + normal.y) / length });
    return true;
  }

  // A raised platform stops a ball that jumps up, or rolls too far, underneath it.
  function bumpHead(from, p, v) {
    for (const f of course.floors) {
      if (!f.raised || !f.inside(p.x, -p.z)) continue;
      const roof = f.height(p.x, -p.z) - course.SLAB;
      if (p.y + R <= roof || from.y + R > f.height(from.x, -from.z) - course.SLAB + 0.02) continue;
      const below = course.floorAt(p.x, -p.z, p.y);
      if (below && roof - below.height(p.x, -p.z) < 2 * R + 0.01) {
        // No room left under a ramp: bounce back the way it came.
        const n = course.normalAt(p.x, -p.z, f.height), flat = Math.hypot(n.x, n.z) || 1, into = (v.x * n.x + v.z * n.z) / flat;
        const push = into > 0 ? (1 + tuning.wallBounce) * into / flat : 0;
        v = { x: v.x - n.x * push, y: Math.min(0, v.y), z: v.z - n.z * push };
        p = { ...from };
      } else {
        p = { x: p.x, y: roof - R, z: p.z };
        v = { x: v.x, y: Math.min(v.y, -0.3 * Math.abs(v.y)), z: v.z };
      }
      body.setTranslation(p, true);
      body.setLinvel(v, true);
    }
    return [p, v];
  }

  function place(p) {
    body.setTranslation(p, true);
    body.setLinvel(zero, true);
    body.setAngvel(zero, true);
    body.setLinearDamping(0);
    sim.position = { ...p };
    sim.previous = { ...p };
    slowTime = movingTime = jumpWanted = railRest = 0;
    rising = airTime = null;
    steep = 0;
    knocked = false;
    met.clear();
    leaveRail();
    sim.grounded = true;
    sim.state = 'rest';
  }

  sim.applyTuning = function () {
    world.gravity = { x: 0, y: -tuning.gravity, z: 0 };
    bouncy.forEach((c) => c.setRestitution(tuning.wallBounce));
  };

  // Put the ball at a plan position; the tests use this as well.
  sim.placeAt = function (x, s, y = course.floorAt(x, s, Infinity)?.height(x, s) ?? course.height(x, s)) {
    safe = { x, y: y + R, z: -s };
    place(safe);
  };

  // Starts a ball in the middle of a move.
  sim.toss = function (p, v) {
    safe = { ...p };
    place(p);
    sim.events.length = 0;
    sim.strokes = 1;
    sim.state = 'moving';
    body.setLinvel(v, true);
  };

  // Put the moving pieces where they belong at a given time.
  sim.setTime = function (time) {
    sim.time = time;
    for (const { m, body: b } of movers) {
      const [p, q] = moverPlace(m, time);
      b.setTranslation(p, true);
      b.setRotation(q, true);
    }
  };

  sim.reset = function () {
    sim.strokes = 0;
    sim.events.length = 0;
    sim.setTime(0);
    sim.placeAt(course.tee.x, course.tee.s, course.tee.y);
  };

  // dirX/dirZ is a unit vector on the ground, power is 0..1.
  sim.putt = function (dirX, dirZ, power) {
    if (sim.state !== 'rest') return false;
    const speed = tuning.maxSpeed * Math.min(1, Math.max(0, power));
    safe = { ...sim.position };
    body.setLinvel({ x: dirX * speed, y: 0, z: dirZ * speed }, true);
    sim.strokes++;
    knocked = false;
    sim.state = 'moving';
    slowTime = movingTime = 0;
    sim.events.push({ type: 'putt', strength: power });
    return true;
  };

  // Jumping is free. A press just before landing still counts.
  // It goes to full height unless endJump is called on the way up.
  sim.jump = function () { if (sim.state !== 'sunk') { jumpWanted = 0.12; held = true; } };
  sim.endJump = function () { held = false; };

  function rise() {
    if (rising === null) return;
    const v = body.linvel();
    rising += DT;
    if (grind || v.y <= CUT_SPEED) rising = null;
    else if (!held && rising > SHORTEST_JUMP) {
      body.setLinvel({ x: v.x, y: CUT_SPEED, z: v.z }, true);
      rising = null;
    }
  }

  function tryJump() {
    jumpRest = Math.max(0, jumpRest - DT);
    if (jumpWanted <= 0) return;
    jumpWanted -= DT;
    if (!(sim.grounded || grind) || jumpRest > 0) return;
    const v = body.linvel();
    if (grind) endGrind(0.15);
    body.setLinvel({ x: v.x, y: Math.max(0, v.y) + tuning.jump, z: v.z }, true);
    jumpWanted = slowTime = 0;
    jumpRest = 0.2;
    rising = 0;
    airTime ??= 0;
    landed = 0;
    if (sim.state === 'rest') movingTime = 0;
    sim.state = 'moving';
    sim.events.push({ type: 'jump' });
  }

  // ---- Rails. A ball that drops onto a rail locks to it and slides along.
  // Rails aren't colliders: a real ball would wobble off such a thin bar.
  // It also tips, faster the further it has tipped, and the player holds it up.
  const TIPPING = 5, LEANING = 8, WOBBLE = 1, THROW = 0.06, STEADY = 1;
  const CATCH_SIDE = 0.28, CATCH_HEIGHT = 0.12, RAIL_DRAG = 0.3;
  function leaveRail() {
    grind = null;
    sim.grinding = false;
    sim.balance = sim.balanceSpeed = 0;
    ballCollider.setCollisionGroups(0xffffffff);
  }
  function endGrind(rest, fell = false) {
    sim.events.push({ type: 'grindEnd', distance: grind.distance, fell });
    lastRide = { time: sim.time, balance: sim.balance };
    leaveRail();
    railRest = rest;
  }
  // The point and direction at a distance along a rail.
  function railAt(rail, u) {
    let i = Math.min(rail.pieces - 1, Math.max(0, Math.floor(u / rail.length * rail.pieces)));
    while (i > 0 && rail.ends[i] > u) i--;
    while (i < rail.pieces - 1 && rail.ends[i + 1] < u) i++;
    const a = rail.line[i], b = rail.line[i + 1], length = rail.ends[i + 1] - rail.ends[i], k = (u - rail.ends[i]) / length;
    return {
      x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + R, z: a.z + (b.z - a.z) * k,
      dir: { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length },
    };
  }
  function tryCatch(p, v) {
    const flat = Math.hypot(v.x, v.z);
    if (flat < 0.5) return;
    for (const rail of course.rails) {
      let best = Infinity, near = 0;
      rail.line.forEach((q, i) => {
        const d = (p.x - q.x) ** 2 + (p.y - R - q.y) ** 2 + (p.z - q.z) ** 2;
        if (d < best) { best = d; near = i; }
      });
      if (best > 0.15) continue;
      const q = rail.line[near], dir = railAt(rail, rail.ends[near]).dir;
      let u = rail.ends[near] + (p.x - q.x) * dir.x + (p.y - R - q.y) * dir.y + (p.z - q.z) * dir.z;
      if (u < 0 || u > rail.length) continue;
      const on = railAt(rail, u), along = (v.x * dir.x + v.z * dir.z) / Math.hypot(dir.x, dir.z);
      const falling = v.y - along * dir.y / Math.hypot(dir.x, dir.z);
      // Only when coming down on it, and roughly in line with it.
      if (falling > 0.5 || Math.abs(along) < flat * 0.5) continue;
      if (Math.hypot(p.x - on.x, p.z - on.z) > CATCH_SIDE || Math.abs(p.y - on.y) > CATCH_HEIGHT) continue;
      grind = { rail, u, speed: Math.sign(along) * flat, distance: 0, off: { x: p.x - on.x, y: p.y - on.y, z: p.z - on.z } };
      sim.grinding = true;
      // Landing off-centre starts you tipping. A quick hop doesn't reset a bad balance.
      const side = ((p.z - on.z) * dir.x - (p.x - on.x) * dir.z) * Math.sign(along);
      const fresh = (side < 0 ? -1 : 1) * (0.1 + 0.15 * Math.min(1, Math.abs(side) / CATCH_SIDE));
      const since = sim.time - lastRide.time;
      sim.balance = since >= 0 && since < 1 && Math.abs(lastRide.balance) > 0.25 ? lastRide.balance * 0.8 : fresh;
      sim.balanceSpeed = 0;
      ballCollider.setCollisionGroups(0);
      airTime = null;
      sim.events.push({ type: 'grind' });
      return;
    }
  }
  function ride() {
    const { rail } = grind, slope = railAt(rail, grind.u).dir.y;
    grind.speed -= tuning.gravity * slope * DT;
    grind.speed -= Math.sign(grind.speed) * Math.min(Math.abs(grind.speed), RAIL_DRAG * DT);
    grind.u += grind.speed * DT;
    grind.distance += Math.abs(grind.speed) * DT;
    movingTime += DT;
    // Bends throw the ball outward, and harder the faster it goes.
    const back = railAt(rail, Math.max(0, grind.u - 0.2)).dir, ahead = railAt(rail, Math.min(rail.length, grind.u + 0.2)).dir;
    const bend = (ahead.x * back.z - ahead.z * back.x) / 0.4 * grind.speed * Math.abs(grind.speed);
    const wobble = Math.sin(grind.distance * 0.9 + sim.strokes) + 0.7 * Math.sin(sim.time * 3.1);
    sim.balanceSpeed += (TIPPING * sim.balance + LEANING * sim.lean + WOBBLE * wobble + THROW * bend - STEADY * sim.balanceSpeed) * DT;
    sim.balance += sim.balanceSpeed * DT;
    const at = railAt(rail, Math.min(rail.length, Math.max(0, grind.u))), { dir } = at;
    // Ease onto the middle of the rail after landing beside it.
    for (const axis of ['x', 'y', 'z']) grind.off[axis] *= 0.92;
    // Unit vector to the rider's right, for the way the ball is travelling.
    const way = (Math.sign(grind.speed) || 1) / Math.hypot(dir.x, dir.z), right = { x: -dir.z * way, z: dir.x * way };
    const shift = sim.balance * 0.05;
    sim.position = { x: at.x + grind.off.x + right.x * shift, y: at.y + grind.off.y, z: at.z + grind.off.z + right.z * shift };
    sim.grounded = false;
    body.setTranslation(sim.position, true);
    body.setLinvel({ x: dir.x * grind.speed, y: dir.y * grind.speed, z: dir.z * grind.speed }, true);
    body.setAngvel(zero, true);
    if (sim.others.length) hitOthers();
    if (grind.u <= 0 || grind.u >= rail.length) return endGrind(0.25);
    const stalled = Math.abs(grind.speed) < 0.05 && Math.abs(slope) < 0.05;
    if (Math.abs(sim.balance) >= 1 || stalled || movingTime > 30) {
      // Topple off to the side the ball is leaning.
      const side = sim.balance < 0 ? -1.3 : 1.3, keep = grind.speed * 0.8;
      body.setLinvel({ x: dir.x * keep + right.x * side, y: 0, z: dir.z * keep + right.z * side }, true);
      endGrind(0.4, true);
    }
  }

  // ---- Ramps. They round off at the top, so a ball would leave them nearly flat. A fast
  // one leaves at the steepest angle it climbed, and more. It only turns upward, so it
  // gains no speed. steep is the slope it climbed in the last moments, and when.
  const MEMORY = 0.4, STEEPEST = 70 * Math.PI / 180;
  let steep = 0, steepAt = 0;
  const fade = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));
  // The ball's new velocity if it launches now, or null.
  function launch(p, v, wasGrounded) {
    const flat = Math.hypot(v.x, v.z);
    if (airTime !== null || flat < 0.5) { steep = 0; return null; }
    if (sim.grounded) {
      const slope = -(normal.x * v.x + normal.z * v.z) / (normal.y * flat);
      if (slope >= steep || sim.time - steepAt > MEMORY || sim.time < steepAt) { steep = Math.max(0, slope); steepAt = sim.time; return null; }
      if (slope > steep * 0.6) return null; // not at the top yet
    } else if (!wasGrounded || v.y <= 0 || !steep || sim.time - steepAt > MEMORY) return null;
    const speed = Math.hypot(flat, v.y), now = Math.atan2(v.y, flat), ramp = Math.atan(steep);
    // Soft putts and gentle slopes keep the ball on the turf.
    const strength = fade(speed * Math.sin(ramp), 1.5, 3.5) * fade(steep, 0.2, 0.35);
    const most = (Math.min(STEEPEST, ramp * tuning.launch) - now) * strength;
    if (most <= 0) return null;
    // Halfway up, a steep launch could come down before the top. Take the steepest that gets there.
    for (let k = 1; k > 0.1; k -= 0.2) {
      const angle = now + most * k, along = Math.cos(angle) * speed, up = Math.sin(angle) * speed, x = v.x / flat * along, z = v.z / flat * along;
      if (!clears(p, x, up, z)) continue;
      steep = 0;
      return { x, y: up, z };
    }
    return null;
  }
  function clears(p, x, up, z) {
    let last = p.y - R;
    for (let t = 0.02; t < 1; t += 0.02) {
      const at = { x: p.x + x * t, y: p.y + up * t - tuning.gravity * t * t / 2, z: p.z + z * t };
      const under = course.floorAt(at.x, -at.z, at.y + 1);
      if (!under) return true;
      const ground = under.height(at.x, -at.z);
      if (at.y - R < ground - 0.03) return false;
      if (ground - last < steep * 0.3 * Math.hypot(x, z) * 0.02) return true;
      last = ground;
    }
    return true;
  }

  // ---- Friends' balls. Every player moves only their own ball, so the faster ball of a pair
  // works out the hit and the other one gets its share of it through knock().
  // others: [{ id, p, v }], where the friends' balls are and how fast they go.
  const BALL_BOUNCE = 0.9, AGAIN = 0.6;
  // For each friend: whether the balls have been apart, because balls that start on the
  // same spot must roll free first, and when they last hit.
  const met = new Map();
  const meeting = (id) => { if (!met.has(id)) met.set(id, { apart: false, at: -9, struck: false }); return met.get(id); };
  function hitOthers() {
    for (const o of sim.others) {
      const was = { ...o.p }, p = body.translation(), v = body.linvel(), pair = meeting(o.id);
      for (const axis of ['x', 'y', 'z']) o.p[axis] += o.v[axis] * DT;
      const a = { x: sim.previous.x - was.x, y: sim.previous.y - was.y, z: sim.previous.z - was.z };
      const b = { x: p.x - o.p.x, y: p.y - o.p.y, z: p.z - o.p.z };
      const from = Math.hypot(a.x, a.y, a.z), to = Math.hypot(b.x, b.y, b.z);
      if (from < R) pair.apart = false;
      if (!pair.apart) { pair.apart = to > 2 * R + 0.03; continue; }
      // The moment in this step when they touch.
      const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const A = d.x ** 2 + d.y ** 2 + d.z ** 2, B = a.x * d.x + a.y * d.y + a.z * d.z, C = from ** 2 - 4 * R * R, root = B * B - A * C;
      if (B >= 0 || root < 0) continue;
      const t = C <= 0 ? 0 : (-B - Math.sqrt(root)) / A;
      if (t > 1) continue;
      let n = { x: a.x + d.x * t, y: a.y + d.y * t, z: a.z + d.z * t };
      if (Math.abs(n.y) < 0.05) n.y = 0; // side by side on the turf
      const size = Math.hypot(n.x, n.y, n.z);
      n = { x: n.x / size, y: n.y / size, z: n.z / size };
      const closing = -((v.x - o.v.x) * n.x + (v.y - o.v.y) * n.y + (v.z - o.v.z) * n.z);
      if (closing < 0.02) continue;
      const since = sim.time - pair.at, again = since >= 0 && since < AGAIN;
      if (!again && Math.hypot(v.x, v.y, v.z) < Math.hypot(o.v.x, o.v.y, o.v.z)) continue; // theirs to work out
      if (again && grind) continue; // the friend is already off the rail
      // Until news of the friend's ball rolling away arrives, it is just something in the way.
      const share = again ? closing : (1 + BALL_BOUNCE) / 2 * closing;
      const at = { x: sim.previous.x + (p.x - sim.previous.x) * t, y: sim.previous.y + (p.y - sim.previous.y) * t, z: sim.previous.z + (p.z - sim.previous.z) * t };
      if (grind) {
        // The one who hits stays on the rail, with the speed it has left and a wobble.
        const { dir } = railAt(grind.rail, grind.u);
        grind.speed += (n.x * dir.x + n.y * dir.y + n.z * dir.z) * share;
        sim.balanceSpeed += (sim.balance < 0 ? -1 : 1) * Math.min(1, closing / 6);
      } else {
        body.setTranslation(at, true);
        body.setLinvel({ x: v.x + n.x * share, y: v.y + n.y * share, z: v.z + n.z * share }, true);
        sim.position = at;
      }
      if (again) continue;
      Object.assign(pair, { at: sim.time, struck: true });
      const push = { x: -n.x * share, y: -n.y * share, z: -n.z * share };
      o.v = { x: o.v.x + push.x, y: o.v.y + push.y, z: o.v.z + push.z };
      sim.events.push({ type: 'bump', id: o.id, push, strength: Math.min(1, closing / 8), time: sim.time, from: { ...o.p }, speed: { ...o.v } });
    }
  }
  // A friend's ball hit this one. Returns false if that doesn't count.
  sim.knock = function (id, push) {
    const pair = meeting(id), since = sim.time - pair.at;
    if (sim.state === 'sunk' || !sim.strokes) return false;
    if (pair.struck && since >= 0 && since < AGAIN) return false; // both saw the same hit
    Object.assign(pair, { apart: true, at: sim.time, struck: false });
    if (sim.state === 'rest') { safe = { ...sim.position }; movingTime = 0; }
    const v = { ...body.linvel() }, rail = !!grind;
    if (grind) {
      // Off it goes, to the side it was leaning or was pushed to.
      const { dir } = railAt(grind.rail, grind.u), flat = Math.hypot(dir.x, dir.z), way = Math.sign(grind.speed) || 1;
      const right = { x: -dir.z / flat * way, z: dir.x / flat * way }, pushed = push.x * right.x + push.z * right.z;
      const side = Math.abs(pushed) > 1.3 ? 0 : (Math.abs(pushed) > 0.2 ? pushed : sim.balance) < 0 ? -1.3 : 1.3;
      v.x += right.x * side;
      v.z += right.z * side;
      endGrind(0.4);
    }
    body.setLinvel({ x: v.x + push.x, y: sim.grounded ? Math.max(v.y, v.y + push.y) : v.y + push.y, z: v.z + push.z }, true);
    slowTime = 0;
    knocked = true;
    sim.state = 'moving';
    sim.events.push({ type: 'bumped', id, rail, strength: Math.min(1, Math.hypot(push.x, push.y, push.z) / 8) });
    return true;
  };

  // Being knocked off the course by a friend costs nothing.
  function outOfBounds() {
    const free = knocked;
    if (!free) sim.strokes++;
    place(safe);
    sim.events.push({ type: 'out', free });
  }

  sim.step = function () {
    sim.previous = sim.position;
    sim.time += DT;
    rise();
    tryJump();
    if (sim.state === 'rest' && !movers.length) return;

    for (const { m, body: b } of movers) {
      const [p, q] = moverPlace(m, sim.time);
      b.setNextKinematicTranslation(p);
      b.setNextKinematicRotation(q);
    }
    if (grind) {
      world.step();
      return ride();
    }
    railRest = Math.max(0, railRest - DT);
    const before = body.linvel();
    const onTurf = layGround();
    world.step();
    let p = body.translation(), v = body.linvel();
    if (course.layered && sim.state !== 'sunk' && !cupCollider.isEnabled()) [p, v] = bumpHead(sim.position, p, v);

    // After a long fall the ball moves further in one step than its own size, and
    // can pass right through the turf. Put it back on top, with the usual bounce.
    if (onTurf && sim.state !== 'sunk') {
      const top = floor.height(p.x, -p.z);
      if (p.y < top - R / 3 && floor.inside(p.x, -p.z)) {
        const n = course.normalAt(p.x, -p.z, floor.height), into = Math.min(0, before.x * n.x + before.y * n.y + before.z * n.z) * (1 + FLOOR_BOUNCE);
        p = { x: p.x, y: top + R, z: p.z };
        v = { x: before.x - n.x * into, y: before.y - n.y * into, z: before.z - n.z * into };
        body.setTranslation(p, true);
        body.setLinvel(v, true);
      }
    }

    if (sim.state === 'rest') {
      // Hold still unless a moving piece gave the ball a shove.
      if (Math.hypot(v.x, v.z) < 0.05) {
        body.setTranslation(sim.position, true);
        body.setLinvel(zero, true);
        return;
      }
      sim.state = 'moving';
      slowTime = movingTime = 0;
    }
    sim.position = { x: p.x, y: p.y, z: p.z };
    movingTime += DT;

    const knock = Math.hypot(v.x - before.x, v.z - before.z);
    if (knock > 0.8) sim.events.push({ type: 'knock', strength: Math.min(1, knock / 14) });
    if (sim.state === 'sunk') return;
    if (sim.others.length) {
      hitOthers();
      p = body.translation();
      v = body.linvel();
    }

    const s = -p.z;
    const gap = (p.y - floor.height(p.x, s)) * normal.y - R;
    const wasGrounded = sim.grounded, grounded = sim.grounded = onTurf && gap < 0.02;
    if (grounded && airTime !== null) {
      const flat = Math.hypot(v.x, v.z), keep = Math.max(0, 1 - tuning.rollDrag * LANDING_DRAG * airTime / (flat || 1));
      v = { x: v.x * keep, y: v.y, z: v.z * keep };
      // The small bounces after a landing still belong to the jump.
      airTime = 0;
      landed += DT;
      if (landed > SETTLED) airTime = null;
    }
    let speed = Math.hypot(v.x, v.y, v.z);
    if (grounded) {
      const drop = tuning.rollDrag * DT;
      const keep = speed > drop ? (speed - drop) / speed : 0;
      const nv = { x: v.x * keep, y: v.y * keep, z: v.z * keep };
      body.setLinvel(nv, true);
      speed *= keep;
      // Turn the ball to match its travel, so it visibly rolls.
      const n = normal;
      body.setAngvel({
        x: (n.y * nv.z - n.z * nv.y) / R,
        y: (n.z * nv.x - n.x * nv.z) / R,
        z: (n.x * nv.y - n.y * nv.x) / R,
      }, true);
    } else if (airTime !== null) airTime += DT;
    const off = launch(p, body.linvel(), wasGrounded);
    if (off) {
      body.setLinvel(off, true);
      sim.grounded = false;
      sim.events.push({ type: 'launch' });
    }

    if (p.y < cup.y - R && p.y > cup.y - 1 && cupCollider.isEnabled() && Math.hypot(p.x - cup.x, s - cup.s) < cup.radius) {
      sim.state = 'sunk';
      body.setLinearDamping(4);
      sim.events.push({ type: 'sunk' });
      return;
    }
    if (p.y < course.lost) return outOfBounds();
    if (!grounded && railRest === 0) {
      tryCatch(p, v);
      if (grind) return;
    }

    slowTime = speed < 0.03 ? slowTime + DT : 0;
    if (slowTime > (grounded ? 0.15 : 0.6) || movingTime > 30) {
      if (!course.inside(p.x, s)) return outOfBounds();
      body.setLinvel(zero, true);
      body.setAngvel(zero, true);
      sim.state = 'rest';
      sim.events.push({ type: 'rest' });
    }
  };

  sim.free = () => world.free();
  sim.applyTuning();
  sim.reset();
  return sim;
};
