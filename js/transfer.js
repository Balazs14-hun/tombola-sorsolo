/*
 * Transfer – plain-text list format (copy/paste via Messenger), bulk paste
 * parsing and CSV export. Pure functions; State is only used for helpers.
 *
 * Full format:
 *   #TOMBOLA v1
 *   [Résztvevők]
 *   Kovács Anna;3
 *   [Nyeremények]
 *   TV;kisorsolva;Kovács Anna
 *   Utalvány;
 *
 * Plain list (bulk add): one "Név;jegyek" per line; ; , or tab separators.
 */
(function (global) {
  'use strict';

  var HEADER = '#TOMBOLA v1';
  var SEC_PEOPLE = '[Résztvevők]';
  var SEC_PRIZES = '[Nyeremények]';
  var DRAWN = 'kisorsolva';

  function splitLines(text) {
    return String(text || '').replace(/﻿/g, '').normalize('NFC').split(/\r\n|\r|\n/);
  }

  /**
   * Parse "Név;3", "Név,3", "Név<TAB>3" or just "Név" (= 1 ticket).
   * The count is taken from after the LAST separator, so a comma inside a
   * name ("Kovács, Anna") is fine when no number follows.
   */
  function parseParticipantLine(line, allowZero) {
    var raw = line.trim();
    var idx = Math.max(raw.lastIndexOf(';'), raw.lastIndexOf('\t'), raw.lastIndexOf(','));
    var name = raw, tickets = 1;
    if (idx >= 0) {
      var sep = raw.charAt(idx);
      var countPart = raw.slice(idx + 1).trim();
      var namePart = raw.slice(0, idx);
      if (countPart === '') {
        name = namePart;
      } else if (/^\d+$/.test(countPart)) {
        name = namePart;
        tickets = parseInt(countPart, 10);
      } else if (sep === ',') {
        name = raw; // comma was part of the name
      } else {
        return { error: 'a jegyek száma nem egész szám: „' + countPart + '”' };
      }
    }
    name = global.State.cleanName(name);
    if (!name) return { error: 'hiányzó név' };
    if (tickets < (allowZero ? 0 : 1)) return { error: 'legalább 1 jegy kell' };
    if (tickets > 100000) return { error: 'túl sok jegy' };
    return { name: name, tickets: tickets };
  }

  /** Bulk paste: returns {items, errors[{line, message}]}. */
  function parseBulk(text) {
    var items = [], errors = [];
    splitLines(text).forEach(function (line, i) {
      if (!line.trim() || line.trim().charAt(0) === '#') return;
      var r = parseParticipantLine(line, false);
      if (r.error) errors.push({ line: i + 1, message: r.error });
      else items.push(r);
    });
    return { items: items, errors: errors };
  }

  function isFullFormat(text) {
    var first = splitLines(text).find(function (l) { return l.trim(); });
    return !!first && /^#\s*TOMBOLA\b/i.test(first.trim());
  }

  /**
   * Parse the full format into a state-shaped object (not yet normalised).
   * Returns {data, errors, summary}.
   */
  function parseFull(text) {
    var State = global.State;
    var errors = [];
    var people = [];   // {name, tickets}
    var prizes = [];   // {name, winner|null}
    var section = null;

    splitLines(text).forEach(function (line, i) {
      var t = line.trim();
      if (!t) return;
      if (t.charAt(0) === '#') return;
      if (/^\[\s*r[ée]sztvev/i.test(t)) { section = 'people'; return; }
      if (/^\[\s*nyerem/i.test(t)) { section = 'prizes'; return; }
      if (section === 'people') {
        var r = parseParticipantLine(t, true);
        if (r.error) errors.push({ line: i + 1, message: r.error });
        else people.push(r);
      } else if (section === 'prizes') {
        var parts = t.split(';');
        var name = State.cleanName(parts[0]);
        var status = (parts[1] || '').trim().toLocaleLowerCase('hu');
        var winner = State.cleanName(parts.slice(2).join(' '));
        if (!name) { errors.push({ line: i + 1, message: 'hiányzó nyeremény név' }); return; }
        if (status === '') {
          prizes.push({ name: name, winner: null });
        } else if (status.indexOf('kisorsol') === 0) {
          if (!winner) { errors.push({ line: i + 1, message: 'kisorsolt nyereménynél hiányzik a nyertes' }); return; }
          prizes.push({ name: name, winner: winner });
        } else {
          errors.push({ line: i + 1, message: 'ismeretlen állapot: „' + parts[1].trim() + '”' });
        }
      } else {
        errors.push({ line: i + 1, message: 'a sor nincs [Résztvevők] vagy [Nyeremények] szakaszban' });
      }
    });

    // Merge duplicate names (tickets add up).
    var participants = [];
    var byKey = {};
    people.forEach(function (p) {
      var k = State.nameKey(p.name);
      if (byKey[k]) byKey[k].tickets += p.tickets;
      else {
        byKey[k] = { id: State.uid(), name: p.name, tickets: p.tickets };
        participants.push(byKey[k]);
      }
    });

    var prizeList = [];
    var draws = [];
    prizes.forEach(function (pz) {
      var prize = { id: State.uid(), name: pz.name };
      prizeList.push(prize);
      if (pz.winner) {
        var k = State.nameKey(pz.winner);
        if (!byKey[k]) {
          // Winner with no remaining tickets that was not listed.
          byKey[k] = { id: State.uid(), name: pz.winner, tickets: 0 };
          participants.push(byKey[k]);
        }
        draws.push({
          id: State.uid(),
          prizeId: prize.id,
          prizeName: prize.name,
          participantId: byKey[k].id,
          winnerName: byKey[k].name,
          ticketIndex: null,
          totalTickets: null,
          revealed: true,
          status: 'won',
          time: null
        });
      }
    });

    return {
      data: { participants: participants, prizes: prizeList, draws: draws },
      errors: errors,
      summary: {
        people: participants.length,
        tickets: participants.reduce(function (s, p) { return s + p.tickets; }, 0),
        prizes: prizeList.length,
        drawn: draws.length
      }
    };
  }

  /** Serialise the current state to the full text format. */
  function serialize(state) {
    var lines = [HEADER, SEC_PEOPLE];
    state.participants.forEach(function (p) { lines.push(p.name + ';' + p.tickets); });
    lines.push(SEC_PRIZES);
    state.prizes.forEach(function (pz) {
      var d = state.draws.find(function (x) { return x.status === 'won' && x.prizeId === pz.id; });
      lines.push(d ? pz.name + ';' + DRAWN + ';' + d.winnerName : pz.name + ';');
    });
    return lines.join('\n');
  }

  // ---------- CSV ----------

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // CSV/formula injection guard
    if (/[";\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function formatTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleString('hu-HU');
  }

  /** Results as CSV for Hungarian Excel: BOM + ';' separator. */
  function toCsv(state) {
    var rows = [['Sorszám', 'Nyeremény', 'Nyertes', 'Időpont', 'Állapot']];
    var n = 0;
    state.draws.forEach(function (d) {
      if (d.status === 'won') n++;
      rows.push([
        d.status === 'won' ? n : '',
        d.prizeName,
        d.winnerName,
        formatTime(d.time),
        d.status === 'won' ? 'nyert' : 'visszavonva'
      ]);
    });
    return '﻿' + rows.map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n');
  }

  global.Transfer = {
    HEADER: HEADER,
    parseParticipantLine: parseParticipantLine,
    parseBulk: parseBulk,
    isFullFormat: isFullFormat,
    parseFull: parseFull,
    serialize: serialize,
    toCsv: toCsv,
    formatTime: formatTime
  };
})(window);
