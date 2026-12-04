/*
 * Draw – fair weighted selection and wheel geometry.
 * Pure functions only, so they can be tested in test.html.
 *
 * Angles are canvas angles: 0 = 3 o'clock, increasing clockwise.
 * The pointer sits at the top of the wheel (-π/2).
 */
(function (global) {
  'use strict';

  var TAU = Math.PI * 2;
  var POINTER = -Math.PI / 2;
  var UINT32_RANGE = 4294967296; // 2^32

  function mod(x, m) {
    return ((x % m) + m) % m;
  }

  function randomUint32() {
    var a = new Uint32Array(1);
    global.crypto.getRandomValues(a);
    return a[0];
  }

  /**
   * Uniform random integer in [0, n) using crypto RNG with rejection
   * sampling, so there is no modulo bias.
   */
  function pickTicket(n, rng) {
    rng = rng || randomUint32;
    if (!(Number.isInteger(n) && n > 0)) {
      throw new Error('pickTicket: invalid ticket count ' + n);
    }
    var limit = Math.floor(UINT32_RANGE / n) * n;
    for (;;) {
      var x = rng();
      if (x < limit) return x % n;
    }
  }

  /** Uniform random float in [0, 1). */
  function randomUnit(rng) {
    return (rng || randomUint32)() / UINT32_RANGE;
  }

  /** Number of full extra turns for a spin: 5..8. */
  function randomTurns(rng) {
    return 5 + pickTicket(4, rng);
  }

  /**
   * Build the single shared geometry used by the renderer, the hit-test and
   * the spin target. items: [{id, name, tickets}] — entries with < 1 ticket
   * are skipped. Each ticket occupies an equal angle.
   */
  function buildLayout(items) {
    var pool = items.filter(function (it) { return it.tickets > 0; });
    var total = pool.reduce(function (sum, it) { return sum + it.tickets; }, 0);
    var cum = 0;
    var segments = pool.map(function (it) {
      var seg = {
        id: it.id,
        name: it.name,
        tickets: it.tickets,
        firstTicket: cum,
        start: TAU * cum / total
      };
      cum += it.tickets;
      seg.end = TAU * cum / total;
      return seg;
    });
    return { total: total, segments: segments };
  }

  /** The segment that owns ticket number idx (0-based). */
  function segmentForTicket(layout, idx) {
    var segs = layout.segments;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (idx >= s.firstTicket && idx < s.firstTicket + s.tickets) return s;
    }
    return null;
  }

  /**
   * Where on the wheel (wheel coordinates) to stop: inside the drawn ticket's
   * own sub-slice, at least 15% of a ticket's width away from its edges.
   */
  function landingAngle(ticketIndex, total, u) {
    return TAU * (ticketIndex + 0.15 + 0.7 * u) / total;
  }

  /**
   * Final rotation so that wheel angle `theta` ends up under the pointer,
   * after `turns` extra full clockwise turns.
   */
  function targetRotation(rNow, theta, turns) {
    return rNow + turns * TAU + mod(POINTER - theta - rNow, TAU);
  }

  /** Wheel-coordinate angle currently under the pointer for rotation r. */
  function wheelAngleAtPointer(r) {
    return mod(POINTER - r, TAU);
  }

  /** The segment under the pointer for rotation r. */
  function hitTest(layout, r) {
    var segs = layout.segments;
    if (!segs.length) return null;
    var a = wheelAngleAtPointer(r);
    for (var i = 0; i < segs.length; i++) {
      if (a >= segs[i].start && a < segs[i].end) return segs[i];
    }
    return segs[segs.length - 1]; // a === TAU edge case from rounding
  }

  global.Draw = {
    TAU: TAU,
    POINTER: POINTER,
    mod: mod,
    randomUint32: randomUint32,
    pickTicket: pickTicket,
    randomUnit: randomUnit,
    randomTurns: randomTurns,
    buildLayout: buildLayout,
    segmentForTicket: segmentForTicket,
    landingAngle: landingAngle,
    targetRotation: targetRotation,
    wheelAngleAtPointer: wheelAngleAtPointer,
    hitTest: hitTest
  };
})(window);
