/*
 * App – UI wiring, spin flow, keyboard handling, locks and safety features.
 */
(function (global) {
  'use strict';

  var APP_VERSION = '1.1.0';
  var BACKUP_REMIND_AFTER = 3; // won draws since the last backup
  var MODAL_GUARD_MS = 800;

  var State = global.State, Draw = global.Draw, Transfer = global.Transfer, Effects = global.Effects;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var wheel = null;
  var isSpinning = false;
  var spinningDraw = null;       // {prizeId, prizeName} of the draw being animated
  var resultsView = false;       // presentation-mode results screen instead of the wheel
  var modalDraw = null;          // draw shown in the winner modal
  var modalGuardUntil = 0;
  var textModalMode = null;      // 'paste' | 'show' | null
  var pastePreview = null;       // parsed paste awaiting confirmation
  var renderQueued = false;
  var filterText = '';
  var restoreInfo = null;
  var storageOk = true;
  var wakeLock = null;

  // ---------- helpers ----------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'text') node.textContent = v;
        else if (k === 'class') node.className = v;
        else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, v);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function isLocked() {
    return isSpinning || !!modalDraw || State.readOnly;
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function stamp() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  function pct(tickets, total) {
    if (!total || !tickets) return '0%';
    var v = tickets / total * 100;
    return (v < 1 ? v.toFixed(2) : v.toFixed(1)).replace('.', ',') + '%';
  }

  // ---------- rendering ----------

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      render();
    });
  }

  /** Re-render while keeping focus in the field the user is in. */
  function render() {
    var active = document.activeElement;
    var focusKey = active && active.getAttribute && active.getAttribute('data-focus');
    var selStart = null, selEnd = null;
    try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch (e) { /* number inputs */ }

    var locked = isLocked();
    document.body.classList.toggle('locked', locked);
    $('#panel-fieldset').disabled = locked;

    document.body.classList.toggle('show-results', resultsView);
    $('#btn-results-view').disabled = locked;
    renderHeader();
    renderStage();
    // While the wheel turns the draw is already saved, but nothing on screen
    // may reveal it (badges, ticket counts, next prize) until it stops.
    if (spinningDraw) return;
    renderPeople();
    renderPrizes();
    renderResults();
    renderResultsView();
    renderBanners();

    // Wheel stays frozen on the spin snapshot until the winner modal closes.
    if (!isSpinning && !modalDraw) wheel.setItems(State.pool());

    if (focusKey) {
      var again = document.querySelector('[data-focus="' + focusKey + '"]');
      if (again && again !== document.activeElement) {
        again.focus();
        try { if (selStart != null) again.setSelectionRange(selStart, selEnd); } catch (e) { /* ignore */ }
      }
    }
  }

  function renderHeader() {
    var s = State.data;
    var prize = State.currentPrize();
    if (spinningDraw) {
      prize = s.prizes.find(function (p) { return p.id === spinningDraw.prizeId; }) || { name: spinningDraw.prizeName };
    }
    var box = $('#now-drawing');
    box.textContent = '';
    if (!s.prizes.length) {
      box.appendChild(el('span', { class: 'muted', text: 'Adj hozzá nyereményeket a sorsoláshoz' }));
    } else if (prize && !spinningDraw && !State.pool().length && State.wonDraws().length) {
      box.appendChild(el('strong', { text: 'Elfogytak a jegyek – vége a sorsolásnak! 🎉' }));
    } else if (prize) {
      var idx = s.prizes.indexOf(prize) + 1;
      box.appendChild(el('span', { class: 'label', text: 'Most sorsolunk (' + idx + '/' + s.prizes.length + '):' }));
      box.appendChild(el('strong', { text: prize.name }));
    } else {
      box.appendChild(el('strong', { text: 'Minden nyereményt kisorsoltunk! 🎉' }));
    }
    $('#btn-mute').textContent = Effects.isMuted() ? '🔇' : '🔊';
    $('#btn-mute').title = Effects.isMuted() ? 'Hang bekapcsolása' : 'Hang kikapcsolása';
  }

  function spinBlocker() {
    var s = State.data;
    if (State.readOnly) return 'Ez a lap csak olvasható.';
    if (!s.prizes.length) return 'Adj hozzá legalább egy nyereményt a Nyeremények fülön.';
    if (!State.currentPrize()) return 'Minden nyeremény gazdára talált.';
    if (!State.pool().length) return 'Nincs résztvevő jeggyel. Adj hozzá résztvevőket.';
    return null;
  }

  function renderStage() {
    var btn = $('#btn-spin');
    if (spinningDraw) {
      btn.disabled = true;
      $('#spin-hint').textContent = 'Pörög…';
      return;
    }
    var blocker = spinBlocker();
    btn.disabled = !!blocker || isLocked();
    $('#spin-hint').textContent = blocker || 'vagy nyomd meg a Szóközt';
    var rem = State.remainingPrizes();
    var remBox = $('#remaining');
    remBox.textContent = '';
    if (State.data.prizes.length) {
      remBox.appendChild(el('span', { text: 'Hátralévő nyeremények: ' + rem.length }));
      if (rem.length > 1) {
        remBox.appendChild(el('span', { class: 'muted', text: ' · következő: ' + rem[1].name }));
      }
    }
  }

  function renderPeople() {
    var s = State.data;
    var total = State.totalTickets();
    $('#totals').textContent = s.participants.length + ' fő · ' + total + ' jegy';
    var list = $('#people-list');
    list.textContent = '';
    var f = State.nameKey(filterText);
    var shown = s.participants.filter(function (p) { return !f || State.nameKey(p.name).indexOf(f) >= 0; });
    if (!s.participants.length) {
      list.appendChild(el('p', { class: 'empty', text: 'Még nincs résztvevő. Add hozzá őket fent, vagy illeszd be a listát.' }));
      return;
    }
    if (!shown.length) {
      list.appendChild(el('p', { class: 'empty', text: 'Nincs találat.' }));
      return;
    }
    shown.forEach(function (p) {
      var wins = State.wonDraws().filter(function (d) { return d.participantId === p.id; }).length;
      var row = el('div', { class: 'row person' + (p.tickets === 0 ? ' out' : '') }, [
        el('input', {
          class: 'name-input', value: p.name, maxlength: '80', 'aria-label': 'Név',
          'data-focus': 'p-name-' + p.id,
          onchange: function (e) {
            if (!State.updateParticipant(p.id, { name: e.target.value })) {
              toast('Érvénytelen vagy már létező név.');
            }
          }
        }),
        wins ? el('span', { class: 'badge', title: 'Nyert nyeremények', text: '🏆' + wins }) : null,
        el('button', {
          class: 'mini', title: 'Egy jeggyel kevesebb', text: '−', type: 'button',
          onclick: function () { State.updateParticipant(p.id, { tickets: Math.max(0, p.tickets - 1) }); }
        }),
        el('input', {
          class: 'num', type: 'number', min: '0', step: '1', value: String(p.tickets), 'aria-label': 'Jegyek',
          'data-focus': 'p-t-' + p.id,
          onchange: function (e) {
            var v = e.target.value;
            if (!/^\d+$/.test(String(v).trim())) { toast('A jegyek száma egész szám legyen.'); scheduleRender(); return; }
            State.updateParticipant(p.id, { tickets: parseInt(v, 10) });
          }
        }),
        el('button', {
          class: 'mini', title: 'Egy jeggyel több', text: '+', type: 'button',
          onclick: function () { State.updateParticipant(p.id, { tickets: p.tickets + 1 }); }
        }),
        el('span', { class: 'chance', title: 'Nyerési esély a következő húzásnál', text: p.tickets ? pct(p.tickets, total) : 'kifogyott' }),
        el('button', {
          class: 'mini danger', title: 'Törlés', text: '×', type: 'button',
          onclick: function () {
            if (confirm('Törlöd: ' + p.name + ' (' + p.tickets + ' jegy)?')) State.removeParticipant(p.id);
          }
        })
      ]);
      list.appendChild(row);
    });
  }

  function renderPrizes() {
    var s = State.data;
    var list = $('#prize-list');
    list.textContent = '';
    $('#prize-totals').textContent = s.prizes.length + ' nyeremény · ' + State.remainingPrizes().length + ' hátra';
    if (!s.prizes.length) {
      list.appendChild(el('p', { class: 'empty', text: 'Még nincs nyeremény. A sorsolás sorrendjében add meg őket.' }));
      return;
    }
    var current = State.currentPrize();
    s.prizes.forEach(function (pz, i) {
      var d = State.prizeDraw(pz.id);
      var row = el('div', { class: 'row prize' + (d ? ' drawn' : '') + (current === pz ? ' current' : '') }, [
        el('span', { class: 'idx', text: (i + 1) + '.' }),
        el('input', {
          class: 'name-input', value: pz.name, maxlength: '80', 'aria-label': 'Nyeremény',
          'data-focus': 'z-name-' + pz.id,
          onchange: function (e) { State.updatePrize(pz.id, e.target.value); }
        }),
        el('span', { class: 'status', text: d ? '🏆 ' + d.winnerName : (current === pz ? '◀ következik' : '') }),
        el('button', { class: 'mini', title: 'Feljebb', text: '↑', type: 'button', disabled: i === 0, onclick: function () { State.movePrize(pz.id, -1); } }),
        el('button', { class: 'mini', title: 'Lejjebb', text: '↓', type: 'button', disabled: i === s.prizes.length - 1, onclick: function () { State.movePrize(pz.id, 1); } }),
        el('button', {
          class: 'mini danger', title: 'Törlés', text: '×', type: 'button',
          onclick: function () {
            var msg = d ? 'Ezt a nyereményt már kisorsoltuk (' + d.winnerName + '). Biztosan törlöd a listából? Az eredmények között megmarad.' : 'Törlöd: ' + pz.name + '?';
            if (confirm(msg)) State.removePrize(pz.id);
          }
        })
      ]);
      list.appendChild(row);
    });
  }

  function renderResults() {
    var s = State.data;
    var list = $('#results-list');
    list.textContent = '';
    if (!s.draws.length) {
      list.appendChild(el('p', { class: 'empty', text: 'Még nem volt sorsolás.' }));
    } else {
      var n = 0;
      s.draws.forEach(function (d) {
        var won = d.status === 'won';
        if (won) n++;
        list.appendChild(el('div', { class: 'row result' + (won ? '' : ' undone') }, [
          el('span', { class: 'idx', text: won ? n + '.' : '–' }),
          el('span', { class: 'prize-name', text: d.prizeName }),
          el('span', { class: 'winner', text: d.winnerName }),
          el('span', { class: 'time', text: won ? (d.time ? new Date(d.time).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }) : '') : 'visszavonva' })
        ]));
      });
    }
    $('#btn-undo').disabled = !State.wonDraws().length;
    $('#btn-csv').disabled = !s.draws.length;
  }

  /** Big projector-friendly list: every prize in order with its winner. */
  function renderResultsView() {
    var s = State.data;
    var list = $('#results-view-list');
    list.textContent = '';
    var shownDraws = {};
    var n = 0;
    function item(prizeName, winnerName) {
      n++;
      list.appendChild(el('li', { class: winnerName ? '' : 'pending' }, [
        el('span', { class: 'rv-idx', text: n + '.' }),
        el('span', { class: 'rv-prize', text: prizeName }),
        el('span', { class: 'rv-winner', text: winnerName || 'sorsolásra vár' })
      ]));
    }
    s.prizes.forEach(function (pz) {
      var d = State.prizeDraw(pz.id);
      if (d) shownDraws[d.id] = true;
      item(pz.name, d ? d.winnerName : null);
    });
    // Won draws whose prize was later removed from the list.
    State.wonDraws().forEach(function (d) {
      if (!shownDraws[d.id]) item(d.prizeName, d.winnerName);
    });
    list.classList.toggle('two-col', n > 12); // long lists fit a projector without scrolling
    if (!n) list.appendChild(el('li', { class: 'pending' }, [el('span', { class: 'rv-prize', text: 'Még nincs nyeremény.' })]));
  }

  /** No more draws possible: every prize is drawn, or no tickets are left. */
  function raffleFinished() {
    return State.data.prizes.length > 0 && (!State.currentPrize() || !State.pool().length);
  }

  function setResultsView(on) {
    if (on && isLocked()) return; // never hide a spin or a winner reveal
    resultsView = !!on && document.body.classList.contains('presenting');
    render();
    if (resultsView) $('#btn-results-back').focus();
    else setTimeout(function () { wheel.resize(); }, 30);
  }

  function renderBanners() {
    var box = $('#banners');
    box.textContent = '';
    function banner(kind, text, action) {
      box.appendChild(el('div', { class: 'banner ' + kind }, [
        el('span', { text: text }),
        action ? el('button', { class: 'btn small', type: 'button', text: action.label, onclick: action.fn }) : null
      ]));
    }
    if (!storageOk) {
      banner('error', 'A böngésző nem engedi az adatok mentését (privát ablak vagy tiltott tárhely?). Frissítéskor vagy bezáráskor minden elveszhet! Használj normál ablakot.');
    }
    if (State.saveError) {
      banner('error', 'A mentés nem sikerült: ' + (State.saveError.message || State.saveError) + '. Készíts biztonsági mentést!', { label: 'Mentés fájlba', fn: exportJson });
    }
    if (State.readOnly) {
      banner('warn', 'Az alkalmazás egy másik lapon is nyitva van – ez a lap csak olvasható. Zárd be a másikat, majd frissítsd ezt az oldalt.');
    }
    if (restoreInfo) {
      banner('ok', restoreInfo, { label: 'OK', fn: function () { restoreInfo = null; scheduleRender(); } });
    }
    var since = State.wonDraws().length - State.data.backupAtWins;
    if (!State.readOnly && since >= BACKUP_REMIND_AFTER) {
      banner('info', 'Az utolsó biztonsági mentés óta ' + since + ' sorsolás történt.', { label: 'Lista másolása', fn: copyList });
    }
  }

  // ---------- spin flow ----------

  function spin() {
    if (isSpinning || modalDraw || State.readOnly) return;
    if (spinBlocker()) return;
    Effects.unlock();

    var prize = State.currentPrize();
    var layout = Draw.buildLayout(State.pool().map(function (p) {
      return { id: p.id, name: p.name, tickets: p.tickets };
    }));
    wheel.setLayout(layout);

    var ticketIndex = Draw.pickTicket(layout.total);
    var seg = Draw.segmentForTicket(layout, ticketIndex);
    var theta = Draw.landingAngle(ticketIndex, layout.total, Draw.randomUnit());

    // Commit the result BEFORE animating (refresh/crash safe, no rerolls).
    isSpinning = true;
    spinningDraw = { prizeId: prize.id, prizeName: prize.name };
    var draw = State.recordDraw({
      prizeId: prize.id,
      prizeName: prize.name,
      participantId: seg.id,
      ticketIndex: ticketIndex,
      totalTickets: layout.total
    });
    render();

    wheel.spinTo(theta, Draw.randomTurns()).then(function () {
      var landed = Draw.hitTest(layout, wheel.rotation);
      if (!landed || landed.id !== seg.id) {
        console.error('Wheel landed on', landed, 'but the drawn winner is', seg);
      }
      isSpinning = false;
      spinningDraw = null;
      showWinner(draw);
    });
  }

  function showWinner(draw) {
    modalDraw = draw;
    $('#winner-prize').textContent = draw.prizeName;
    $('#winner-name').textContent = draw.winnerName;
    var p = State.findParticipant(draw.participantId);
    $('#winner-left').textContent = p
      ? (p.tickets > 0 ? 'Még ' + p.tickets + ' jegye maradt a játékban.' : 'Elfogyott minden jegye.')
      : '';
    var next = State.currentPrize();
    var nextBtn = $('#btn-next');
    nextBtn.hidden = !next || !State.pool().length;
    nextBtn.textContent = next ? 'Következő sorsolás: ' + next.name : 'Következő sorsolás';

    var modal = $('#winner-modal');
    modal.hidden = false;
    modalGuardUntil = performance.now() + MODAL_GUARD_MS;
    $$('#winner-modal button').forEach(function (b) { b.disabled = true; });
    setTimeout(function () {
      $$('#winner-modal button').forEach(function (b) { b.disabled = false; });
      (nextBtn.hidden ? $('#btn-close') : nextBtn).focus();
    }, MODAL_GUARD_MS);

    Effects.celebrate();
    render();
  }

  function closeWinner() {
    if (!modalDraw || performance.now() < modalGuardUntil) return false;
    // Only now is the draw "revealed": a refresh/crash before this point
    // (mid-spin or with the modal open) brings the winner modal back.
    State.markRevealed(modalDraw.id);
    modalDraw = null;
    $('#winner-modal').hidden = true;
    // After the last prize, the projector switches to the results screen.
    if (document.body.classList.contains('presenting') && raffleFinished()) {
      resultsView = true;
    }
    render();
    if (resultsView) $('#btn-results-back').focus();
    return true;
  }

  function nextDraw() {
    if (!closeWinner()) return;
    spin();
  }

  // ---------- actions ----------

  function addPerson(e) {
    e.preventDefault();
    var name = $('#in-person-name').value;
    var tickets = $('#in-person-tickets').value;
    if (!State.cleanName(name)) { toast('Adj meg egy nevet.'); return; }
    if (!/^\d+$/.test(String(tickets).trim()) || parseInt(tickets, 10) < 1) { toast('Legalább 1 jegy kell.'); return; }
    var r = State.addParticipants([{ name: name, tickets: parseInt(tickets, 10) }]);
    toast(r.merged ? 'Meglévő névhez hozzáadva.' : 'Hozzáadva.');
    $('#in-person-name').value = '';
    $('#in-person-tickets').value = '1';
    $('#in-person-name').focus();
  }

  function bulkAdd() {
    var text = $('#in-bulk').value;
    var errBox = $('#bulk-errors');
    errBox.textContent = '';
    if (Transfer.isFullFormat(text)) {
      errBox.textContent = 'Ez egy teljes lista (#TOMBOLA). A Mentés fülön a „Lista beillesztése” gombbal töltsd be.';
      return;
    }
    var r = Transfer.parseBulk(text);
    if (r.errors.length) {
      r.errors.forEach(function (e) { errBox.appendChild(el('div', { text: e.line + '. sor: ' + e.message })); });
      errBox.appendChild(el('div', { class: 'muted', text: 'Javítsd a hibás sorokat, aztán próbáld újra. Semmi nem lett hozzáadva.' }));
      return;
    }
    if (!r.items.length) { toast('Nincs mit hozzáadni.'); return; }
    var res = State.addParticipants(r.items);
    $('#in-bulk').value = '';
    toast(res.added + ' új résztvevő' + (res.merged ? ', ' + res.merged + ' meglévőhöz hozzáadva' : '') + '.');
  }

  function addPrize(e) {
    e.preventDefault();
    var input = $('#in-prize-name');
    if (!State.addPrize(input.value)) { toast('Adj meg egy nyeremény nevet.'); return; }
    input.value = '';
    input.focus();
  }

  function undoLast() {
    var won = State.wonDraws();
    var d = won[won.length - 1];
    if (!d) return;
    if (!confirm('Visszavonod az utolsó sorsolást?\n\n' + d.prizeName + ' – ' + d.winnerName + '\n\n' + d.winnerName + ' visszakapja a jegyét, a nyeremény újra sorsolható lesz.')) return;
    State.undoLastDraw();
    toast('Visszavonva.');
  }

  function exportCsv() {
    download('tombola-eredmenyek_' + stamp() + '.csv', Transfer.toCsv(State.data), 'text/csv;charset=utf-8');
  }

  function exportJson() {
    var data = JSON.parse(JSON.stringify(State.data));
    data.app = 'tombola-sorsolo';
    data.appVersion = APP_VERSION;
    download('tombola-mentes_' + stamp() + '.json', JSON.stringify(data, null, 2), 'application/json');
    if (!State.readOnly) State.markBackup();
    toast('Mentés letöltve.');
  }

  function importJsonFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = State.normalize(JSON.parse(String(reader.result).replace(/^﻿/, '')));
        var msg = 'Betöltöd ezt a mentést? A jelenlegi adatok lecserélődnek.\n\n' +
          data.participants.length + ' résztvevő, ' + data.prizes.length + ' nyeremény, ' +
          data.draws.filter(function (d) { return d.status === 'won'; }).length + ' kisorsolva.';
        if (!confirm(msg)) return;
        State.replaceAll(data);
        toast('Mentés betöltve.');
      } catch (e) {
        alert('Nem sikerült beolvasni a fájlt: ' + e.message);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function copyList() {
    var text = Transfer.serialize(State.data);
    var done = function () {
      if (!State.readOnly) State.markBackup();
      toast('Lista a vágólapon – küldd el Messengeren.');
    };
    if (navigator.clipboard && global.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { openTextModal('show', text); });
    } else {
      openTextModal('show', text);
    }
  }

  function resetAll() {
    if (State.data.participants.length || State.data.prizes.length) {
      if (confirm('Előtte letöltsünk egy biztonsági mentést? (Ajánlott)')) exportJson();
    }
    if (!confirm('Biztosan új tombolát kezdesz? Minden résztvevő, nyeremény és eredmény törlődik.')) return;
    State.reset();
    toast('Új tombola – minden törölve.');
  }

  // ---------- text modal (paste / show) ----------

  function openTextModal(mode, text) {
    textModalMode = mode;
    pastePreview = null;
    var ta = $('#text-area');
    ta.value = text || '';
    ta.readOnly = mode === 'show';
    $('#text-title').textContent = mode === 'show' ? 'Lista másolása' : 'Lista beillesztése';
    $('#text-help').textContent = mode === 'show'
      ? 'Jelöld ki és másold ki a szöveget (Ctrl+A, Ctrl+C), majd küldd el.'
      : 'Illeszd be a kapott listát (#TOMBOLA v1 …). Betöltés előtt megmutatjuk, mi kerül be. Egyszerű „Név;jegyek” lista is jó – az hozzáadódik a résztvevőkhöz.';
    $('#text-preview').textContent = '';
    $('#btn-text-ok').hidden = mode === 'show';
    $('#btn-text-copy').hidden = mode !== 'show';
    $('#btn-text-ok').disabled = true;
    $('#text-modal').hidden = false;
    ta.focus();
    if (mode === 'show') ta.select();
    else updatePastePreview();
  }

  function closeTextModal() {
    textModalMode = null;
    pastePreview = null;
    $('#text-modal').hidden = true;
  }

  function updatePastePreview() {
    if (textModalMode !== 'paste') return;
    var text = $('#text-area').value;
    var box = $('#text-preview');
    var ok = $('#btn-text-ok');
    box.textContent = '';
    pastePreview = null;
    ok.disabled = true;
    if (!text.trim()) return;

    var full = Transfer.isFullFormat(text);
    var r = full ? Transfer.parseFull(text) : Transfer.parseBulk(text);
    if (r.errors.length) {
      box.appendChild(el('div', { class: 'error', text: 'Hibás sorok – javítsd őket:' }));
      r.errors.slice(0, 12).forEach(function (e) { box.appendChild(el('div', { class: 'error', text: e.line + '. sor: ' + e.message })); });
      if (r.errors.length > 12) box.appendChild(el('div', { class: 'error', text: '… és még ' + (r.errors.length - 12) + ' hiba.' }));
      return;
    }
    if (full) {
      var s = r.summary;
      box.appendChild(el('div', { class: 'ok', text: s.people + ' résztvevő (' + s.tickets + ' jegy), ' + s.prizes + ' nyeremény, ' + s.drawn + ' kisorsolva.' }));
      box.appendChild(el('div', { class: 'warn', text: 'Betöltéskor a jelenlegi adatok LECSERÉLŐDNEK.' }));
      ok.textContent = 'Betöltés (csere)';
    } else {
      if (!r.items.length) return;
      box.appendChild(el('div', { class: 'ok', text: r.items.length + ' sor hozzáadása a résztvevőkhöz (meglévő névnél a jegyek összeadódnak).' }));
      ok.textContent = 'Hozzáadás';
    }
    pastePreview = { full: full, result: r };
    ok.disabled = State.readOnly || isLocked();
  }

  function confirmPaste() {
    if (!pastePreview || isLocked()) return;
    if (pastePreview.full) {
      State.replaceAll(pastePreview.result.data);
      toast('Lista betöltve.');
    } else {
      var res = State.addParticipants(pastePreview.result.items);
      toast(res.added + ' új résztvevő' + (res.merged ? ', ' + res.merged + ' meglévőhöz hozzáadva' : '') + '.');
    }
    closeTextModal();
  }

  function copyFromTextModal() {
    var ta = $('#text-area');
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (ok) {
      if (!State.readOnly) State.markBackup();
      toast('Vágólapra másolva.');
      closeTextModal();
    } else {
      toast('Nyomd meg a Ctrl+C-t a másoláshoz.');
    }
  }

  // ---------- presentation / fullscreen ----------

  function togglePresent() {
    var on = !document.body.classList.contains('presenting');
    document.body.classList.toggle('presenting', on);
    // Re-entering presentation after the raffle is over goes straight to the
    // results (e.g. after Esc closed the last popup and left fullscreen).
    resultsView = on && !isLocked() && raffleFinished();
    render();
    try {
      if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(function () { /* still presenting */ });
      } else if (!on && document.fullscreenElement) {
        document.exitFullscreen();
      }
    } catch (e) { /* ignore */ }
    setTimeout(function () { wheel.resize(); }, 50);
  }

  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && document.body.classList.contains('presenting')) {
      document.body.classList.remove('presenting');
      resultsView = false;
      render();
      setTimeout(function () { wheel.resize(); }, 50);
    }
  });

  // ---------- keyboard ----------

  function isTypingTarget(t) {
    if (!t || !t.tagName) return false;
    var tag = t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return true;
    if (tag === 'INPUT') {
      var type = (t.type || 'text').toLowerCase();
      return ['button', 'submit', 'checkbox', 'radio', 'reset', 'file'].indexOf(type) < 0;
    }
    return false;
  }

  function onKeyDown(e) {
    if (textModalMode) {
      if (e.key === 'Escape') { e.preventDefault(); closeTextModal(); }
      return;
    }
    if (modalDraw) {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'Escape') closeWinner();
        else if (!$('#btn-next').hidden) nextDraw();
        else closeWinner();
      }
      return;
    }
    if (resultsView) {
      // Space / Enter / Backspace = back to the wheel; arrows/Page keys scroll the list.
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'Backspace') {
        e.preventDefault();
        if (!e.repeat) setResultsView(false);
      } else {
        var step = { ArrowDown: 80, ArrowUp: -80, PageDown: 400, PageUp: -400 }[e.key];
        if (step) { e.preventDefault(); $('#results-view-list').scrollBy({ top: step, behavior: 'smooth' }); }
      }
      return;
    }
    if (e.key === ' ' || e.code === 'Space') {
      if (isTypingTarget(e.target)) return;
      e.preventDefault(); // also stops a focused button from being "clicked"
      if (e.repeat) return;
      spin();
    }
  }

  // ---------- safety: other tabs, wake lock, storage ----------

  function setupTabGuard() {
    try {
      var bc = new BroadcastChannel('tombola-sorsolo');
      bc.onmessage = function (e) {
        var msg = e.data || {};
        if (msg.type === 'hello' && !State.readOnly) bc.postMessage({ type: 'here' });
        else if (msg.type === 'here' && !State.readOnly && !isSpinning && !modalDraw && performance.now() < 3000) {
          State.setReadOnly(true);
          render();
        }
      };
      bc.postMessage({ type: 'hello' });
    } catch (e) { /* not supported – ignore */ }

    global.addEventListener('storage', function (e) {
      if (e.key === State.KEY && State.readOnly) State.reload();
    });
  }

  function requestWakeLock() {
    if (!('wakeLock' in navigator) || document.hidden) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
    }).catch(function () { /* not allowed – ignore */ });
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !wakeLock) requestWakeLock();
  });

  // ---------- init ----------

  function bind() {
    $('#btn-spin').addEventListener('click', function (e) { e.currentTarget.blur(); spin(); });
    $('#wheel-box').addEventListener('click', function () { spin(); });
    $('#btn-close').addEventListener('click', closeWinner);
    $('#btn-next').addEventListener('click', nextDraw);
    $('#btn-mute').addEventListener('click', function () {
      Effects.setMuted(!Effects.isMuted());
      Effects.unlock();
      renderHeader();
    });
    $('#btn-present').addEventListener('click', togglePresent);
    $('#btn-exit-present').addEventListener('click', togglePresent);
    $('#btn-results-view').addEventListener('click', function () { setResultsView(true); });
    $('#btn-results-back').addEventListener('click', function () { setResultsView(false); });

    $$('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        $$('.tab').forEach(function (t) { t.classList.toggle('active', t === tab); t.setAttribute('aria-selected', t === tab); });
        $$('.tab-pane').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-pane') === tab.getAttribute('data-tab')); });
      });
    });

    $('#form-add-person').addEventListener('submit', addPerson);
    $('#btn-bulk-add').addEventListener('click', bulkAdd);
    $('#in-filter').addEventListener('input', function (e) { filterText = e.target.value; renderPeople(); });
    $('#form-add-prize').addEventListener('submit', addPrize);

    $('#btn-undo').addEventListener('click', undoLast);
    $('#btn-csv').addEventListener('click', exportCsv);
    $('#btn-copy-list').addEventListener('click', copyList);
    $('#btn-paste-list').addEventListener('click', function () { openTextModal('paste', ''); });
    $('#btn-json-save').addEventListener('click', exportJson);
    $('#btn-json-load').addEventListener('click', function () { $('#file-import').click(); });
    $('#file-import').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) importJsonFile(f);
      e.target.value = '';
    });
    $('#btn-reset').addEventListener('click', resetAll);

    $('#text-area').addEventListener('input', updatePastePreview);
    $('#btn-text-ok').addEventListener('click', confirmPaste);
    $('#btn-text-copy').addEventListener('click', copyFromTextModal);
    $('#btn-text-cancel').addEventListener('click', closeTextModal);

    document.addEventListener('keydown', onKeyDown);
  }

  function init() {
    $('#app-version').textContent = 'v' + APP_VERSION;
    storageOk = State.storageAvailable();
    var res = State.load();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(function () { /* ignore */ });
    }

    var label = $('#pointer-label');
    wheel = new global.Wheel($('#wheel-canvas'), {
      onSegmentChange: function (seg, ticking) {
        label.textContent = seg ? seg.name : ' ';
        if (ticking) Effects.tick();
      }
    });

    bind();
    State.subscribe(scheduleRender);

    var s = State.data;
    if (res.restored && (s.participants.length || s.prizes.length)) {
      restoreInfo = 'Visszaállítva: ' + s.participants.length + ' résztvevő, ' +
        State.wonDraws().length + '/' + s.prizes.length + ' nyeremény kisorsolva.';
      setTimeout(function () { restoreInfo = null; scheduleRender(); }, 10000);
    }
    if (res.error) {
      restoreInfo = 'A mentett adatok nem olvashatók (' + res.error.message + '). Tölts be egy biztonsági mentést.';
    }

    setupTabGuard();
    requestWakeLock();
    render();

    // A draw that was committed but never shown (refresh/crash mid-spin).
    var pending = State.pendingReveal();
    if (pending) showWinner(pending);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
