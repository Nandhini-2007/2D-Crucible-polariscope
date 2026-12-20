(function () {
  'use strict';

  let ac = null;                       // AudioContext (created on the first click or key press)
  let master, sfxBus, musicBus, ambBus, noiseBuf;
  let chargeOsc, chargeGain, waterGain;

  const S = { muted: false, volume: 0.7 };
  window.Sound = S;

  try { S.muted = localStorage.getItem('cp_muted') === '1'; } catch (e) { /* storage blocked */ }

  function mkGain(value, dest) {
    const g = ac.createGain();
    g.gain.value = value;
    g.connect(dest);
    return g;
  }

  // ---------- Setup ----------
  function ensure() {
    if (ac) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;

    ac = new AC();
    master = mkGain(S.muted ? 0 : S.volume, ac.destination);
    sfxBus = mkGain(0.9, master);
    musicBus = mkGain(0.35, master);
    ambBus = mkGain(0.5, master);

    // two seconds of white noise, reused by every noise effect
    const len = ac.sampleRate * 2;
    noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    buildAmbience();
    return true;
  }

  // furnace rumble, tide ambience and the charge hum run all the time at low volume
  function buildAmbience() {
    // furnace roar: low-passed noise
    const roar = ac.createBufferSource();
    roar.buffer = noiseBuf;
    roar.loop = true;
    const roarFilter = ac.createBiquadFilter();
    roarFilter.type = 'lowpass';
    roarFilter.frequency.value = 220;
    const roarGain = mkGain(0.2, ambBus);
    roar.connect(roarFilter);
    roarFilter.connect(roarGain);
    roar.start();

    // sub hum with a slow wobble
    const sub = ac.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.value = 55;
    const subFilter = ac.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 140;
    const subGain = mkGain(0.05, ambBus);
    sub.connect(subFilter);
    subFilter.connect(subGain);
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.15;
    const lfoGain = ac.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain);
    lfoGain.connect(subGain.gain);
    sub.start();
    lfo.start();

    // water ambience: band-passed noise, silent until the tide rises
    const wsrc = ac.createBufferSource();
    wsrc.buffer = noiseBuf;
    wsrc.loop = true;
    const wFilter = ac.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.value = 700;
    wFilter.Q.value = 0.6;
    waterGain = mkGain(0, ambBus);
    wsrc.connect(wFilter);
    wFilter.connect(waterGain);
    wsrc.start();

    // charge hum: pitch and volume follow bridge progress
    chargeOsc = ac.createOscillator();
    chargeOsc.type = 'triangle';
    chargeOsc.frequency.value = 220;
    chargeGain = mkGain(0, sfxBus);
    chargeOsc.connect(chargeGain);
    chargeOsc.start();
  }

  // ---------- Building blocks ----------
  // a tone with an optional pitch slide; "at" is an absolute start time
  function tone(o) {
    if (!ac) return;
    const f = o.f || 440;
    const dur = o.dur || 0.2;
    const vol = o.vol === undefined ? 0.2 : o.vol;
    const attack = o.attack || 0.005;
    const t = o.at !== undefined ? o.at : ac.currentTime + (o.delay || 0);

    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(o.bus || sfxBus);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // a burst of filtered noise with an optional filter sweep
  function noise(o) {
    if (!ac) return;
    const dur = o.dur || 0.2;
    const vol = o.vol === undefined ? 0.2 : o.vol;
    const attack = o.attack || 0.005;
    const t = o.at !== undefined ? o.at : ac.currentTime + (o.delay || 0);

    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ac.createBiquadFilter();
    filter.type = o.type || 'lowpass';
    filter.frequency.setValueAtTime(o.f || 1000, t);
    if (o.f2) filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t + dur);
    filter.Q.value = o.q || 1;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(o.bus || sfxBus);
    src.start(t, Math.random() * 0.8);
    src.stop(t + dur + 0.05);
  }

  // ---------- Public controls ----------
  S.unlock = function () {
    if (!ensure()) return;
    if (ac.state === 'suspended') ac.resume();
  };

  S.toggleMute = function () {
    S.muted = !S.muted;
    try { localStorage.setItem('cp_muted', S.muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (ac) {
      master.gain.setTargetAtTime(S.muted ? 0 : S.volume, ac.currentTime, 0.02);
      if (!S.muted) S.play('ui');
    }
  };

  S.setCharge = function (v) {
    if (!ac) return;
    const t = ac.currentTime;
    chargeOsc.frequency.setTargetAtTime(220 + v * 440, t, 0.05);
    chargeGain.gain.setTargetAtTime(v * 0.05, t, 0.08);
  };

  S.setWater = function (v) {
    if (!ac) return;
    waterGain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * 0.22, ac.currentTime, 0.2);
  };

  // ---------- One-shot effects ----------
  let lastTick = 0;

  S.play = function (name, arg) {
    if (!ac || S.muted) return;

    switch (name) {
      case 'ui':
        tone({ f: 660, dur: 0.06, type: 'square', vol: 0.07 });
        break;

      case 'start':
        [262, 330, 392, 523].forEach((f, i) => tone({ f, dur: 0.2, type: 'triangle', vol: 0.15, delay: i * 0.07 }));
        break;

      case 'tick': {                       // filter rotation click; pitch follows alignment
        const now = ac.currentTime;
        if (now - lastTick < 0.035) break;
        lastTick = now;
        tone({ f: 500 + (arg || 0) * 700, dur: 0.025, type: 'square', vol: 0.045 });
        break;
      }

      case 'zone':                         // filter reached its zone
        tone({ f: 784, dur: 0.14, vol: 0.13 });
        tone({ f: 1047, dur: 0.2, vol: 0.14, delay: 0.09 });
        break;

      case 'bridge':                       // bridge highlighted
        [523, 659, 784, 1047, 1319].forEach((f, i) => {
          tone({ f, dur: 0.5, vol: 0.15, delay: i * 0.08 });
          tone({ f: f * 2, dur: 0.35, type: 'triangle', vol: 0.04, delay: i * 0.08 });
        });
        tone({ f: 2093, dur: 0.6, vol: 0.05, delay: 0.35 });
        break;

      case 'pull':                         // lever pulled
        noise({ dur: 0.12, vol: 0.35, f: 300 });
        tone({ f: 90, f2: 50, dur: 0.15, type: 'square', vol: 0.2 });
        tone({ f: 300, f2: 900, dur: 0.25, type: 'sawtooth', vol: 0.06, delay: 0.05 });
        break;

      case 'denied':                       // lever cannot be pulled
        tone({ f: 140, dur: 0.2, type: 'sawtooth', vol: 0.14 });
        tone({ f: 110, dur: 0.22, type: 'sawtooth', vol: 0.14, delay: 0.12 });
        break;

      case 'drown':                        // lever goes under water
        noise({ type: 'bandpass', f: 900, f2: 300, dur: 0.6, vol: 0.3 });
        tone({ f: 700, f2: 90, dur: 0.5, vol: 0.12 });
        noise({ type: 'highpass', f: 3000, dur: 0.12, vol: 0.15 });
        break;

      case 'rise':                         // water level rises
        noise({ f: 160, f2: 70, dur: 1.2, vol: 0.5, attack: 0.2 });
        tone({ f: 60, f2: 45, dur: 1.2, vol: 0.3, attack: 0.15 });
        break;

      case 'warnBeep':                     // last three seconds before a rise
        tone({ f: 880, dur: 0.08, type: 'square', vol: 0.09 });
        break;

      case 'crustWarn':                    // crust starts forming
        tone({ f: 600, dur: 0.12, type: 'square', vol: 0.1 });
        tone({ f: 450, dur: 0.14, type: 'square', vol: 0.1, delay: 0.15 });
        break;

      case 'globFall':                     // molten glob drops from the ceiling
        tone({ f: 1200, f2: 180, dur: 0.8, vol: 0.1 });
        noise({ type: 'highpass', f: 2000, dur: 0.8, vol: 0.05 });
        break;

      case 'crustLand':                    // glob hits the filter
        noise({ f: 800, f2: 120, dur: 0.35, vol: 0.55 });
        tone({ f: 80, f2: 40, dur: 0.3, vol: 0.4 });
        noise({ type: 'highpass', f: 4000, dur: 0.1, vol: 0.15 });
        break;

      case 'chip':                         // wearing the crust down
        noise({ type: 'bandpass', f: 2500, dur: 0.04, vol: 0.08, q: 2 });
        break;

      case 'crack':                        // crust breaks apart
        noise({ type: 'bandpass', f: 1800, f2: 600, dur: 0.45, vol: 0.45 });
        tone({ f: 300, f2: 70, dur: 0.3, type: 'sawtooth', vol: 0.14 });
        tone({ f: 1500, f2: 400, dur: 0.2, type: 'triangle', vol: 0.06 });
        break;

      case 'harden':                       // crust hardened, time lost
        tone({ f: 220, f2: 60, dur: 0.6, type: 'triangle', vol: 0.25 });
        noise({ f: 200, dur: 0.4, vol: 0.3 });
        break;

      case 'lowTick':                      // final ten seconds
        tone({ f: 1000, dur: 0.05, type: 'square', vol: 0.08 });
        break;

      case 'win': {
        const notes = [523, 659, 784, 1047, 784, 1047, 1319];
        const times = [0, 0.12, 0.24, 0.36, 0.6, 0.72, 0.84];
        notes.forEach((f, i) => tone({ f, dur: 0.35, type: 'triangle', vol: 0.18, delay: times[i] }));
        tone({ f: 1319, dur: 1.0, vol: 0.14, delay: 1.0 });
        tone({ f: 1568, dur: 1.0, vol: 0.1, delay: 1.0 });
        break;
      }

      case 'lose':
        [392, 349, 311, 262].forEach((f, i) => tone({ f, f2: f * 0.97, dur: 0.35, type: 'sawtooth', vol: 0.12, delay: i * 0.22 }));
        noise({ f: 200, dur: 0.8, vol: 0.2, delay: 0.3 });
        break;

      case 'flood':
        noise({ f: 900, f2: 100, dur: 1.2, vol: 0.4, attack: 0.1 });
        [330, 294, 262, 196].forEach((f, i) => tone({ f, dur: 0.4, type: 'sawtooth', vol: 0.1, delay: 0.2 + i * 0.22 }));
        break;

      default:
        break;
    }
  };

  // ---------- Music: a small looping bass line that speeds up when things get tense ----------
  const BASS1 = [55, 0, 55, 0, 65.41, 0, 49, 0];
  const BASS2 = [55, 55, 0, 55, 65.41, 0, 73.42, 49];
  const PLUCK = [220, 261.63, 329.63, 293.66];

  let musicOn = false;
  let mStep = 0;
  let mNext = 0;
  let mTimer = null;
  let mLevel = 1;
  let mIntensity = 0;

  function stepDur() {
    return 0.24 - 0.08 * mIntensity - (mLevel === 2 ? 0.03 : 0);
  }

  function playStep(i, t) {
    const pattern = mLevel === 2 ? BASS2 : BASS1;
    const n = pattern[i % 8];
    if (n) tone({ f: n, dur: 0.2, type: 'triangle', vol: 0.16, at: t, bus: musicBus });

    if (i % 8 === 0 || (mLevel === 2 && i % 8 === 4)) {
      const f = PLUCK[(i >> 3) % 4] * (mLevel === 2 ? 2 : 1);
      tone({ f, dur: 0.5, type: 'sine', vol: 0.07, at: t, bus: musicBus });
    }

    if ((mLevel === 2 || mIntensity > 0.5) && i % 2 === 1) {
      noise({ type: 'highpass', f: 6000, dur: 0.03, vol: 0.05, at: t, bus: musicBus });
    }
  }

  function scheduleMusic() {
    if (!ac || !musicOn) return;
    if (mNext < ac.currentTime - 0.5) mNext = ac.currentTime;     // tab was in the background
    while (mNext < ac.currentTime + 0.3) {
      playStep(mStep, mNext);
      mNext += stepDur();
      mStep++;
    }
  }

  S.musicStart = function (level) {
    if (!ensure()) return;
    mLevel = level;
    mStep = 0;
    mNext = ac.currentTime + 0.1;
    musicOn = true;
    if (!mTimer) mTimer = setInterval(scheduleMusic, 60);
  };

  S.musicStop = function () { musicOn = false; };

  S.setIntensity = function (v) { mIntensity = Math.max(0, Math.min(1, v)); };

  // browsers only allow audio after a click or key press, so unlock on the first one
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => {
    window.addEventListener(ev, S.unlock, { passive: true });
  });
})();