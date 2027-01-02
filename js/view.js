// Everything you see: the floating course, sky, ball, flag and aim guide.
window.Golf = window.Golf || {};

Golf.createView = function (THREE, canvas) {
  let course, level, movers = [], flag, platforms = [], screens = [], climb = 0;
  const showAll = { value: 0 };
  const R = Golf.BALL_RADIUS;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd9a08f, 30, 85);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);

  scene.add(new THREE.HemisphereLight(0xffe3cf, 0x4a4a7a, 1.7));
  const sun = new THREE.DirectionalLight(0xffdfb0, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 45 });
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
  const add = (geometry, material, x = 0, y = 0, z = 0, parent = level) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const geometryFrom = ({ positions, normals, indices }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    if (normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    else g.computeVertexNormals();
    return g;
  };

  // Sky: a dusk gradient on the inside of a big sphere.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 p; void main(){ float h = normalize(p).y;
      vec3 c = mix(vec3(0.95,0.66,0.52), vec3(0.27,0.27,0.52), smoothstep(-0.05, 0.6, h));
      c = mix(c, vec3(0.42,0.30,0.48), smoothstep(-0.05, -0.7, h));
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  scene.add(sky);

  // Small drifting islands in the distance. They stay put between holes.
  level = scene;
  const islands = [];
  let midY = 0;
  for (const [angle, y, size] of [[0.4, -3, 2.2], [1.5, -5, 3], [2.6, -2, 1.8], [3.7, -4, 2.4], [4.7, 0, 1.6], [5.6, -4, 2.2]]) {
    const island = new THREE.Group();

    add(new THREE.CylinderGeometry(size, size * 0.85, 0.35, 9), mat(0x59a98c, { flatShading: true }), 0, 0, 0, island);
    add(new THREE.ConeGeometry(size * 0.9, size * 1.5, 9), mat(0x6b5578, { flatShading: true }), 0, -0.9 * size, 0, island).rotation.x = Math.PI;
    for (let i = 0; i < 3; i++) {
      const a = i * 2.2 + angle, d = size * 0.5, h = size * (0.5 + 0.18 * i);
      add(new THREE.ConeGeometry(h * 0.35, h, 7), mat(0xe79a7a, { flatShading: true }), Math.cos(a) * d, h / 2 + 0.3, Math.sin(a) * d, island);
    }
    scene.add(island);
    islands.push({ island, y, angle });
  }

  // Soft mowing stripes for the turf.
  function stripes(colors) {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 64;
    const g = c.getContext('2d');
    colors.forEach((color, i) => { g.fillStyle = color; g.fillRect(0, i * 32, 4, 32); });
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return map;
  }

  // The last hole goes only once the new one is drawn, so its shaders are kept and
  // the level editor can rebuild a hole many times a second.
  let old = null;
  function dropOld() {
    // Turf that the new hole still uses stays on the graphics card.
    const kept = new Set(course.turfs.flatMap((t) => t.drawn ?? []));
    old?.traverse((o) => { if (!kept.has(o.geometry)) o.geometry?.dispose(); for (const m of [o.material ?? []].flat()) { m.map?.dispose(); m.dispose(); } });
    old = null;
  }

  // Build everything that belongs to one hole, replacing the last one.
  function load(next) {
    if (course) {
      dropOld();
      scene.remove(level);
      old = level;
    }
    course = next;
    level = new THREE.Group();
    scene.add(level);
    const { bounds, cup } = course;
    const midX = (bounds.minX + bounds.maxX) / 2, midZ = -(bounds.minS + bounds.maxS) / 2;
    // A course that goes up or down has its middle higher or lower too.
    midY = (course.low + course.high) / 2;
    sun.target.position.set(midX, midY, midZ);

    const reach = Math.hypot(bounds.maxX - bounds.minX, bounds.maxS - bounds.minS, course.high - course.low) / 2 + 2;
    sun.position.set(midX - 9, midY + 16, midZ + 13).sub(sun.target.position).multiplyScalar(reach / 14).add(sun.target.position);
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: reach * 4 });
    sun.shadow.camera.updateProjectionMatrix();
    // Islands ring the course, clear of it.
    islands.forEach(({ island, angle }, i) => {
      const away = reach + 5 + i % 3 * 3;
      island.position.set(midX + Math.cos(angle) * away, 0, midZ - Math.sin(angle) * away);
    });

    const wood = mat(course.colors.wood), cap = mat(0xffe2c4), stone = mat(0x54426a);
    const map = stripes(course.colors.turf), ground = { turf: mat(0xffffff, { map }), wood, cap, stone };
    // A raised platform has its own materials, so it can fade when it hides the ball.
    const looks = course.floors.map((f) => f.raised
      ? Object.fromEntries(Object.entries(ground).map(([name, m]) => { const own = m.clone(); own.transparent = true; return [name, own]; })) : ground);
    platforms = course.floors.flatMap((floor, i) => floor.raised ? [{ floor, look: Object.values(looks[i]), opacity: 1 }] : []);
    course.turfs.forEach((turf, n) => {
      if (!turf.drawn) {
        const floorGeometry = geometryFrom(turf), uv = [], at = turf.positions;
        for (let i = 0; i < at.length; i += 3) uv.push(0, (at[i + 2] + at[i]) / 2);
        floorGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        turf.drawn = [floorGeometry];
        if (turf.raised) {
          // Its underside is the same shape, lower down and facing the other way.
          const indices = [];
          for (let i = 0; i < turf.indices.length; i += 3) indices.push(turf.indices[i], turf.indices[i + 2], turf.indices[i + 1]);
          turf.drawn.push(geometryFrom({ positions: at.map((v, i) => i % 3 === 1 ? v - course.SLAB : v), indices }));
        }
      }
      const [topShape, underside] = turf.drawn;
      add(topShape, looks[n].turf).castShadow = turf.raised;
      if (underside) add(underside, looks[n].stone);
    });
    add(geometryFrom(course.cupMesh), mat(0x1d2433, { side: THREE.DoubleSide })).castShadow = false;
    const rim = add(new THREE.RingGeometry(cup.radius, cup.radius + 0.035, 40), mat(0xfff3dc), cup.x, cup.y + 0.004, -cup.s);
    rim.rotation.x = -Math.PI / 2;
    rim.castShadow = false;

    // Walls follow the ground, so one beside a slope is a strip of short pieces.
    // The strip is one shape, because hundreds of small ones are slow to draw.
    // Each piece is { from, to, bottom, top }, with the heights at its two ends. topIn is for
    // a top that is not level across, and slant makes the outside longer at the two ends.
    const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().attributes.position;
    const strip = (pieces, width) => {
      const at = new Float32Array(pieces.length * box.count * 3), g = new THREE.BufferGeometry();
      pieces.forEach(({ from, to, bottom, top, topIn = top, slant = [0, 0] }, n) => {
        for (let i = 0; i < box.count; i++) {
          const end = box.getX(i) > 0 ? 1 : 0, outside = box.getZ(i) > 0, longer = outside ? slant[end] : 0;
          at.set([end ? to + longer : from - longer, (box.getY(i) > 0 ? outside ? top : topIn : bottom)[end], box.getZ(i) * width], (n * box.count + i) * 3);
        }
      });
      g.setAttribute('position', new THREE.BufferAttribute(at, 3));
      g.computeVertexNormals();
      return g;
    };
    // Tall walls and tunnels have their own materials, so they can fade when they hide the ball.
    // hides says whether one is in the way at a point between the ball and the camera.
    screens = [];
    const ownLook = (hides, ...materials) => {
      const look = materials.map((m) => { const own = m.clone(); own.transparent = true; return own; });
      screens.push({ hides, look, opacity: 1 });
      return look;
    };
    for (const e of course.edges) {
      let { wood, cap, stone } = looks[e.floor];
      if (!e.open && e.wall > 0.6) [wood, cap] = ownLook((x, y, s) => {
        const dx = x - e.a[0], ds = s - e.a[1], along = dx * e.dir[0] + ds * e.dir[1], across = dx * e.out[0] + ds * e.out[1];
        return along > e.from && along < e.to && across > -0.05 && across < course.WALL_THICKNESS + 0.05 && y < e.ground(along) + e.wall && y > e.low - course.SLAB;
      }, wood, cap);
      const t = course.WALL_THICKNESS, yaw = Math.atan2(e.dir[1], e.dir[0]), side = (e.open ? -t : t) / 2;
      const sides = [], caps = [];
      for (let i = 1; i < e.cuts.length; i++) {
        const from = e.cuts[i - 1], to = e.cuts[i];
        const slant = [i === 1 ? e.slant[0] : 0, i === e.cuts.length - 1 ? e.slant[1] : 0];
        const sunk = e.joined ? 0.06 : 0.01; // the turf bends a little between the two sides of a lip
        const top = [from, to].map((d) => e.ground(d) + (e.open ? -sunk : e.wall));
        const topIn = e.open && course.layered ? [from, to].map((d) => e.inner(d) - sunk) : top;
        const under = top.map((h) => h - 0.06);
        const bottom = [from, to].map((d) => e.raised ? e.ground(d) - course.SLAB : -0.55);
        sides.push({ from, to, bottom, top: under, topIn: topIn.map((h) => h - 0.06), slant });
        caps.push({ from, to, bottom: topIn.map((h, n) => Math.min(h, top[n]) - 0.06), top, topIn, slant });
      }
      const x = e.a[0] + e.out[0] * side, s = e.a[1] + e.out[1] * side;
      add(strip(sides, t), e.open ? stone : wood, x, 0, -s).rotation.y = yaw;
      if (!e.joined) add(strip(caps, t), cap, x, 0, -s).rotation.y = yaw;
    }

    // Rock underneath, so the course floats.
    for (const { outline } of course.floors.flatMap((f) => f.raised ? [] : f.areas)) {
      const shape = new THREE.Shape(outline.map(([x, s]) => new THREE.Vector2(x, s)));
      const rock = add(new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.3, bevelSegments: 1 }),
        mat(0x6b5578, { flatShading: true }), 0, -1.5, 0);
      rock.rotation.x = -Math.PI / 2;
    }

    // Objects from objects.js. Parts with the same colour share a material.
    const paints = new Map();
    const paint = (color, shines) => {
      const key = `${color} ${shines}`;
      if (!paints.has(key)) paints.set(key, shines ? new THREE.MeshBasicMaterial({ color }) : mat(color));
      return paints.get(key);
    };
    for (const o of course.objects) {
      const group = new THREE.Group(), y = course.heightOf(o);
      group.position.set(o.x, y, -o.s);
      level.add(group);
      const part = (shape, color, y = 0, x = 0, z = 0) => add(shape, paint(color, false), x, y, z, group);
      const glow = (shape, color, y = 0, x = 0, z = 0) => {
        const mesh = add(shape, paint(color, true), x, y, z, group);
        mesh.castShadow = false;
        return mesh;
      };
      Golf.OBJECTS[o.kind].look({ THREE, part, glow, ...o.solid, below: course.floors[o.on ?? 0].inside(o.x, o.s) ? 0 : Math.max(0, y) + 0.7 });
    }
    const navy = mat(0x38537a);
    for (const b of course.blocks) {
      const h = course.WALL_HEIGHT, y = course.heightOf(b);
      add(new THREE.BoxGeometry(b.hx * 2, h - 0.06, b.hs * 2), wood, b.x, y + (h - 0.06) / 2, -b.s);
      add(new THREE.BoxGeometry(b.hx * 2, 0.06, b.hs * 2), cap, b.x, y + h - 0.03, -b.s);
    }
    for (const t of course.tunnels) {
      const { wall, room, roof } = Golf.TUNNEL, yaw = t.yaw * Math.PI / 180, y = course.heightOf(t), w = t.wide / 2, half = w + wall, arch = roof.call(Golf.TUNNEL, t.wide);
      const line = [[-half, -0.5], [-w, -0.5], [-w, room], [w, room], [w, -0.5], [half, -0.5], ...arch], top = arch[6][1];
      const look = ownLook((x, h, s) => {
        const dx = x - t.x, ds = s - t.s;
        return Math.abs(dx * Math.cos(yaw) + ds * Math.sin(yaw)) < half && Math.abs(ds * Math.cos(yaw) - dx * Math.sin(yaw)) < t.long / 2 && h > y && h < y + top;
      }, cap, wood);
      const shape = new THREE.ExtrudeGeometry(new THREE.Shape(line.map((p) => new THREE.Vector2(...p))), { depth: t.long, bevelEnabled: false });
      add(shape.translate(0, 0, -t.long / 2), look, t.x, y, -t.s).rotation.y = yaw;
    }
    movers = course.movers.map((m) => {
      const mesh = new THREE.Group(), h = course.MOVER_HEIGHT;
      level.add(mesh);
      if (m.radius) {
        add(new THREE.CylinderGeometry(m.radius, m.radius, h, 24), mat(0xf3ecd0, { emissive: 0x6b6040 }), 0, h / 2, 0, mesh);
        add(new THREE.SphereGeometry(m.radius, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xfff8dc, { emissive: 0x857a50 }), 0, h, 0, mesh);
      } else {
        add(new THREE.BoxGeometry(m.hx * 2, h, m.hs * 2), navy, 0, h / 2, 0, mesh);
        add(new THREE.BoxGeometry(m.hx * 2, 0.06, m.hs * 2 + 0.002), cap, 0, h, 0, mesh);
      }
      return { m, mesh };
    });

    // Rails are secret: dull, without shadows, and only there when your ball is near.
    // The level editor shows them all.
    const secret = (material) => {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.ballAt = { value: ball.position };
        shader.uniforms.showAll = showAll;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 placeAt;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nplaceAt = (modelMatrix * vec4(position, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 placeAt;\nuniform vec3 ballAt;\nuniform float showAll;')
          .replace('#include <opaque_fragment>', 'diffuseColor.a *= max(showAll, 1.0 - smoothstep(4.5, 7.5, distance(placeAt, ballAt)));\n#include <opaque_fragment>');
      };
      material.transparent = true;
      return material;
    };
    const metal = secret(mat(0x8d7f95, { roughness: 0.4 })), leg = secret(mat(0x3b3350));
    for (const rail of course.rails) {
      const r = course.RAIL_RADIUS;
      add(new THREE.TubeGeometry(rail.curve, rail.pieces, r, 8), metal, 0, -r).castShadow = false;
      for (const end of [rail.line[0], rail.line.at(-1)]) add(new THREE.SphereGeometry(r * 1.7, 12, 8), metal, end.x, end.y - r, end.z).castShadow = false;
    }
    for (const { top, yaw, x, s, feet } of course.legs) {
      for (const foot of feet) {
        const h = top - 0.03 - foot.ground;
        add(new THREE.CylinderGeometry(course.LEG_RADIUS, course.LEG_RADIUS, h, 8), leg, foot.x, foot.ground + h / 2, -foot.s).castShadow = false;
      }
      add(new THREE.BoxGeometry(0.68, 0.035, 0.05), leg, x, top - 0.045, -s).rotation.y = yaw;
    }


    flag = new THREE.Group();
    flag.position.set(cup.x, cup.y, -cup.s);
    add(new THREE.CylinderGeometry(0.022, 0.022, 2, 8), cap, 0, 0.6, 0, flag);
    const pennant = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.75, 0.22), new THREE.Vector2(0, 0.44)]);
    add(new THREE.ShapeGeometry(pennant), mat(0xffc24d, { side: THREE.DoubleSide }), 0, 1.15, 0, flag);
    level.add(flag);
  }

  // A ball with a band, so you can see it roll, and its hat. The hat stays
  // upright while the ball rolls underneath. It turns to face the way the ball
  // travels and leans back a little with speed.
  function createBall(color) {
    const skin = document.createElement('canvas');
    skin.width = 128; skin.height = 64;
    const g = skin.getContext('2d'), skinMap = new THREE.CanvasTexture(skin);
    skinMap.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 20), mat(0xffffff, { map: skinMap, roughness: 0.35 }));
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    let hat = null, facing = 0, lean = 0, opacity = 1;
    const last = new THREE.Vector3();
    const dispose = (group) => {
      scene.remove(group);
      group.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    };
    const fade = () => [mesh, hat].forEach((group) => group?.traverse((o) => {
      if (!o.material) return;
      o.material.opacity = opacity;
      if (o.material.transparent !== opacity < 1) { o.material.transparent = opacity < 1; o.material.needsUpdate = true; }
    }));
    const one = {
      mesh,
      setColor(next) {
        g.fillStyle = '#fffaf0'; g.fillRect(0, 0, 128, 64);
        g.fillStyle = next; g.fillRect(0, 28, 128, 8);
        skinMap.needsUpdate = true;
      },
      setHat(id) {
        if (hat) dispose(hat);
        hat = Golf.buildHat(THREE, id);
        hat.scale.setScalar(R);
        hat.rotation.order = 'YXZ';
        hat.visible = mesh.visible;
        scene.add(hat);
        fade();
      },
      setOpacity(next) {
        if (next === opacity) return;
        opacity = next;
        fade();
      },
      show(visible) {
        mesh.visible = visible;
        if (hat) hat.visible = visible;
      },
      // Call after moving the ball.
      wearHat(dt, tip = 0) {
        const p = mesh.position, dx = p.x - last.x, dz = p.z - last.z;
        last.copy(p);
        const speed = dt > 0 ? Math.min(13, Math.hypot(dx, dz) / dt) : 0;
        if (speed > 0.15) {
          const turn = Math.atan2(-dx, -dz) - facing;
          facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-10 * dt));
        }
        lean += (Math.min(0.45, speed * 0.05) - lean) * (1 - Math.exp(-8 * dt));
        if (!hat) return;
        hat.rotation.set(lean, facing, -tip * 0.7);
        hat.position.set(p.x + Math.sin(facing) * Math.sin(lean) * R * 0.8, p.y + Math.cos(lean) * R * 0.8, p.z + Math.cos(facing) * Math.sin(lean) * R * 0.8);
        if (hat.userData.spinner) hat.userData.spinner.rotation.y += (1.5 + speed * 5) * dt;
      },
      dispose() {
        dispose(mesh);
        if (hat) dispose(hat);
      },
    };
    one.setColor(color);
    return one;
  }
  const me = createBall(Golf.PLAYER_COLORS[0]), ball = me.mesh;
  let clock = 0;

  // ---- Friends' balls, each with a name above it.
  const friends = new Map();
  function nameTag(name, color) {
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 40px "Trebuchet MS", "Segoe UI", sans-serif';
    g.font = font;
    c.width = Math.ceil(g.measureText(name).width) + 36; c.height = 60;
    g.font = font; // resizing a canvas resets it
    g.fillStyle = 'rgba(42, 36, 68, .8)';
    g.beginPath(); g.roundRect(0, 0, c.width, c.height, 18); g.fill();
    g.fillStyle = color; g.textBaseline = 'middle';
    g.fillText(name, 18, 32);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, fog: false, sizeAttenuation: false }));
    tag.scale.set(0.034 * c.width / c.height, 0.034, 1);
    tag.center.set(0.5, 0);
    tag.renderOrder = 2;
    tag.visible = false;
    scene.add(tag);
    return tag;
  }
  function dropTag(tag) {
    scene.remove(tag);
    tag.material.map.dispose();
    tag.material.dispose();
  }
  // list holds { id, name, hat, color } for everyone but this player.
  function setFriends(list) {
    for (const [id, f] of friends) {
      if (list.some((p) => p.id === id)) continue;
      f.ball.dispose();
      dropTag(f.tag);
      friends.delete(id);
    }
    for (const p of list) {
      let f = friends.get(p.id);
      if (!f) {
        f = { ball: createBall(p.color) };
        f.ball.show(false);
        friends.set(p.id, f);
      }
      if (f.hat !== p.hat) f.ball.setHat(f.hat = p.hat);
      if (f.name !== p.name) {
        if (f.tag) dropTag(f.tag);
        f.tag = nameTag(f.name = p.name, p.color);
      }
    }
  }
  const turnA = new THREE.Quaternion(), turnB = new THREE.Quaternion();
  // at is a blend of two reports from online.js, or null to hide the ball.
  function moveFriend(id, at, dt) {
    const f = friends.get(id), visible = !!at && !at.sunk;
    f.ball.show(visible);
    f.tag.visible = false;
    if (!visible) return;
    const p = f.ball.mesh.position.set(at.a.x, at.a.y, at.a.z).lerp(f.tag.position.set(at.b.x, at.b.y, at.b.z), at.k);
    f.ball.mesh.quaternion.slerpQuaternions(turnA.copy(at.qa), turnB.copy(at.qb), at.k);
    f.ball.wearHat(dt);
    // See-through when it would cover your own ball, as on the tee.
    const near = p.distanceTo(ball.position) < 0.4;
    f.ball.setOpacity(near ? 0.3 : 1);
    f.tag.position.set(p.x, p.y + 0.42, p.z);
    f.tag.visible = !near;
  }

  // Sparks that fly off a rail.
  const SPARKS = 40, sparkAt = new Float32Array(SPARKS * 3).fill(-99), sparkGo = new Float32Array(SPARKS * 3);
  const sparkGeometry = new THREE.BufferGeometry();
  sparkGeometry.setAttribute('position', new THREE.BufferAttribute(sparkAt, 3));
  const sparks = new THREE.Points(sparkGeometry, new THREE.PointsMaterial({ color: 0xffdf8a, size: 0.05 }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  let nextSpark = 0, sparkTime = 0;
  function moveSparks(dt) {
    if (view.grinding) for (sparkTime += dt; sparkTime > 0.02; sparkTime -= 0.02) {
      const i = nextSpark++ % SPARKS * 3, p = ball.position;
      sparkAt.set([p.x, p.y - R, p.z], i);
      sparkGo.set([(Math.random() - 0.5) * 2.4, 0.6 + Math.random() * 1.6, (Math.random() - 0.5) * 2.4], i);
    }
    for (let i = 0; i < SPARKS * 3; i += 3) {
      sparkGo[i + 1] -= 9 * dt;
      for (let k = 0; k < 3; k++) sparkAt[i + k] += sparkGo[i + k] * dt;
    }
    sparkGeometry.attributes.position.needsUpdate = true;
  }

  // Aim guide: a row of dots that lengthens and reddens with power.
  const dots = [];
  for (let i = 0; i < 14; i++) {
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 14), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    dot.rotation.x = -Math.PI / 2;
    dot.visible = false;
    scene.add(dot);
    dots.push(dot);
  }
  const FACING = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3();
  const easy = new THREE.Color(0xfff6dd), hard = new THREE.Color(0xff5a45);

  const orbit = { yaw: 0, pitch: 0.55, distance: 6.5 };
  const focus = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();

  const view = { renderer, grinding: false, balance: 0, orbit, camera, load, setHat: me.setHat, setColor: me.setColor, setFriends, moveFriend };

  // The level editor shrinks the canvas to part of the window.
  view.resize = function () {
    const width = canvas.clientWidth || innerWidth, height = canvas.clientHeight || innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  // For the level editor: look at a spot instead of the ball, show every rail, and
  // point an arrow at what is selected. Call it with null to go back to the game.
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.5, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
  arrow.rotation.x = Math.PI;
  arrow.visible = false;
  scene.add(arrow);
  let lookAt = null;
  view.inspect = function (spot, marked) {
    lookAt = spot;
    showAll.value = spot ? 1 : 0;
    arrow.visible = !!marked;
    if (marked) arrow.position.set(marked.x, marked.y, marked.z);
  };

  view.snapCamera = function (p) { focus.set(p.x, p.y, p.z); };

  view.ballOnScreen = function () {
    const p = ball.position.clone().project(camera);
    return { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight };
  };

  // Where a screen point lands on the level of the ball, or null for the sky.
  view.groundPoint = function (x, y) {
    raycaster.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -ball.position.y);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  };

  view.showAim = function (aim) {
    dots.forEach((dot, i) => {
      dot.visible = !!aim && aim.power > 0 && i < 3 + Math.round(aim.power * 11);
      if (!dot.visible) return;
      const d = 0.35 + i * 0.3, x = ball.position.x + aim.x * d, z = ball.position.z + aim.z * d;
      const floor = course.floorAt(x, -z, ball.position.y + 0.3 + d * 0.3);
      dot.visible = !!floor;
      if (!floor) return;
      dot.position.set(x, floor.height(x, -z) + 0.015, z);
      const n = course.normalAt(x, -z, floor.height);
      dot.quaternion.setFromUnitVectors(FACING, UP.set(n.x, n.y, n.z));
      dot.material.color.lerpColors(easy, hard, aim.power);
      dot.material.opacity = 1 - i / 18;
    });
  };

  view.render = function (p, rotation, dt, moverTime) {
    ball.position.set(p.x, p.y, p.z);
    ball.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
    const near = Math.hypot(p.x - course.cup.x, -p.z - course.cup.s) < 1.3;
    flag.position.y += ((near ? 1.1 : 0) - flag.position.y) * (1 - Math.exp(-6 * dt));
    clock += dt;
    islands.forEach(({ island, y }, i) => { island.position.y = midY + y + Math.sin(clock * 0.4 + i * 1.7) * 0.25; });
    for (const { m, mesh } of movers) {
      const q = Golf.moverPose(m, moverTime);
      mesh.position.set(q.x, course.heightOf(m, q.x, q.s), -q.s);
      mesh.rotation.y = q.yaw;
    }
    me.wearHat(dt, view.balance);
    moveSparks(dt);

    focus.lerp(lookAt || ball.position, 1 - Math.exp(-9 * dt));
    // Look from higher up when a hill is in the way.
    let higher = 0;
    if (course.hilly && !lookAt) {
      const clear = (pitch) => {
        for (let d = 0.5; d <= orbit.distance + 0.5; d += 0.25) {
          const flat = Math.cos(pitch) * d, x = focus.x + Math.sin(orbit.yaw) * flat, s = -(focus.z + Math.cos(orbit.yaw) * flat), y = focus.y + Math.sin(pitch) * d;
          // Only hills: a platform overhead fades instead.
          for (const f of course.floors) if (f.inside(x, s)) { const h = f.height(x, s); if (y < h + 0.15 && y > h - 30 && focus.y > f.height(focus.x, -focus.z) - 0.2 && f.inside(focus.x, -focus.z)) return false; }
        }
        return true;
      };
      while (orbit.pitch + higher < 1.45 && !clear(orbit.pitch + higher)) higher += 0.05;
    }
    climb += (higher - climb) * (1 - Math.exp(-7 * dt));
    const pitch = Math.min(1.5, orbit.pitch + climb), flatDistance = Math.cos(pitch) * orbit.distance;
    camera.position.set(
      focus.x + Math.sin(orbit.yaw) * flatDistance,
      focus.y + Math.sin(pitch) * orbit.distance,
      focus.z + Math.cos(orbit.yaw) * flatDistance);
    camera.lookAt(focus);
    sky.position.copy(camera.position);
    // See through any platform between the camera and the ball.
    for (const one of platforms) {
      let hides = false;
      for (let k = 0.02; k < 1 && !hides && !lookAt; k += 0.07) {
        const x = ball.position.x + (camera.position.x - ball.position.x) * k, z = ball.position.z + (camera.position.z - ball.position.z) * k;
        const y = ball.position.y + (camera.position.y - ball.position.y) * k, top = one.floor.height(x, -z), next = y + (camera.position.y - ball.position.y) * 0.07;
        hides = one.floor.inside(x, -z) && ball.position.y < one.floor.height(ball.position.x, ball.position.z * -1) + R / 2 && next > top - course.SLAB && y < top + course.WALL_HEIGHT;
      }
      one.opacity += ((hides ? 0.25 : 1) - one.opacity) * (1 - Math.exp(-10 * dt));
      for (const m of one.look) m.opacity = one.opacity > 0.995 ? 1 : one.opacity;
    }
    for (const one of screens) {
      let hides = false;
      if (!lookAt) for (let d = 0, far = orbit.distance; d < far && !hides; d += 0.12) {
        const k = d / far, to = camera.position, from = ball.position;
        hides = one.hides(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, -(from.z + (to.z - from.z) * k));
      }
      one.opacity += ((hides ? 0.3 : 1) - one.opacity) * (1 - Math.exp(-10 * dt));
      for (const m of one.look) m.opacity = one.opacity > 0.995 ? 1 : one.opacity;
    }
    renderer.render(scene, camera);
    dropOld();
  };

  view.resize();
  addEventListener('resize', view.resize);
  return view;
};
