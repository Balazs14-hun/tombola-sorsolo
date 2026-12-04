/*
 * Wheel – canvas renderer + spin animation.
 * Uses Draw.buildLayout geometry for everything, so what is drawn is exactly
 * what is hit-tested. The wheel never decides the winner; it only shows the
 * draw that was already made.
 */
(function (global) {
  'use strict';

  var Draw = global.Draw;
  var TAU = Draw.TAU;

  // [fill, text] – neighbouring slices never share a fill.
  var PALETTE = [
    ['#e63946', '#fff'], ['#f4a261', '#1d1d2b'], ['#ffd166', '#1d1d2b'],
    ['#06d6a0', '#1d1d2b'], ['#118ab2', '#fff'], ['#8e44ad', '#fff'],
    ['#ff6b9d', '#1d1d2b'], ['#2a9d8f', '#fff'], ['#ef476f', '#fff'],
    ['#90e0ef', '#1d1d2b'], ['#3a0ca3', '#fff'], ['#b5e48c', '#1d1d2b']
  ];
  var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  var SPIN_MS = 6500;

  function easeOutQuart(t) {
    return 1 - Math.pow(1 - t, 4);
  }

  function colorsFor(n) {
    var L = PALETTE.length;
    var out = [];
    for (var i = 0; i < n; i++) out.push(i % L);
    if (n > 1 && out[n - 1] === out[0]) {
      for (var k = 0; k < L; k++) {
        if (k !== out[0] && k !== out[n - 2]) { out[n - 1] = k; break; }
      }
    }
    return out.map(function (k) { return PALETTE[k]; });
  }

  function ellipsize(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    var lo = 0, hi = text.length;
    while (lo < hi) {
      var mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + '…' : '';
  }

  function Wheel(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.off = document.createElement('canvas');
    this.opts = opts || {};
    this.rotation = 0;
    this.layout = Draw.buildLayout([]);
    this.signature = '';
    this.px = 0;      // canvas size in device pixels
    this.dpr = 1;
    this.spinning = null;
    this.lastSegId = undefined;

    var self = this;
    var box = canvas.parentElement;
    if (global.ResizeObserver) {
      new ResizeObserver(function () { self.resize(); }).observe(box);
    } else {
      global.addEventListener('resize', function () { self.resize(); });
    }
    document.addEventListener('visibilitychange', function () {
      // rAF pauses in hidden tabs: finish the spin instead of stalling.
      if (document.hidden && self.spinning) self.spinning.finish();
    });
    this.resize();
  }

  Wheel.prototype.setItems = function (items) {
    this.setLayout(Draw.buildLayout(items));
  };

  Wheel.prototype.setLayout = function (layout) {
    var sig = JSON.stringify(layout.segments.map(function (s) { return [s.id, s.name, s.tickets]; }));
    if (sig === this.signature) return;
    this.signature = sig;
    this.layout = layout;
    this.lastSegId = undefined;
    this.prerender();
    this.render();
  };

  Wheel.prototype.resize = function () {
    var box = this.canvas.parentElement.getBoundingClientRect();
    var css = Math.floor(Math.min(box.width, box.height));
    if (css <= 0) return;
    var dpr = global.devicePixelRatio || 1;
    var px = Math.round(css * dpr);
    if (px === this.px && dpr === this.dpr) return;
    this.dpr = dpr;
    this.px = px;
    this.canvas.style.width = css + 'px';
    this.canvas.style.height = css + 'px';
    this.canvas.width = px;
    this.canvas.height = px;
    this.prerender();
    this.render();
  };

  Wheel.prototype.radius = function () {
    return this.px / 2 - this.px * 0.045;
  };

  /** Draw the static wheel face once to an offscreen canvas. */
  Wheel.prototype.prerender = function () {
    var px = this.px;
    if (!px) return;
    var off = this.off;
    off.width = px;
    off.height = px;
    var ctx = off.getContext('2d');
    var c = px / 2;
    var R = this.radius();
    var segs = this.layout.segments;
    var dpr = this.dpr;

    ctx.clearRect(0, 0, px, px);
    ctx.save();
    ctx.translate(c, c);

    if (!segs.length) {
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fillStyle = '#2b2550';
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.6)';
      ctx.font = '600 ' + Math.round(R * 0.08) + 'px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Nincs résztvevő', 0, R * 0.45);
      ctx.restore();
      return;
    }

    var colors = colorsFor(segs.length);
    segs.forEach(function (s, i) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, s.start, s.end);
      ctx.closePath();
      ctx.fillStyle = colors[i][0];
      ctx.fill();
    });

    // Slice borders
    if (segs.length > 1 && segs.length <= 250) {
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = Math.max(1, 1.2 * dpr);
      segs.forEach(function (s) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(s.start) * R, Math.sin(s.start) * R);
        ctx.stroke();
      });
    }

    // Labels: sized by the slice's arc width, hidden when too thin.
    var hubR = R * 0.13;
    var maxFont = R * 0.085;
    var minFont = 10 * dpr;
    segs.forEach(function (s, i) {
      var arc = s.end - s.start;
      var arcW = arc * R * 0.78;
      var font = Math.min(maxFont, arcW * 0.72);
      if (segs.length === 1) font = maxFont;
      if (font < minFont) return;
      ctx.save();
      ctx.rotate((s.start + s.end) / 2);
      ctx.font = '700 ' + Math.round(font) + 'px ' + FONT;
      ctx.fillStyle = colors[i][1];
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      var maxW = R * 0.93 - hubR - R * 0.06;
      var text = ellipsize(ctx, s.name, maxW);
      if (text) ctx.fillText(text, R * 0.93, 0);
      ctx.restore();
    });

    // Rim
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.lineWidth = R * 0.025;
    ctx.strokeStyle = '#ffd166';
    ctx.stroke();

    ctx.restore();
  };

  Wheel.prototype.render = function () {
    var px = this.px;
    if (!px) return;
    var ctx = this.ctx;
    var c = px / 2;
    var R = this.radius();

    ctx.clearRect(0, 0, px, px);

    // Rotating face
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(this.rotation);
    ctx.drawImage(this.off, -c, -c);
    ctx.restore();

    // Hub
    ctx.beginPath();
    ctx.arc(c, c, R * 0.13, 0, TAU);
    var g = ctx.createRadialGradient(c - R * 0.04, c - R * 0.04, R * 0.01, c, c, R * 0.13);
    g.addColorStop(0, '#fff3c4');
    g.addColorStop(1, '#f0a500');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = R * 0.015;
    ctx.strokeStyle = '#1d1d2b';
    ctx.stroke();

    // Pointer (top, pointing down into the wheel)
    var tipY = c - R + R * 0.1;
    var baseY = c - R - R * 0.06;
    var half = R * 0.065;
    ctx.beginPath();
    ctx.moveTo(c, tipY);
    ctx.lineTo(c - half, baseY);
    ctx.lineTo(c + half, baseY);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = 8 * this.dpr;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2 * this.dpr;
    ctx.strokeStyle = '#e63946';
    ctx.stroke();

    this.reportSegment();
  };

  Wheel.prototype.reportSegment = function () {
    var seg = Draw.hitTest(this.layout, this.rotation);
    var id = seg ? seg.id : null;
    if (id !== this.lastSegId) {
      var first = this.lastSegId === undefined;
      this.lastSegId = id;
      if (this.opts.onSegmentChange) this.opts.onSegmentChange(seg, !!this.spinning && !first);
    }
  };

  /**
   * Animate so that wheel angle `theta` ends exactly under the pointer.
   * Resolves when the wheel has stopped.
   */
  Wheel.prototype.spinTo = function (theta, turns) {
    var self = this;
    if (this.spinning) this.spinning.finish();
    var start = this.rotation;
    var target = Draw.targetRotation(start, theta, turns);
    var t0 = performance.now();

    return new Promise(function (resolve) {
      var done = false;
      function finish() {
        if (done) return;
        done = true;
        self.rotation = target;        // exact, not interpolated
        self.render();
        self.rotation = Draw.mod(target, TAU);
        self.spinning = null;
        resolve();
      }
      function frame(now) {
        if (done) return;
        var t = Math.min(1, (now - t0) / SPIN_MS);
        if (t >= 1) { finish(); return; }
        self.rotation = start + (target - start) * easeOutQuart(t);
        self.render();
        requestAnimationFrame(frame);
      }
      self.spinning = { finish: finish };
      requestAnimationFrame(frame);
    });
  };

  global.Wheel = Wheel;
})(window);
