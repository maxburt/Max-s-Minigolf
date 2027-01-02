// Soft sounds, made from filtered noise and low sine tones. No audio files.
window.Golf = window.Golf || {};

Golf.createSound = function (muted) {
  let ctx, out, noise, lastKnock = 0;
  const sound = { muted };

  // Browsers only allow audio after a click or key press.
  sound.wake = function () {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = sound.muted ? 0 : 1;
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  };
  sound.setMuted = function (value) {
    sound.muted = value;
    if (ctx) out.gain.setTargetAtTime(value ? 0 : 1, ctx.currentTime, 0.02);
  };

  function envelope(t, volume, attack, length) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    g.connect(out);
    return g;
  }
  function tone(from, to, volume, length, delay = 0, attack = 0.008) {
    const t = ctx.currentTime + delay, osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    osc.connect(envelope(t, volume, attack, length));
    osc.start(t);
    osc.stop(t + length);
  }
  function puff(cutoff, volume, length) {
    const t = ctx.currentTime, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    source.buffer = noise;
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    source.connect(filter).connect(envelope(t, volume, 0.002, length));
    source.start(t);
    source.stop(t + length);
  }

  const sounds = {
    putt(strength) { puff(900, 0.05 + 0.07 * strength, 0.05); tone(190, 130, 0.07 + 0.06 * strength, 0.09); },
    knock(strength) {
      // Skip light touches and rattles, which are what gets tiring.
      if (strength < 0.1 || ctx.currentTime - lastKnock < 0.12) return;
      lastKnock = ctx.currentTime;
      puff(500, 0.03 + 0.06 * strength, 0.05);
      tone(130, 95, 0.03 + 0.06 * strength, 0.08);
    },
    bump(strength) { puff(1800, 0.05 + 0.08 * strength, 0.03); tone(620, 480, 0.04 + 0.08 * strength, 0.07); },
    bumped(strength) { sounds.bump(strength); },
    jump() { tone(200, 320, 0.045, 0.13, 0, 0.02); },
    grind() { puff(1400, 0.035, 0.12); tone(260, 235, 0.03, 0.16, 0, 0.015); },
    sunk() { tone(150, 90, 0.1, 0.12); tone(330, 328, 0.05, 0.5, 0.16, 0.03); tone(440, 438, 0.04, 0.7, 0.3, 0.03); },
    out() { tone(190, 110, 0.05, 0.3, 0, 0.03); },
  };
  sound.play = function (name, strength) {
    if (ctx && !sound.muted && sounds[name]) sounds[name](strength);
  };
  return sound;
};
