// Game loop, controls, score, hats and the tuning panel.
window.Golf = window.Golf || {};

Golf.start = function (THREE, RAPIER) {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(key) { try { return JSON.parse(localStorage.getItem('minigolf.' + key)); } catch { return null; } },
    // Says whether it worked. It can't in a private window, or when storage is full.
    set(key, value) { try { localStorage.setItem('minigolf.' + key, JSON.stringify(value)); return true; } catch { return false; } },
  };

  const tuning = { ...Golf.DEFAULT_TUNING, ...store.get('tuning') };
  const sound = Golf.createSound(store.get('muted') === true);
  const canvas = $('scene');
  const view = Golf.createView(THREE, canvas);
  const round = [];               // strokes for each finished hole
  let current = 0, course, sim;
  let custom = null;              // the level from the editor being played, if it isn't one of the holes
  let editing = false;            // the level editor is open
  let drag = null, aim = null;
  const online = Golf.createOnline({
    start: onlineStart, end: onlineEnd, hole: onlineHole, players: showPlayers,
    joined: (name) => toast(`${name} joined`), left: (name) => toast(`${name} left`),
    chat: showChat, hit: bumped, detour: () => { $('friendsStatus').textContent = 'Still connecting. Trying another way in…'; },
  });

  // ---- Score
  const bestKey = () => 'best3.' + course.name; // best. and best2. were for earlier, shorter maps
  const plural = (n) => `${n} ${n === 1 ? 'stroke' : 'strokes'}`;
  function showScore() {
    $('strokes').textContent = sim.strokes;
    $('best').textContent = (!custom && store.get(bestKey())) || '–';
    const done = sim.state === 'sunk';
    if (online.active && (online.me.strokes !== sim.strokes || online.me.done !== done)) shareScore();
  }
  function scoreName(strokes) {
    if (strokes === 1) return 'Hole in one!';
    const diff = strokes - course.par;
    return { '-2': 'Eagle!', '-1': 'Birdie!', 0: 'Par', 1: 'Bogey', 2: 'Double bogey' }[diff] || `${diff} over par`;
  }
  let toastTimer;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2200);
  }
  function showResult() {
    // Levels from the editor don't count towards the round or the best scores.
    if (!custom) {
      const best = store.get(bestKey());
      if (best === null || sim.strokes < best) store.set(bestKey(), sim.strokes);
      round[current] = sim.strokes;
    }
    const finished = !custom && Golf.HOLES.every((_, i) => round[i]);
    const last = current === Golf.HOLES.length - 1;
    $('resultTitle').textContent = scoreName(sim.strokes);
    $('resultText').textContent = `${plural(sim.strokes)}, par ${course.par}`;
    $('roundText').hidden = !finished;
    if (finished) {
      const total = round.reduce((a, b) => a + b, 0), par = Golf.HOLES.reduce((a, h) => a + h.par, 0);
      $('roundText').textContent = `All ${Golf.HOLES.length} holes: ${plural(total)}, par ${par}`;
    }
    $('next').textContent = custom ? online.active ? (levelAfter() ? 'Next level' : 'Back to the holes') : 'Back to editor' : last ? 'New round' : 'Next hole';
    $('result').hidden = false;
    if (online.active) {
      $('hint').classList.add('off');
      showWaiting();
    } else $('next').focus();
  }

  // ---- Holes
  const tabs = Golf.HOLES.map((hole, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = i + 1;
    button.title = hole.name;
    button.setAttribute('aria-label', `Hole ${i + 1}, ${hole.name}`);
    button.addEventListener('click', () => chooseHole(i));
    $('holes').append(button);
    return button;
  });
  // Online, only the host picks the hole, and everyone goes there together.
  function chooseHole(index, newRound) {
    if (!online.active) {
      if (newRound) round.length = 0;
      loadHole(index);
    } else if (online.isHost) online.startHole(index, newRound);
  }
  function loadHole(index) {
    current = index;
    custom = null;
    show(Golf.HOLES[index]);
  }
  function loadLevel(level) {
    custom = level;
    show(Golf.levels.toHole(level));
  }
  function show(hole) {
    setEditing(false);
    sim?.free();
    course = Golf.buildCourse(THREE, hole);
    sim = Golf.createSim(RAPIER, course, tuning);
    view.load(course);
    $('holeName').textContent = course.name;
    $('par').textContent = course.par;
    $('hint').textContent = course.hint;
    $('hint').hidden = !course.hint;
    tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', !custom && i === current));
    $('editButton').textContent = custom ? 'Back to editor (E)' : 'Level editor (E)';
    coming = [];
    if (online.active) foresight.load();
    else foresight.clear();
    Golf.debug = { friendBall, sim, view, advance, loadHole, online, editor };
    restart();
  }

  // ---- Level editor. It covers the game, and shows the level in the game's own view.
  const editor = Golf.createEditor(THREE, {
    store, view, toast,
    play: loadLevel,
    close() { loadHole(current); },
  });
  function setEditing(on) {
    if (on === editing) return;
    editing = on;
    document.body.classList.toggle('editing', on);
    view.resize();
    if (on) editor.open(Golf.HOLES[current]);
    else editor.leave();
  }
  function openEditor() {
    if (online.active || online.busy) return;
    togglePanel(null);
    cancelAim();
    held.clear();
    setEditing(true);
  }
  function restart() {
    cancelAim();
    sim.reset();
    if (online.active) sim.setTime(online.holeTime());
    view.snapCamera(sim.position);
    view.orbit.yaw = 0;
    $('result').hidden = true;
    $('hint').classList.remove('off');
    showScore();
  }

  function handle(event) {
    sound.play(event.type, event.strength);
    if (event.type === 'out') toast(event.free ? 'Knocked off the course. No penalty.' : 'Off the course. One penalty stroke.');
    if (event.type === 'bumped' && event.rail) toast('Knocked off the rail!');
    if (event.type === 'bump' && online.active) {
      online.hit(event.id, event.push);
      foresight.hit(event.id, event.time, event.from, event.speed, 2 * (online.now() - online.shownTime()) / 1000);
      shareBall();
    }
    if (event.type === 'grindEnd' && event.fell) toast('Lost your balance!');
    else if (event.type === 'grindEnd' && event.distance > 2) toast(`Grind: ${event.distance.toFixed(1)} m`);
    if (event.type === 'sunk') showResult();
    showScore();
  }

  // ---- Controls: drag back from the ball to putt, drag elsewhere to look.
  function cancelAim() {
    drag = aim = null;
    if (course) view.showAim(null);
    $('power').hidden = true;
  }
  function jump() {
    sound.wake();
    if (drag?.mode === 'aim') return;
    sim.jump();
  }
  // Letting go early makes a smaller jump.
  const endJump = () => sim?.endJump();
  canvas.addEventListener('pointerdown', (e) => {
    sound.wake();
    if (e.button === 2 && drag?.mode === 'aim') return cancelAim();
    // On a touch screen, hold the left or right half to balance.
    if (sim.grinding && e.pointerType === 'touch') {
      touchLean = e.clientX < innerWidth / 2 ? -1 : 1;
      return;
    }
    if (drag) return;
    const b = view.ballOnScreen();
    const onBall = !editing && Math.hypot(e.clientX - b.x, e.clientY - b.y) < 60;
    drag = { mode: onBall && e.button === 0 && sim.state === 'rest' ? 'aim' : 'look', id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.mode === 'look') {
      view.orbit.yaw -= (e.clientX - drag.x) * 0.006;
      view.orbit.pitch = Math.min(1.35, Math.max(0.2, view.orbit.pitch + (e.clientY - drag.y) * 0.005));
      drag.x = e.clientX; drag.y = e.clientY;
      return;
    }
    const point = view.groundPoint(e.clientX, e.clientY);
    if (!point) return;
    const dx = sim.position.x - point.x, dz = sim.position.z - point.z, pull = Math.hypot(dx, dz);
    // Full power is the same drag on screen at any zoom level.
    const start = 0.15, full = view.orbit.distance * 0.42;
    const power = Math.min(1, Math.max(0, (pull - start) / (full - start)));
    aim = power > 0 ? { x: dx / pull, z: dz / pull, power } : null;
    view.showAim(aim);
    $('power').hidden = !aim;
    $('powerFill').style.width = `${power * 100}%`;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const shot = drag.mode === 'aim' && aim;
    cancelAim();
    if (shot && sim.putt(shot.x, shot.z, shot.power)) $('hint').classList.add('off');
  });
  canvas.addEventListener('pointercancel', cancelAim);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { touchLean = 0; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.orbit.distance = Math.min(editing ? 45 : 18, Math.max(3, view.orbit.distance * Math.exp(e.deltaY * 0.001)));
  }, { passive: false });

  // ---- Panels
  function togglePanel(id) {
    for (const panel of ['friends', 'hats', 'tuning']) $(panel).hidden = panel === id ? !$(panel).hidden : true;
    $('friendsButton').setAttribute('aria-expanded', !$('friends').hidden);
    $('hatsButton').setAttribute('aria-expanded', !$('hats').hidden);
    $('tuneButton').setAttribute('aria-expanded', !$('tuning').hidden);
  }
  function showMuted() {
    $('mute').textContent = sound.muted ? 'Sound off (M)' : 'Sound on (M)';
  }
  function toggleMute() {
    sound.setMuted(!sound.muted);
    store.set('muted', sound.muted);
    showMuted();
  }
  const keys = {
    r: () => { if (!online.active) restart(); }, t: () => { if (!online.active) togglePanel('tuning'); }, f: () => togglePanel('friends'),
    h: () => togglePanel('hats'), m: toggleMute, e: openEditor, escape: cancelAim,
  };
  // Keys held down, for balancing on a rail.
  const held = new Set();
  let touchLean = 0;
  addEventListener('keyup', (e) => {
    held.delete(e.key.toLowerCase());
    if (e.code === 'Space') endJump();
  });
  addEventListener('blur', () => { held.clear(); endJump(); });
  addEventListener('keydown', (e) => {
    if (editing) return editor.key(e);
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('select, [type=text]')) return;
    if (e.target.type !== 'range') held.add(e.key.toLowerCase());
    if (e.key === 'Enter' && online.active && !e.target.matches('button:focus-visible')) {
      e.preventDefault();
      held.clear();
      return $('chatText').focus();
    }
    if (e.code === 'Space') {
      // With the result showing, Space presses the focused button as usual.
      if (!$('result').hidden) return;
      e.preventDefault();
      if (!e.repeat) jump();
      return;
    }
    if (!e.repeat) keys[e.key.toLowerCase()]?.();
  });
  $('restart').addEventListener('click', restart);
  $('again').addEventListener('click', restart);
  $('editButton').addEventListener('click', openEditor);
  $('next').addEventListener('click', () => goNext());
  $('friendsButton').addEventListener('click', () => togglePanel('friends'));
  $('hatsButton').addEventListener('click', () => togglePanel('hats'));
  $('tuneButton').addEventListener('click', () => togglePanel('tuning'));
  $('mute').addEventListener('click', toggleMute);
  $('jump').addEventListener('pointerdown', (e) => {
    // Hear the finger lift even if it slides off the button.
    $('jump').setPointerCapture(e.pointerId);
    jump();
  });
  for (const type of ['pointerup', 'pointercancel']) $('jump').addEventListener(type, endJump);
  $('jump').addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- Hats
  const hatButtons = Golf.HATS.map(([id, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => wear(id));
    $('hats').append(button);
    return [id, button];
  });
  function wear(id) {
    if (!Golf.HATS.some(([known]) => known === id)) id = 'party';
    view.setHat(id);
    store.set('hat', id);
    online.setMe({ hat: id });
    hatButtons.forEach(([other, button]) => button.setAttribute('aria-pressed', other === id));
  }

  // ---- Online play
  const ownTuning = {};
  const scores = () => Golf.HOLES.map((_, i) => round[i] ?? null);
  const names = (players) => players.map((p) => p.name).join(', ');
  function shareScore() {
    online.setMe({ strokes: sim.strokes, done: sim.state === 'sunk', scores: scores() });
  }
  function shareBall() {
    online.sendBall(sim.position, sim.body.rotation(), sim.state === 'sunk', frameAt - spare * 1000);
  }
  // Report the ball 20 times a second while it moves, and once a second at rest.
  let sentAt = 0, sentState, frameAt = 0;
  setInterval(() => {
    if (!online.active) return;
    const now = performance.now();
    if (sim.state !== 'moving' && sim.state === sentState && now - sentAt < 1000) return;
    sentAt = now;
    sentState = sim.state;
    shareBall();
  }, 50);

  // A friend's ball ran into this one. Friends are drawn a little in the past, so wait
  // until their ball gets here on this screen too.
  const foresight = Golf.createForesight(() => Golf.createSim(RAPIER, course, tuning));
  let coming = [];
  function bumped(id, push, at) {
    if (online.active) coming.push({ id, push, at: Number.isFinite(at) ? Math.min(at, online.now()) : 0 });
  }
  function takeBumps() {
    const time = online.shownTime(), here = coming.filter((c) => c.at <= time);
    if (!here.length) return;
    coming = coming.filter((c) => c.at > time);
    for (const { id, push } of here) if (sim.knock(id, push)) shareBall();
  }
  const friendBall = (id) => foresight.at(id, online.ballOf(id));
  // Friends' balls that this one can hit. Nobody is in the way before their first putt.
  function friendsAround() {
    if (!online.active || !sim.strokes) return [];
    return online.players.filter((p) => p.id !== online.id && p.strokes && !p.done).flatMap(({ id }) => {
      const at = friendBall(id);
      if (!at || at.sunk) return [];
      const { a, b, k, speed } = at;
      return [{ id, p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k }, v: speed }];
    });
  }

  function showPlayers() {
    const total = (p) => p.scores.reduce((a, b) => a + (b ?? 0), 0);
    const rows = [...online.players].map((p) => {
      const row = document.createElement('tr'), dot = document.createElement('i'), name = document.createElement('td');
      dot.style.background = Golf.PLAYER_COLORS[p.color];
      name.append(dot, p.id === online.id ? `${p.name} (you)` : p.name);
      row.append(name);
      for (const text of [p.done ? `${p.strokes} ✓` : p.strokes, total(p) || '–']) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      return row;
    });
    $('players').tBodies[0].replaceChildren(...rows);
    view.setFriends(online.players.filter((p) => p.id !== online.id)
      .map((p) => ({ id: p.id, name: p.name, hat: p.hat, color: Golf.PLAYER_COLORS[p.color] })));
    if (!$('result').hidden) showWaiting();
  }
  // ---- Chat: Enter starts typing, and Enter again sends and returns to the game.
  function showChat(from, text) {
    const line = document.createElement('p'), name = document.createElement('b');
    name.style.color = Golf.PLAYER_COLORS[from.color];
    name.textContent = from.name;
    line.append(name, ' ' + text);
    $('chatLog').append(line);
    if ($('chatLog').childElementCount > 50) $('chatLog').firstChild.remove();
    $('chatLog').scrollTop = $('chatLog').scrollHeight;
    setTimeout(() => line.classList.add('old'), 15000);
  }
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    online.chat($('chatText').value);
    $('chatText').value = '';
    $('chatText').blur();
  });
  $('chatText').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('chatText').blur(); });
  $('chatText').addEventListener('focus', () => { $('chatLog').scrollTop = $('chatLog').scrollHeight; });

  function showWaiting() {
    const playing = online.players.filter((p) => !p.done);
    let text = playing.length ? `Still playing: ${names(playing)}` : 'Everyone has finished.';
    if (custom) {
      const least = Math.min(...online.players.map((p) => p.strokes)), best = online.players.filter((p) => p.strokes === least);
      if (!playing.length && online.players.length > 1) text = best.length > 1 ? `${names(best)} tie with ${least}!` : `${best[0].name} wins with ${least}!`;
    } else if (!playing.length && current === Golf.HOLES.length - 1) {
      // Only players who were there for every hole can win the round.
      const totals = online.players.filter((p) => p.scores.every(Boolean)).map((p) => [p, p.scores.reduce((a, b) => a + b)]);
      const least = Math.min(...totals.map(([, n]) => n)), best = totals.filter(([, n]) => n === least).map(([p]) => p);
      if (totals.length > 1) text = best.length > 1 ? `${names(best)} tie the round with ${least}!` : `${best[0].name} wins the round with ${least}!`;
    }
    $('waiting').textContent = online.isHost ? text : `${text} The host starts the next hole.`;
  }
  // ---- Playing your own levels with friends. The host picks one of their saved levels.
  // Returns the level, ready to send, or null after saying what is wrong with it.
  function readyLevel(level) {
    const tidy = Golf.levels.clean(level), trouble = tidy ? Golf.levels.problem(tidy) : 'It could not be read.';
    if (trouble) return toast(`“${level.name}” is not ready. ${trouble}`), null;
    if (!online.fits(tidy)) return toast(`“${level.name}” is too big to send to friends.`), null;
    return tidy;
  }
  let ownLevels = [];
  function showOwnLevels() {
    ownLevels = editor.saved();
    const option = (text, value) => Object.assign(document.createElement('option'), { textContent: text, value });
    $('ownLevels').replaceChildren(option(ownLevels.length ? 'Play one of your levels…' : 'No saved levels yet', ''), ...ownLevels.map((e, i) => option(e.level.name, i)));
    $('ownLevels').disabled = !ownLevels.length;
  }
  function startLevel(entry) {
    const level = entry && readyLevel(entry.level);
    if (level) online.startHole(current, false, level);
  }
  // The next saved level, after the one being played, that can be played.
  function levelAfter() {
    const at = ownLevels.findIndex((e) => JSON.stringify(e.level) === JSON.stringify(custom));
    return at < 0 ? undefined : ownLevels.find((e, i) => i > at && !Golf.levels.problem(e.level) && online.fits(e.level));
  }
  $('ownLevels').addEventListener('change', () => {
    const entry = ownLevels[$('ownLevels').value];
    $('ownLevels').value = '';
    $('ownLevels').blur();
    startLevel(entry);
  });
  function goNext() {
    if (custom && !online.active) return openEditor();
    if (custom && levelAfter()) return startLevel(levelAfter());
    // After a level, carry on with the round where it was.
    if (custom && !round[current]) return chooseHole(current);
    chooseHole((current + 1) % Golf.HOLES.length, current === Golf.HOLES.length - 1);
  }
  // Which buttons make sense alone, hosting, or visiting.
  function showOnline() {
    const on = online.active, guest = on && !online.isHost;
    document.body.classList.toggle('online', on);
    $('offline').hidden = on;
    $('connected').hidden = $('chat').hidden = $('players').hidden = $('waiting').hidden = !on;
    $('restart').hidden = $('again').hidden = $('tuneButton').hidden = $('editButton').hidden = on;
    $('next').hidden = guest;
    $('ownLevels').hidden = !online.isHost || !on;
    if (on && !guest) showOwnLevels();
    tabs.forEach((tab) => { tab.disabled = guest; });
    for (const id of ['host', 'joinCode']) $(id).disabled = online.busy;
    $('joinForm').querySelector('button').disabled = online.busy;
    if (!on) return;
    $('roomCode').textContent = online.code;
    $('roomHelp').textContent = guest ? 'The host picks the hole.' : `${location.protocol.startsWith('http') ? 'Friends press F and enter this code, or open the link, which fills it in.' : 'Friends open their copy of the game, press F and enter this code.'} You pick the hole for everyone, or one of your own levels at the top left.`;
  }
  function onlineStart() {
    // Everyone plays with the host's tuning while the game lasts.
    Object.assign(ownTuning, tuning);
    Object.assign(tuning, online.room.tuning);
    view.setColor(Golf.PLAYER_COLORS[online.me.color]);
    $('friendsStatus').textContent = '';
    $('chatLog').replaceChildren();
    showOnline();
    onlineHole(true);
    showPlayers();
    if (!online.isHost) {
      togglePanel(null);
      toast(`You joined ${online.players.find((p) => p.id === 0)?.name ?? 'the host'}`);
    }
  }
  function onlineHole(newRound) {
    if (newRound) round.length = 0;
    current = online.room.hole;
    if (online.room.level) loadLevel(online.room.level);
    else loadHole(current);
    shareScore();
    shareBall();
  }
  function onlineEnd(reason, wasPlaying) {
    $('friendsStatus').textContent = reason;
    if (wasPlaying) backToSolo();
    else showOnline();
    if (reason) $('friends').hidden = true, togglePanel('friends');
  }
  function backToSolo() {
    Object.assign(tuning, ownTuning);
    view.setColor(Golf.PLAYER_COLORS[0]);
    view.setFriends([]);
    round.length = 0;
    showOnline();
    loadHole(current);
  }
  function connect(start) {
    $('friendsStatus').textContent = 'Connecting…';
    start();
    showOnline();
  }
  // Hosting during a test play starts everyone on that level.
  $('host').addEventListener('click', () => {
    const level = custom && readyLevel(custom);
    if (custom && !level) return;
    connect(() => online.host({ hole: current, level, tuning: { ...tuning } }));
  });
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    connect(() => online.join($('joinCode').value));
  });
  $('leave').addEventListener('click', () => { online.leave(); backToSolo(); });
  // A web address can carry the code. A file on someone's computer can't.
  async function copy(what, done) {
    try { await navigator.clipboard.writeText(what); toast(done); } catch { toast('Could not copy. Select the code instead.'); }
  }
  $('copyCode').addEventListener('click', () => copy(online.code, 'Code copied'));
  $('copyLink').addEventListener('click', () => copy(`${location.href.split('#')[0]}#join=${online.code}`, 'Link copied'));
  $('copyLink').hidden = !location.protocol.startsWith('http');
  $('version').textContent = `Game version ${online.version}. Friends need the same one.`;
  $('playerName').value = store.get('name') ?? '';
  $('playerName').addEventListener('change', () => {
    store.set('name', $('playerName').value);
    online.setMe({ name: $('playerName').value });
  });
  online.setMe({ name: $('playerName').value });
  const invited = location.hash.match(/^#join=(\w+)$/);

  // ---- Tuning panel
  const sliders = [
    ['maxSpeed', 'Full power', 6, 20, 0.5], ['rollDrag', 'Turf drag', 0.5, 4, 0.1],
    ['wallBounce', 'Wall bounce', 0.3, 1, 0.05], ['gravity', 'Gravity', 6, 30, 1], ['jump', 'Jump', 2, 8, 0.2],
    ['launch', 'Ramp launch', 1, 2, 0.1],
  ].map(([key, label, min, max, step]) => {
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}"><output></output>`;
    const input = row.querySelector('input'), output = row.querySelector('output');
    const show = () => { input.value = tuning[key]; output.textContent = tuning[key]; };
    input.addEventListener('input', () => {
      tuning[key] = Number(input.value);
      output.textContent = tuning[key];
      sim.applyTuning();
      store.set('tuning', tuning);
    });
    $('sliders').append(row);
    show();
    return show;
  });
  $('defaults').addEventListener('click', () => {
    Object.assign(tuning, Golf.DEFAULT_TUNING);
    sim.applyTuning();
    store.set('tuning', tuning);
    sliders.forEach((show) => show());
  });

  // ---- Loop: fixed physics steps, smooth drawing in between.
  let last = performance.now(), spare = 0;
  function advance(dt) {
    if (editing) return editor.draw(dt);
    frameAt = online.now();
    if (online.active) {
      // Keep the moving pieces in step with everyone else's.
      const behind = online.holeTime() - spare - sim.time;
      if (Math.abs(behind) > 0.25) sim.setTime(sim.time + behind);
      else sim.time += behind * 0.05;
    }
    spare += dt;
    if (online.active && coming.length) takeBumps();
    sim.others = friendsAround();
    while (spare >= sim.DT) { sim.step(); spare -= sim.DT; }
    sim.events.splice(0).forEach(handle);
    const k = spare / sim.DT, a = sim.previous, b = sim.position;
    for (const p of online.players) if (p.id !== online.id) view.moveFriend(p.id, friendBall(p.id), dt);
    view.grinding = sim.grinding;
    view.balance = sim.balance;
    sim.lean = touchLean || (held.has('d') || held.has('arrowright') ? 1 : 0) - (held.has('a') || held.has('arrowleft') ? 1 : 0);
    $('balance').hidden = !sim.grinding;
    $('balanceNeedle').style.left = `${50 + 50 * Math.max(-1, Math.min(1, sim.balance))}%`;
    $('balance').classList.toggle('risky', Math.abs(sim.balance) > 0.6);
    view.render({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k },
      sim.body.rotation(), dt, sim.time - sim.DT + spare);
  }
  function frame(now) {
    // Ask for the next one first, so that an error in one frame doesn't freeze the game.
    requestAnimationFrame(frame);
    const passed = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    advance(passed);
  }

  loadHole(0);
  wear(store.get('hat') ?? 'party');
  showMuted();
  showOnline();
  if (invited) {
    $('joinCode').value = invited[1];
    togglePanel('friends');
  }
  $('loading').hidden = true;
  requestAnimationFrame(frame);
};
