// The way round for friends whose networks don't let their browsers talk to each other
// directly. Messages then go through HiveMQ's free public message service (MQTT over a web
// socket), which works wherever web pages do. Anyone can listen in on that service, so
// everything is encrypted with a key made from the room code.
//
// relay.host(code, welcome)   calls welcome with a connection for every friend who comes in
// relay.join(code)            a connection to the host
// Connections work like the ones from PeerJS: open, send, close, and on(event, task).
window.Golf = window.Golf || {};

Golf.relay = (() => {
  const SERVICE = 'wss://broker.hivemq.com:8884/mqtt';
  const BALL_EVERY = 90; // ms between reports of one ball, to go easy on a free service
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const name = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (v) => v.toString(16).padStart(2, '0')).join('');

  // The code gives a secret key and the room's address, and neither gives away the code.
  async function secrets(code) {
    const base = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('maxs-minigolf-relay'), iterations: 300000 }, base, 384));
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, room: `maxs-minigolf/${Array.from(bits.slice(32), (v) => v.toString(16).padStart(2, '0')).join('')}` };
  }

  // ---- Just enough MQTT to listen at one address and send to others
  const text = (s) => { const b = encoder.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  function packet(kind, ...pieces) {
    const size = pieces.reduce((n, p) => n + p.length, 0), head = [kind];
    let left = size;
    do { head.push(left % 128 | (left > 127 ? 128 : 0)); left = Math.floor(left / 128); } while (left);
    const all = new Uint8Array(head.length + size);
    let at = 0;
    for (const p of [head, ...pieces]) { all.set(p, at); at += p.length; }
    return all;
  }

  // Listens at room/mine. It connects again by itself until it is closed.
  function line(code, mine, { ready, message }) {
    let socket, closed = false, up = false, again, ping, keys;
    let sending = Promise.resolve(), reading = Promise.resolve(); // one at a time, so the order stays right
    function connect() {
      let bytes = new Uint8Array(0);
      const ws = socket = new WebSocket(SERVICE, 'mqtt');
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => ws.send(packet(0x10, text('MQTT'), [4, 2, 0, 60], text(`mm${name()}`)));
      ws.onclose = () => {
        if (ws !== socket) return;
        up = false;
        clearInterval(ping);
        if (!closed) again = setTimeout(connect, 2000);
      };
      ws.onmessage = ({ data }) => {
        const more = new Uint8Array(data), all = new Uint8Array(bytes.length + more.length);
        all.set(bytes);
        all.set(more, bytes.length);
        bytes = all;
        for (;;) {
          let at = 1, size = 0, times = 1, byte;
          do {
            if (at >= bytes.length) return;
            byte = bytes[at++];
            size += (byte & 127) * times;
            times *= 128;
          } while (byte & 128 && at < 5);
          if (bytes.length < at + size) return;
          const kind = bytes[0] >> 4, body = bytes.slice(at, at + size);
          bytes = bytes.slice(at + size);
          if (kind === 2) {
            if (body[1]) return ws.close();
            ws.send(packet(0x82, [0, 1], text(`${keys.room}/${mine}`), [0]));
            ping = setInterval(() => ws.send(new Uint8Array([0xc0, 0])), 25000);
          } else if (kind === 9) {
            up = true;
            ready?.();
          } else if (kind === 3) {
            const sealed = body.slice(2 + body[0] * 256 + body[1]);
            reading = reading.then(async () => {
              const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, keys.key, sealed.slice(12));
              if (!closed) message(JSON.parse(decoder.decode(plain)));
            }).catch(() => { /* not from this game */ });
          }
        }
      };
    }
    secrets(code).then((made) => { keys = made; if (!closed) connect(); }).catch(() => { /* this browser can't */ });
    return {
      send(to, content) {
        if (!up) return;
        sending = sending.then(async () => {
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keys.key, encoder.encode(JSON.stringify(content))));
          if (socket.readyState === 1) socket.send(packet(0x30, text(`${keys.room}/${to}`), iv, sealed));
        }).catch(() => { /* the line just dropped */ });
      },
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(again);
        clearInterval(ping);
        // What is still waiting, such as a goodbye, goes out first.
        sending.then(() => socket?.close());
      },
    };
  }

  function connection(post, close) {
    const tasks = {}, balls = new Map();
    return {
      relay: true, open: false,
      on(event, task) { (tasks[event] ||= []).push(task); },
      tell(event, value) { tasks[event]?.forEach((task) => task(value)); },
      send(m) {
        if (m.t === 'ball') {
          const now = performance.now();
          if (now - (balls.get(m.id) ?? -1e9) < BALL_EVERY) return;
          balls.set(m.id, now);
        }
        post({ k: 'data', m });
      },
      close() {
        if (this.open) post({ k: 'close' });
        this.open = false;
        close();
      },
    };
  }

  function host(code, welcome) {
    const friends = new Map();
    const wire = line(code, 'host', {
      message({ from, k, m }) {
        if (typeof from !== 'string' || !/^[0-9a-f]{20}$/.test(from)) return;
        let conn = friends.get(from);
        if (k === 'open') {
          if (!conn) {
            if (friends.size >= 20) return;
            conn = connection((content) => wire.send(from, content), () => friends.delete(from));
            conn.open = true;
            friends.set(from, conn);
            welcome(conn);
          }
          wire.send(from, { k: 'open' });
        } else if (k === 'data') conn?.tell('data', m);
        else if (k === 'close' && conn) { conn.open = false; conn.tell('close'); }
      },
    });
    return wire;
  }

  // It also tells 'ready' when the service answers, before the host does.
  function join(code) {
    const me = name();
    let knocking;
    const wire = line(code, me, {
      ready() {
        conn.tell('ready');
        if (conn.open) return;
        const knock = () => wire.send('host', { from: me, k: 'open' });
        clearInterval(knocking);
        knocking = setInterval(knock, 1000);
        knock();
      },
      message({ k, m }) {
        if (k === 'open' && !conn.open) { clearInterval(knocking); conn.open = true; conn.tell('open'); }
        else if (k === 'data' && conn.open) conn.tell('data', m);
        else if (k === 'close' && conn.open) { conn.open = false; conn.tell('close'); }
      },
    });
    const conn = connection((content) => wire.send('host', { from: me, ...content }), () => { clearInterval(knocking); wire.close(); });
    return conn;
  }

  return { host, join };
})();
