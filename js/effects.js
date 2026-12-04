/*
 * Effects – confetti and WebAudio sounds (no asset files needed).
 */
(function (global) {
  'use strict';

  var MUTE_KEY = 'tombola-sorsolo:muted';
  var audio = null;
  var muted = false;
  var lastTick = 0;

  try { muted = global.localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* ignore */ }

  /** Must be called from a user gesture (click / keydown) – autoplay policy. */
  function unlock() {
    try {
      if (!audio) {
        var AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        audio = new AC();
      }
      if (audio.state === 'suspended') audio.resume();
    } catch (e) { /* sound is optional */ }
  }

  function tone(freq, start, dur, type, vol) {
    var o = audio.createOscillator();
    var g = audio.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g);
    g.connect(audio.destination);
    o.start(start);
    o.stop(start + dur + 0.02);
  }

  /** Short click when a slice boundary passes the pointer (throttled). */
  function tick() {
    if (muted || !audio || audio.state !== 'running') return;
    var now = performance.now();
    if (now - lastTick < 45) return;
    lastTick = now;
    try { tone(1500, audio.currentTime, 0.03, 'square', 0.035); } catch (e) { /* ignore */ }
  }

  function fanfare() {
    if (muted || !audio) return;
    try {
      var t = audio.currentTime + 0.02;
      var notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach(function (f, i) { tone(f, t + i * 0.12, 0.22, 'triangle', 0.18); });
      var chordAt = t + notes.length * 0.12;
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f) {
        tone(f, chordAt, 1.1, 'triangle', 0.1);
      });
    } catch (e) { /* ignore */ }
  }

  function setMuted(v) {
    muted = !!v;
    try { global.localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  // ---------- confetti ----------

  var canvas = null, ctx = null, particles = [], running = false;
  var COLORS = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#ff6b9d', '#f4a261', '#ffffff', '#8e44ad'];

  function ensureCanvas() {
    if (canvas) return;
    canvas = document.getElementById('confetti');
    ctx = canvas.getContext('2d');
  }

  function sizeCanvas() {
    var dpr = global.devicePixelRatio || 1;
    canvas.width = global.innerWidth * dpr;
    canvas.height = global.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function burst(x, y, count, dirX) {
    for (var i = 0; i < count; i++) {
      var angle = -Math.PI / 2 + dirX * (0.15 + Math.random() * 0.55);
      var speed = 9 + Math.random() * 12;
      particles.push({
        x: x, y: y,
        vx: Math.cos(angle) * speed * (0.6 + Math.random() * 0.6),
        vy: Math.sin(angle) * speed,
        w: 6 + Math.random() * 7,
        h: 4 + Math.random() * 6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.35,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        life: 0,
        maxLife: 160 + Math.random() * 80
      });
    }
  }

  function loop() {
    if (!particles.length) {
      running = false;
      ctx.clearRect(0, 0, global.innerWidth, global.innerHeight);
      return;
    }
    ctx.clearRect(0, 0, global.innerWidth, global.innerHeight);
    particles = particles.filter(function (p) {
      p.life++;
      p.vy += 0.28;
      p.vx *= 0.99;
      p.vy *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      var alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)));
      ctx.restore();
      return p.life < p.maxLife && p.y < global.innerHeight + 40;
    });
    requestAnimationFrame(loop);
  }

  function confetti() {
    ensureCanvas();
    sizeCanvas();
    var w = global.innerWidth, h = global.innerHeight;
    var reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var n = reduce ? 40 : 140;
    burst(w * 0.1, h, n, 1);
    burst(w * 0.9, h, n, -1);
    setTimeout(function () { burst(w * 0.5, h, n * 0.7, Math.random() < 0.5 ? 1 : -1); }, 350);
    if (!running) {
      running = true;
      requestAnimationFrame(loop);
    }
  }

  function celebrate() {
    confetti();
    fanfare();
  }

  global.Effects = {
    unlock: unlock,
    tick: tick,
    fanfare: fanfare,
    confetti: confetti,
    celebrate: celebrate,
    setMuted: setMuted,
    isMuted: function () { return muted; }
  };
})(window);
