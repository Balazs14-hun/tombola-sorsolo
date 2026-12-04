/*
 * State – the single source of truth, persisted to localStorage on every
 * change. Draws are stored as events so undo only reverses that one event.
 */
(function (global) {
  'use strict';

  var KEY = 'tombola-sorsolo:v1';
  var SCHEMA = 1;
  var MAX_TICKETS = 100000;

  var state = empty();
  var readOnly = false;
  var saveError = null;
  var listeners = [];

  function empty() {
    return {
      schemaVersion: SCHEMA,
      participants: [], // {id, name, tickets}
      prizes: [],       // {id, name}  (ordered; "drawn" is derived from draws)
      draws: [],        // {id, prizeId, prizeName, participantId, winnerName, ticketIndex, totalTickets, revealed, status, time, undoneAt}
      backupAtWins: 0,  // number of won draws at the time of the last backup
      updatedAt: null
    };
  }

  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** Normalise a user-supplied name: no separators/newlines, NFC, single spaces. */
  function cleanName(s) {
    return String(s == null ? '' : s)
      .replace(/﻿/g, '')
      .normalize('NFC')
      .replace(/[;\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  function nameKey(name) {
    return cleanName(name).toLocaleLowerCase('hu');
  }

  function toCount(v) {
    var n = Math.floor(Number(v));
    if (!isFinite(n) || n < 0) return 0;
    return Math.min(n, MAX_TICKETS);
  }

  /** Validate / coerce arbitrary data (from storage or a backup) into state. */
  function normalize(d) {
    if (!d || typeof d !== 'object') throw new Error('Érvénytelen adat.');
    var s = empty();
    s.participants = (Array.isArray(d.participants) ? d.participants : [])
      .map(function (p) {
        return { id: String(p.id || uid()), name: cleanName(p.name), tickets: toCount(p.tickets) };
      })
      .filter(function (p) { return p.name; });
    s.prizes = (Array.isArray(d.prizes) ? d.prizes : [])
      .map(function (p) { return { id: String(p.id || uid()), name: cleanName(p.name) }; })
      .filter(function (p) { return p.name; });
    s.draws = (Array.isArray(d.draws) ? d.draws : []).map(function (x) {
      return {
        id: String(x.id || uid()),
        prizeId: x.prizeId != null ? String(x.prizeId) : null,
        prizeName: cleanName(x.prizeName),
        participantId: String(x.participantId || ''),
        winnerName: cleanName(x.winnerName),
        ticketIndex: Number.isInteger(x.ticketIndex) ? x.ticketIndex : null,
        totalTickets: Number.isInteger(x.totalTickets) ? x.totalTickets : null,
        revealed: x.revealed !== false,
        status: x.status === 'undone' ? 'undone' : 'won',
        time: x.time || null,
        undoneAt: x.undoneAt || null
      };
    });
    s.backupAtWins = toCount(d.backupAtWins);
    s.updatedAt = d.updatedAt || null;
    return s;
  }

  // ---------- persistence ----------

  function storageAvailable() {
    try {
      var k = KEY + ':probe';
      global.localStorage.setItem(k, '1');
      global.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  function load() {
    try {
      var raw = global.localStorage.getItem(KEY);
      if (!raw) return { restored: false };
      state = normalize(JSON.parse(raw));
      return { restored: true };
    } catch (e) {
      return { restored: false, error: e };
    }
  }

  function persist() {
    if (readOnly) return;
    state.updatedAt = new Date().toISOString();
    try {
      global.localStorage.setItem(KEY, JSON.stringify(state));
      saveError = null;
    } catch (e) {
      saveError = e;
    }
  }

  function commit() {
    persist();
    listeners.forEach(function (fn) { fn(); });
  }

  function subscribe(fn) {
    listeners.push(fn);
  }

  // ---------- derived ----------

  function findParticipant(id) {
    return state.participants.find(function (p) { return p.id === id; }) || null;
  }

  function findParticipantByName(name) {
    var k = nameKey(name);
    return state.participants.find(function (p) { return nameKey(p.name) === k; }) || null;
  }

  function wonDraws() {
    return state.draws.filter(function (d) { return d.status === 'won'; });
  }

  function prizeDraw(prizeId) {
    return state.draws.find(function (d) { return d.status === 'won' && d.prizeId === prizeId; }) || null;
  }

  function currentPrize() {
    return state.prizes.find(function (p) { return !prizeDraw(p.id); }) || null;
  }

  function remainingPrizes() {
    return state.prizes.filter(function (p) { return !prizeDraw(p.id); });
  }

  function pool() {
    return state.participants.filter(function (p) { return p.tickets > 0; });
  }

  function totalTickets() {
    return pool().reduce(function (s, p) { return s + p.tickets; }, 0);
  }

  function pendingReveal() {
    var last = state.draws[state.draws.length - 1];
    return last && last.status === 'won' && !last.revealed ? last : null;
  }

  // ---------- mutations ----------

  /** Add people; an existing name gets the tickets added. Returns counts. */
  function addParticipants(list) {
    var added = 0, merged = 0;
    list.forEach(function (item) {
      var name = cleanName(item.name);
      var tickets = toCount(item.tickets);
      if (!name) return;
      var existing = findParticipantByName(name);
      if (existing) {
        existing.tickets = Math.min(existing.tickets + tickets, MAX_TICKETS);
        merged++;
      } else {
        state.participants.push({ id: uid(), name: name, tickets: tickets });
        added++;
      }
    });
    commit();
    return { added: added, merged: merged };
  }

  function updateParticipant(id, changes) {
    var p = findParticipant(id);
    if (!p) return false;
    if (changes.name != null) {
      var name = cleanName(changes.name);
      var clash = findParticipantByName(name);
      if (!name || (clash && clash.id !== id)) { commit(); return false; }
      p.name = name;
    }
    if (changes.tickets != null) p.tickets = toCount(changes.tickets);
    commit();
    return true;
  }

  function removeParticipant(id) {
    state.participants = state.participants.filter(function (p) { return p.id !== id; });
    commit();
  }

  function addPrize(name) {
    name = cleanName(name);
    if (!name) return false;
    state.prizes.push({ id: uid(), name: name });
    commit();
    return true;
  }

  function updatePrize(id, name) {
    name = cleanName(name);
    var p = state.prizes.find(function (x) { return x.id === id; });
    if (!p || !name) { commit(); return false; }
    p.name = name;
    commit();
    return true;
  }

  function removePrize(id) {
    state.prizes = state.prizes.filter(function (p) { return p.id !== id; });
    commit();
  }

  function movePrize(id, dir) {
    var i = state.prizes.findIndex(function (p) { return p.id === id; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= state.prizes.length) return;
    var tmp = state.prizes[i];
    state.prizes[i] = state.prizes[j];
    state.prizes[j] = tmp;
    commit();
  }

  /**
   * Record a draw BEFORE the wheel animation: the winner loses one ticket
   * and the prize is marked as given. Saved immediately, so a refresh or
   * crash mid-spin cannot lose the result or allow a reroll.
   */
  function recordDraw(info) {
    var p = findParticipant(info.participantId);
    if (!p || p.tickets < 1) throw new Error('recordDraw: winner has no tickets');
    p.tickets -= 1;
    var draw = {
      id: uid(),
      prizeId: info.prizeId,
      prizeName: info.prizeName,
      participantId: p.id,
      winnerName: p.name,
      ticketIndex: info.ticketIndex,
      totalTickets: info.totalTickets,
      revealed: false,
      status: 'won',
      time: new Date().toISOString(),
      undoneAt: null
    };
    state.draws.push(draw);
    commit();
    return draw;
  }

  function markRevealed(drawId) {
    var d = state.draws.find(function (x) { return x.id === drawId; });
    if (d && !d.revealed) {
      d.revealed = true;
      commit();
    }
  }

  /** Reverse only the last won draw: ticket back, prize back to undrawn. */
  function undoLastDraw() {
    var won = wonDraws();
    var d = won[won.length - 1];
    if (!d) return null;
    var p = findParticipant(d.participantId);
    if (p) {
      p.tickets = Math.min(p.tickets + 1, MAX_TICKETS);
    } else {
      state.participants.push({ id: d.participantId || uid(), name: d.winnerName, tickets: 1 });
    }
    d.status = 'undone';
    d.revealed = true;
    d.undoneAt = new Date().toISOString();
    commit();
    return d;
  }

  function markBackup() {
    state.backupAtWins = wonDraws().length;
    commit();
  }

  function replaceAll(data) {
    state = normalize(data);
    state.backupAtWins = wonDraws().length;
    commit();
  }

  function reset() {
    state = empty();
    commit();
  }

  /** Reload from storage (used by a read-only second tab). */
  function reload() {
    load();
    listeners.forEach(function (fn) { fn(); });
  }

  global.State = {
    KEY: KEY,
    get data() { return state; },
    get saveError() { return saveError; },
    get readOnly() { return readOnly; },
    setReadOnly: function (v) { readOnly = !!v; },
    uid: uid,
    cleanName: cleanName,
    nameKey: nameKey,
    toCount: toCount,
    normalize: normalize,
    storageAvailable: storageAvailable,
    load: load,
    reload: reload,
    subscribe: subscribe,
    findParticipant: findParticipant,
    findParticipantByName: findParticipantByName,
    wonDraws: wonDraws,
    prizeDraw: prizeDraw,
    currentPrize: currentPrize,
    remainingPrizes: remainingPrizes,
    pool: pool,
    totalTickets: totalTickets,
    pendingReveal: pendingReveal,
    addParticipants: addParticipants,
    updateParticipant: updateParticipant,
    removeParticipant: removeParticipant,
    addPrize: addPrize,
    updatePrize: updatePrize,
    removePrize: removePrize,
    movePrize: movePrize,
    recordDraw: recordDraw,
    markRevealed: markRevealed,
    undoLastDraw: undoLastDraw,
    markBackup: markBackup,
    replaceAll: replaceAll,
    reset: reset
  };
})(window);
