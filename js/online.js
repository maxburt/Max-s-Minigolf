// Online play. One player hosts a room and friends join with its code. Browsers
// talk to each other directly (WebRTC), and the free PeerJS service introduces
// them. When a direct connection isn't possible, relay.js passes everything on.
//
// Every player simulates their own ball and sends where it is. The host keeps
// the list of players, picks the hole, and passes everything along. A hole can also be
// a level from the host's editor, which is sent to everyone as data.
window.Golf = window.Golf || {};

Golf.PLAYER_COLORS = ['#ef6a5a', '#4aa3df', '#59c08a', '#ffc93c', '#b07be0', '#ff9a3d', '#f08cc0', '#5fd0d6'];

Golf.createOnline = function (on) {
  const LIBRARY = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
  const INTEGRITY = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
  const PREFIX = 'maxs-minigolf-', LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', CODE_LENGTH = 6;
  const MAX_PLAYERS = Golf.PLAYER_COLORS.length;
  const SILENCE = 15000;   // drop a player after this long without a word
  const DELAY = 150;       // friends are drawn this far in the past, so they move smoothly
  const RELAY_DELAY = 450; // the same when someone comes in through the relay, which is slower
  const DIRECT_TIME = 5000; // how long a direct connection may take before the relay is tried too

  // Players need the same holes and physics, or balls would roll through walls.
  const version = (() => {
    // Browsers disagree on the last digits of sines and cosines, so round them off.
    const holes = JSON.stringify(Golf.HOLES, (key, v) => typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
    const heights = Golf.HOLES.map((h) => String(h.height)).join();
    const solids = JSON.stringify(Object.entries(Golf.OBJECTS).map(([kind, o]) => [kind, o.solid]));
    const text = ('4' + holes + heights + solids + Golf.groundOf + Golf.createLevels + Golf.buildCourse + Golf.createSim).replace(/\s+/g, '');
    let hash = 5381;
    for (let i = 0; i < text.length; i++) hash = (hash * 33 ^ text.charCodeAt(i)) >>> 0;
    return hash.toString(36);
  })();

  let session = null;      // everything about the current room
  let mine = {};           // what the others see about this player

  // ---- Checks on what arrives from other computers
  const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  function cleanMe(m) {
    return {
      name: (typeof m?.name === 'string' && m.name.trim().slice(0, 14)) || 'Player',
      hat: Golf.HATS.some(([id]) => id === m?.hat) ? m.hat : 'none',
      strokes: whole(m?.strokes, 999) ? m.strokes : 0,
      done: m?.done === true,
      scores: Golf.HOLES.map((_, i) => whole(m?.scores?.[i], 999) && m.scores[i] > 0 ? m.scores[i] : null),
    };
  }
  const cleanBall = (b) => Array.isArray(b) && b.length === 9 && b.every(Number.isFinite) ? b : null;
  const cleanPush = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) && Math.hypot(...p) < 60 ? { x: p[0], y: p[1], z: p[2] } : null;
  const cleanChat = (text) => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  function cleanRoom(r) {
    if (!whole(r?.hole, Golf.HOLES.length - 1) || !whole(r.serial, 1e6) || !whole(r.round, 1e6) || !Number.isFinite(r.startedAt)) return null;
    const tuning = {};
    for (const key in Golf.DEFAULT_TUNING) {
      const v = r.tuning?.[key];
      tuning[key] = Number.isFinite(v) && v > 0 && v <= 40 ? v : Golf.DEFAULT_TUNING[key];
    }
    // A level from someone else gets the same checks as one from a file.
    const level = r.level ? Golf.levels.clean(r.level) : null;
    if (r.level && (!level || Golf.levels.problem(level))) return null;
    return { hole: r.hole, level, serial: r.serial, round: r.round, startedAt: r.startedAt, tuning };
  }

  const online = {
    version,
    get active() { return !!session?.ready; },
    get busy() { return !!session && !session.ready; },
    get isHost() { return !!session?.isHost; },
    get code() { return session?.code; },
    get id() { return session?.id; },
    get room() { return session?.room; },
    get players() { return session ? session.players : []; },
    get me() { return session?.players.find((p) => p.id === session.id); },
  };

  // The host's clock in milliseconds, shared by everyone in the room.
  // A better estimate is taken over bit by bit, or friends' balls would jerk.
  online.now = function () {
    const s = session, now = performance.now();
    if (!s) return now;
    const off = (s.goal ?? s.offset) - s.offset, step = (now - (s.turnedAt ?? now)) * 0.02;
    s.offset += Math.abs(off) > 250 ? off : Math.max(-step, Math.min(step, off));
    s.turnedAt = now;
    return now + s.offset;
  };
  // Seconds since this hole started. It drives the moving pieces.
  online.holeTime = () => Math.max(0, (online.now() - session.room.startedAt) / 1000);

  // ---- Connecting
  let library;
  function loadLibrary() {
    library ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      Object.assign(script, { src: LIBRARY, integrity: INTEGRITY, crossOrigin: 'anonymous' });
      script.onload = () => resolve(window.Peer);
      script.onerror = () => { library = null; script.remove(); reject(new Error('library')); };
      document.head.append(script);
    });
    return library;
  }
  // One message can hold about 16 kB, and a level can be bigger, so it goes in parts.
  const PART = 4000, MAX_PARTS = 200;
  const send = (conn, message) => {
    if (!conn?.open) return;
    if (!message.room?.level) return conn.send(message);
    const text = JSON.stringify(message), of = Math.ceil(text.length / PART);
    for (let i = 0; i < of; i++) conn.send({ t: 'part', i, of, text: text.slice(i * PART, (i + 1) * PART) });
  };
  online.fits = (level) => JSON.stringify(level).length < PART * (MAX_PARTS - 10);
  const broadcast = (s, message, except) => s.guests.forEach((g) => { if (g !== except && g.id !== undefined) send(g.conn, message); });

  function begin(isHost, code) {
    online.leave();
    const s = session = { isHost, code, ready: false, offset: 0, players: [], guests: new Set(), balls: new Map(), nextId: 1, timers: [] };
    return s;
  }
  function end(s, reason) {
    if (s !== session) return;
    session = null;
    s.timers.forEach(clearInterval);
    clearTimeout(s.patience);
    clearTimeout(s.detour);
    s.peer?.destroy();
    s.relay?.close();
    on.end(reason, s.ready);
  }
  function every(s, ms, task) { s.timers.push(setInterval(task, ms)); }
  // A computer that slept would wrongly find everybody silent, so start over then.
  function watchSilence(s, check) {
    let last = performance.now();
    every(s, 2000, () => {
      const now = performance.now(), slept = now - last > 8000;
      last = now;
      check(now, slept);
    });
  }

  online.leave = function () {
    const s = session;
    if (!s) return;
    session = null;
    s.timers.forEach(clearInterval);
    clearTimeout(s.patience);
    clearTimeout(s.detour);
    if (s.isHost) broadcast(s, { t: 'bye' });
    else send(s.conn, { t: 'bye' });
    // Give the goodbye a moment to go out.
    setTimeout(() => { s.peer?.destroy(); s.relay?.close(); }, 300);
  };
  addEventListener('pagehide', () => online.leave());

  function setPlayers(s, players) {
    s.players = players;
    for (const id of s.balls.keys()) if (!players.some((p) => p.id === id)) s.balls.delete(id);
    on.players();
  }
  function setRoom(s, room) {
    s.room = room;
    s.balls.clear();
  }

  // ---- Hosting
  online.host = async function (room, retry = 0) {
    const pick = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
    const s = begin(true, Array.from(pick, (n) => LETTERS[n % LETTERS.length]).join(''));
    let Peer;
    try { Peer = await loadLibrary(); } catch { return end(s, 'Could not load the online part of the game. Check your internet connection.'); }
    if (s !== session) return;
    s.peer = new Peer(PREFIX + s.code, { secure: true });
    s.patience = setTimeout(() => end(s, 'The online service did not answer. Try again in a minute.'), 20000);
    s.peer.on('open', () => {
      if (s !== session || s.ready) return;
      clearTimeout(s.patience);
      s.id = 0;
      s.ready = true;
      s.room = { ...room, serial: 1, round: 1, startedAt: performance.now() };
      s.players = [{ id: 0, color: 0, ...cleanMe(mine) }];
      s.relay = Golf.relay.host(s.code, (conn) => { if (s === session) welcome(s, conn); });
      on.start();
    });
    s.peer.on('connection', (conn) => { if (s === session) welcome(s, conn); });
    // Friends already here stay connected. This only lets new ones in again.
    s.peer.on('disconnected', () => setTimeout(() => {
      if (s === session && s.ready && !s.peer.destroyed && s.peer.disconnected) s.peer.reconnect();
    }, 3000));
    s.peer.on('error', (error) => {
      if (s !== session || s.ready) return;
      if (error.type === 'unavailable-id' && retry < 3) return online.host(room, retry + 1);
      end(s, 'The online service did not answer. Try again in a minute.');
    });
    watchSilence(s, (now, slept) => s.guests.forEach((g) => {
      if (slept) g.heard = now;
      else if (now - g.heard > SILENCE) drop(s, g);
    }));
  };

  function drop(s, guest) {
    if (s !== session || !s.guests.delete(guest)) return;
    guest.conn.close();
    if (guest.id === undefined) return;
    const gone = s.players.find((p) => p.id === guest.id);
    setPlayers(s, s.players.filter((p) => p !== gone));
    broadcast(s, { t: 'players', players: s.players });
    on.left(gone.name);
  }

  function welcome(s, conn) {
    const guest = { conn, heard: performance.now() };
    s.guests.add(guest);
    const refuse = (why) => { send(conn, { t: 'no', why, version }); setTimeout(() => drop(s, guest), 500); };
    conn.on('close', () => drop(s, guest));
    conn.on('error', () => drop(s, guest));
    conn.on('data', (m) => {
      if (s !== session || !s.guests.has(guest) || !m) return;
      guest.heard = performance.now();
      if (m.t === 'bye') return drop(s, guest);
      if (m.t === 'ping') return send(conn, { t: 'pong', sent: m.sent, now: performance.now() });
      if (guest.id === undefined) {
        if (m.t !== 'hello') return;
        if (m.version !== version) return refuse('version');
        if (s.players.length >= MAX_PLAYERS) return refuse('full');
        guest.id = s.nextId++;
        const color = Golf.PLAYER_COLORS.findIndex((_, i) => !s.players.some((p) => p.color === i));
        const player = { id: guest.id, color, ...cleanMe(m.me), strokes: 0, done: false };
        player.scores = player.scores.map(() => null);
        send(conn, { t: 'welcome', id: guest.id, room: s.room, now: performance.now(), players: [...s.players, player] });
        setPlayers(s, [...s.players, player]);
        broadcast(s, { t: 'players', players: s.players }, guest);
        on.joined(player.name);
        return;
      }
      if (m.t === 'chat') {
        // Nobody can flood the room: at most five messages in five seconds.
        guest.chats = (guest.chats || []).filter((at) => guest.heard - at < 5000);
        if (guest.chats.length >= 5) return;
        guest.chats.push(guest.heard);
        return passChat(s, guest.id, m.text);
      }
      if (m.serial !== s.room.serial) return; // about a hole that has ended
      if (m.t === 'me') {
        setPlayers(s, s.players.map((p) => p.id === guest.id ? { ...p, ...cleanMe(m.me) } : p));
        broadcast(s, { t: 'players', players: s.players });
      }
      if (m.t === 'hit' && cleanPush(m.push)) {
        if (m.to === s.id) return on.hit(guest.id, cleanPush(m.push), m.at);
        const other = [...s.guests].find((g) => g.id !== undefined && g.id === m.to);
        if (other && other !== guest) send(other.conn, { t: 'hit', id: guest.id, serial: m.serial, push: m.push, at: m.at });
      }
      if (m.t === 'ball' && cleanBall(m.ball)) {
        keepBall(s, guest.id, m.ball);
        broadcast(s, { t: 'ball', id: guest.id, serial: m.serial, ball: m.ball }, guest);
      }
    });
  }

  // ---- Chat. The host passes every message on, so all see the same order.
  function showChat(s, id, text) {
    const from = s.players.find((p) => p.id === id);
    text = cleanChat(text);
    if (from && text) on.chat(from, text);
  }
  function passChat(s, id, text) {
    text = cleanChat(text);
    if (!text) return;
    broadcast(s, { t: 'chat', id, text });
    showChat(s, id, text);
  }
  online.chat = function (text) {
    const s = session;
    if (!s?.ready) return;
    if (s.isHost) passChat(s, s.id, text);
    else send(s.conn, { t: 'chat', text: cleanChat(text) });
  };

  // The host moves everyone to a hole, or to a level of their own.
  online.startHole = function (hole, newRound, level = null) {
    const s = session, old = s.room;
    setRoom(s, { ...old, hole, level, serial: old.serial + 1, round: old.round + (newRound ? 1 : 0), startedAt: performance.now() });
    s.players = s.players.map((p) => ({ ...p, strokes: 0, done: false, scores: newRound ? p.scores.map(() => null) : p.scores }));
    broadcast(s, { t: 'hole', room: s.room, players: s.players });
    on.hole(newRound);
    on.players();
  };

  // ---- Joining
  online.cleanCode = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
  online.join = async function (code) {
    const s = begin(false, online.cleanCode(code));
    if (s.code.length !== CODE_LENGTH) return end(s, `A room code has ${CODE_LENGTH} letters and numbers.`);
    s.patience = setTimeout(() => end(s, s.problem || 'Could not reach that game. Check the code, and that your friend still has the game open. If it is right, try another network.'), 25000);
    // The first way in that opens is the one that counts.
    const use = (conn) => {
      conn.on('open', () => {
        if (s !== session || s.conn) return conn.close();
        s.conn = conn;
        clearTimeout(s.detour);
        if (conn.relay) s.peer?.destroy();
        else s.relay?.close();
        send(conn, { t: 'hello', version, me: cleanMe(mine) });
      });
      conn.on('data', (m) => { if (s === session && conn === s.conn && m) fromHost(s, m); });
      conn.on('close', () => { if (conn === s.conn) end(s, 'The connection to the game was lost.'); });
    };
    const detour = (problem) => {
      if (s !== session || s.conn) return;
      if (problem) s.problem = problem;
      if (s.relay) return;
      on.detour();
      s.relay = Golf.relay.join(s.code);
      use(s.relay);
      // Without an answer there either, the game isn't there.
      s.relay.on('ready', () => setTimeout(() => { if (!s.conn && s.problem) end(s, s.problem); }, 5000));
    };
    s.detour = setTimeout(detour, DIRECT_TIME);
    let Peer;
    try { Peer = await loadLibrary(); } catch { return detour('Could not load the online part of the game. Check your internet connection.'); }
    if (s !== session || s.conn) return;
    s.peer = new Peer({ secure: true });
    s.peer.on('error', (error) => detour(error.type === 'peer-unavailable' ? 'No game found with that code. Check it, and that your friend still has the game open.'
      : 'Could not connect. Try again in a minute.'));
    s.peer.on('open', () => {
      if (s !== session || s.direct) return;
      s.direct = s.peer.connect(PREFIX + s.code, { reliable: true, serialization: 'json' });
      use(s.direct);
      s.direct.on('error', () => detour());
    });
  };

  function fromHost(s, m) {
    s.heard = performance.now();
    if (m.t === 'part') {
      if (!whole(m.of, MAX_PARTS) || typeof m.text !== 'string' || m.text.length > PART) return;
      if (m.i === 0) s.parts = [];
      if (!s.parts || m.i !== s.parts.length) return;
      s.parts.push(m.text);
      if (s.parts.length < m.of) return;
      let message = null;
      try { message = JSON.parse(s.parts.join('')); } catch { /* not for us */ }
      s.parts = null;
      if (message && message.t !== 'part') fromHost(s, message);
      return;
    }
    if (m.t === 'no') {
      return end(s, m.why === 'full' ? `That game is full (${MAX_PLAYERS} players).`
        : `These copies don’t match. Yours is version ${version} and the host’s is ${typeof m.version === 'string' ? m.version.slice(0, 10) : 'an older one'}. ${location.protocol.startsWith('http') ? 'Both of you should reload the page.' : 'Both of you need to open the same, newest file.'}`);
    }
    if (m.t === 'bye') return end(s, 'The host ended the game.');
    const players = () => m.players.slice(0, MAX_PLAYERS)
      .filter((p) => whole(p?.id, 1e6))
      .map((p) => ({ id: p.id, color: whole(p.color, MAX_PLAYERS - 1) ? p.color : 0, ...cleanMe(p) }));
    if (m.t === 'welcome' && !s.ready) {
      const room = cleanRoom(m.room);
      if (!room || !whole(m.id, 1e6) || !Array.isArray(m.players) || !Number.isFinite(m.now)) return end(s, 'Could not join that game.');
      clearTimeout(s.patience);
      Object.assign(s, { id: m.id, room, players: players(), ready: true, offset: m.now - performance.now(), pings: [] });
      const ping = () => send(s.conn, { t: 'ping', sent: performance.now() });
      ping();
      every(s, 2000, ping);
      watchSilence(s, (now, slept) => {
        if (slept) s.heard = now;
        else if (now - s.heard > SILENCE) end(s, 'The connection to the game was lost.');
      });
      return on.start();
    }
    if (!s.ready) return;
    if (m.t === 'pong' && Number.isFinite(m.now) && Number.isFinite(m.sent)) {
      // The quickest of the last few replies gives the best estimate of the host's clock.
      const trip = s.heard - m.sent;
      s.pings = [...s.pings.slice(-7), { trip, offset: m.now + trip / 2 - s.heard }];
      s.goal = s.pings.reduce((a, b) => b.trip < a.trip ? b : a).offset;
    }
    if (m.t === 'chat') showChat(s, m.id, m.text);
    if (m.t === 'players' && Array.isArray(m.players)) setPlayers(s, players());
    if (m.t === 'hole') {
      const room = cleanRoom(m.room);
      if (!room || !Array.isArray(m.players)) return end(s, 'The host’s level could not be opened.');
      const newRound = room.round !== s.room.round;
      setRoom(s, room);
      s.players = players();
      on.hole(newRound);
      on.players();
    }
    if (m.t === 'ball' && m.serial === s.room.serial && cleanBall(m.ball)) keepBall(s, m.id, m.ball);
    if (m.t === 'hit' && m.serial === s.room.serial && cleanPush(m.push)) on.hit(m.id, cleanPush(m.push), m.at);
  }

  // ---- This player's news
  online.setMe = function (me) {
    mine = { ...mine, ...me };
    const s = session;
    if (!s?.ready) return;
    s.players = s.players.map((p) => p.id === s.id ? { ...p, ...cleanMe(mine) } : p);
    if (s.isHost) broadcast(s, { t: 'players', players: s.players });
    else send(s.conn, { t: 'me', serial: s.room.serial, me: cleanMe(mine) });
    on.players();
  };
  // at is the moment the ball was there.
  online.sendBall = function (p, q, sunk, at) {
    const s = session;
    s.toldAt = Math.max(at, (s.toldAt ?? -Infinity) + 1);
    const ball = [s.toldAt, p.x, p.y, p.z, q.x, q.y, q.z, q.w, sunk ? 1 : 0].map((v) => Math.round(v * 1e4) / 1e4);
    const message = { t: 'ball', id: s.id, serial: s.room.serial, ball };
    if (s.isHost) broadcast(s, message);
    else send(s.conn, message);
  };

  // This player's ball hit a friend's, and pushes it away. at is when that happened.
  online.hit = function (id, push) {
    const s = session, message = { t: 'hit', serial: s.room.serial, at: Math.round(online.now()), push: [push.x, push.y, push.z].map((v) => Math.round(v * 1e4) / 1e4) };
    if (!s.isHost) return send(s.conn, { ...message, to: id });
    const guest = [...s.guests].find((g) => g.id === id);
    if (guest) send(guest.conn, { ...message, id: s.id });
  };

  // ---- Friends' balls
  function keepBall(s, id, ball) {
    const list = s.balls.get(id) || [];
    if (list.length && ball[0] <= list.at(-1)[0]) return;
    // A ball at rest reports only once a second, so it was still there just before this.
    const before = list.at(-1);
    if (before && ball[0] - before[0] > 300) list.push([ball[0] - 50, ...before.slice(1)]);
    list.push(ball);
    while (list.length > 40) list.shift();
    s.balls.set(id, list);
  }
  // The moment at which friends are drawn.
  online.shownTime = () => online.now() - (session.conn?.relay || [...session.guests].some((g) => g.conn.relay) ? RELAY_DELAY : DELAY);
  // Where to draw a friend now: two reports to blend, and how far between them.
  online.ballOf = function (id) {
    const list = session?.balls.get(id);
    if (!list) return null;
    const time = online.shownTime();
    let i = list.findIndex((b) => b[0] > time);
    if (i < 0) i = list.length - 1;
    const b = list[i], a = list[Math.max(0, i - 1)];
    const apart = Math.hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]);
    const k = b === a || apart > 2.5 ? 1 : Math.min(1, Math.max(0, (time - a[0]) / (b[0] - a[0])));
    const point = (v) => ({ x: v[1], y: v[2], z: v[3] }), turn = (v) => ({ x: v[4], y: v[5], z: v[6], w: v[7] });
    // How fast it goes, unless it jumped there or the news is old.
    const per = b === a || apart > 2.5 || time - b[0] > 200 ? 0 : 1000 / (b[0] - a[0]);
    const speed = { x: (b[1] - a[1]) * per, y: (b[2] - a[2]) * per, z: (b[3] - a[3]) * per };
    return { a: point(a), b: point(b), qa: turn(a), qb: turn(b), k, speed, sunk: b[8] === 1 && k === 1 };
  };

  return online;
};
