'use strict';
/* 📤 Udostępnianie i kopiowanie: jedno okienko dla talii i dla zaznaczonych fiszek
   (link, kod QR, plik ze zdjęciami, tekst do Quizletu/Anki) + kopiowanie i przenoszenie fiszek między taliami.
   Link przygotowujemy PRZED stuknięciem „Wyślij” – iPhone pozwala na schowek i „Udostępnij” tylko od razu po dotknięciu. */

function sheet(html, cls = '') {
  document.querySelector('.sheet-ov')?.remove();
  const ov = document.createElement('div'); ov.className = 'dmenu-ov sheet-ov';
  ov.innerHTML = `<div class="dmenu sheet ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', key); window.removeEventListener('hashchange', close); };
  const key = e => { if (e.key === 'Escape') close(); };
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-x]')) close(); });
  document.addEventListener('keydown', key); window.addEventListener('hashchange', close); document.body.append(ov);
  if (typeof emo8Decorate === 'function') emo8Decorate(ov);
  return { ov, close, $: s => ov.querySelector(s) };
}
// tekst „pytanie [tab] odpowiedź” – wkleja się do Quizletu, Anki, Excela i z powrotem do Fiszek
function notesText(notes) {
  const one = t => String(t || '').replace(/\s*[\r\n]+\s*/g, '; ').replace(/\t/g, ' ').trim();
  return notes.map(n => n.type === 'cloze' ? `${one(n.text.replace(CLOZE_RE, '[…]'))}\t${one([...n.text.matchAll(CLOZE_RE)].map(m => m[2]).join(', '))}`
    : n.type === 'occl' ? '' : n.front && n.back ? `${one(n.front)}\t${one(n.back)}` : '').filter(Boolean).join('\n');
}
// plik z talią: wszystko w środku razem ze zdjęciami (działa bez konta i bez internetu)
async function deckFile(d, notes) {
  const j = JSON.parse(deckPackJSON(d, notes)), imgs = {};
  for (const x of j.items) for (const s of [x.img, x.bimg, x.occl?.src]) if (s?.startsWith('shared:') && IMG[s.slice(7)]) imgs[s.slice(7)] = IMG[s.slice(7)];
  await shareOrDownload(new Blob([JSON.stringify({ ...j, imgs })], { type: 'application/json' }), `${j.deck.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'talia'}.fiszki.json`);
}
function shareDeckSheet(d, notes) {
  const ns = notes || deckNotes(d), n = ns.length; if (!n) return toast('Najpierw dodaj fiszki');
  const name = cleanDeckName(d), cnt = `${n} ${plural(n, 'fiszka', 'fiszki', 'fiszek')}`;
  const row = (k, ic, t, sub, cls = '') => `<button class="sh-row ${cls}" data-k="${k}"><span>${ic}</span><span class="grow"><b>${t}</b><small>${sub}</small></span></button>`;
  const w = sheet(`<b class="dmenu-t">📤 ${notes ? 'Wybrane fiszki' : esc(name)}</b><small class="muted">${notes ? `z talii „${esc(name)}” · ` : ''}${cnt}</small>
    <div class="sh-link" aria-live="polite"><span class="sh-url"><i class="sh-spin"></i> Przygotowuję link…</span></div>
    <div class="sh-main"><button class="primary" data-k="send" disabled>📤 Wyślij</button><button data-k="copy" disabled>📋 Kopiuj link</button><button data-k="qr" disabled>📷 QR</button></div>
    <p class="small sh-note" hidden></p>
    ${row('file', '💾', 'Wyślij jako plik', 'Razem ze zdjęciami. Odbiorca: Dodaj → Pakiet fiszek → Z pliku')}
    ${row('text', '📝', 'Kopiuj jako tekst', 'Do Quizletu, Anki, Excela albo wiadomości')}
    ${notes ? '' : row('dup', '📄', 'Zrób kopię u siebie', 'Druga taka talia, z czystym postępem')}
    <button class="ghost" data-x>Zamknij</button>`, 'sh-sheet');
  let L = null;
  deckLink(d, notes).then(r => { L = r; if (!w.ov.isConnected) return;
    w.$('.sh-url').textContent = r.url.replace(/^https?:\/\//, ''); w.ov.querySelectorAll('.sh-main button').forEach(b => { b.disabled = false; });
    const note = [r.big ? '⚠️ Bez logowania link zawiera całą talię i jest bardzo długi – część komunikatorów go utnie. Zaloguj się (krótki link) albo wyślij plik.' : '',
      r.noImg ? `🖼️ ${r.noImg} ${plural(r.noImg, 'zdjęcie nie wejdzie', 'zdjęcia nie wejdą', 'zdjęć nie wejdzie')} do linku – ze zdjęciami wyślij plik.` : ''].filter(Boolean).join(' ');
    if (note) { const p = w.$('.sh-note'); p.textContent = note; p.hidden = false; }
    if (r.url.length > 1800) w.$('[data-k="qr"]').disabled = true;
  }).catch(e => { console.warn(e); if (w.ov.isConnected) w.$('.sh-url').textContent = 'Nie udało się przygotować linku – wyślij plik.'; });
  w.ov.addEventListener('click', async e => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return; e.stopPropagation();
    if (k === 'send') { if (await shareLink({ title: name, text: `📚 Fiszki „${name}” (${cnt}) – otwórz i ucz się:`, url: L.url, msg: '🔗 Skopiowano link – wklej go znajomemu' })) w.close(); }
    else if (k === 'copy') { await copyText(L.url, '🔗 Skopiowano link'); const b = w.$('[data-k="copy"]'); if (b) { b.textContent = '✓ Skopiowano'; setTimeout(() => { if (b.isConnected) b.textContent = '📋 Kopiuj link'; }, 1800); } }
    else if (k === 'qr') { try { await refQrLib(); } catch { return toast('Nie udało się przygotować kodu QR – sprawdź internet'); }
      const q = qrcode(0, 'L'); q.addData(L.url); q.make(); const box = w.$('.sh-link'); box.classList.toggle('qr'); box.querySelector('.qr-img')?.remove();
      if (box.classList.contains('qr')) box.insertAdjacentHTML('beforeend', `<div class="qr-img">${q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div>`); }
    else if (k === 'file') { try { await deckFile(d, notes); } catch (er) { toast('Nie udało się przygotować pliku', 3000); } }
    else if (k === 'text') { const t = notesText(ns), m = t ? t.split('\n').length : 0; if (!m) return toast('Te fiszki to same obrazy – wyślij plik'); await copyText(t, `📝 Skopiowano ${m} ${plural(m, 'fiszkę', 'fiszki', 'fiszek')} jako tekst`); }
    else if (k === 'dup') { w.close(); deckDup(d); }
  });
}
// ---------- kopie i przenoszenie
const NOTE_COPY_SKIP = ['id', 'mod', 'created', 'deckId', 'ptMiss', 'star'];
function copyNotes(notes, to) {   // nowe fiszki z czystym postępem; obrazki współdzielone
  const t0 = Date.now(); notes.forEach((n, i) => { const x = structuredClone(n); for (const k of NOTE_COPY_SKIP) delete x[k]; addNote({ ...x, deckId: to.id, created: t0 + i }); });
}
function moveNotes(notes, to) {   // te same fiszki – postęp nauki zostaje
  const ids = new Set(notes.map(n => n.id)); for (const n of notes) { n.deckId = to.id; touch(n); }
  for (const c of S.cards) if (ids.has(c.noteId)) { c.deckId = to.id; if (c.sus === 'pause' && !to.paused) delete c.sus; touch(c); }
}
function deckDup(d) {
  const c = newDeck(freeDeckName(cleanDeckName(d) + ' – kopia')); if (d.subject) c.subject = d.subject; if (d.mix) c.mix = d.mix;
  const ns = deckNotes(d); copyNotes(ns, c); save(); toast(`📄 Skopiowano ${ns.length} ${plural(ns.length, 'fiszkę', 'fiszki', 'fiszek')} do „${c.name}”`, 3000); go('#/deck/' + c.id);
}
const selNotes = () => S.notes.filter(n => NOTE_SEL?.has(n.id)).sort((a, b) => a.created - b.created);
function moveSheet() {
  const ns = selNotes(); if (!ns.length) return; const from = ns[0].deckId;
  const w = sheet(`<b class="dmenu-t">📁 ${ns.length} ${plural(ns.length, 'fiszka', 'fiszki', 'fiszek')} do innej talii</b>
    <div class="seg mv-seg"><button class="on" data-m="copy">Kopiuj</button><button data-m="move">Przenieś</button></div><small class="muted mv-sub">Oryginały zostają tutaj, kopie zaczynają naukę od nowa.</small>
    <div class="mv-list"><button data-d="" class="sh-row"><span>➕</span><b class="grow">Nowa talia…</b></button>${S.decks.filter(d => d.id !== from).sort((a, b) => a.name.localeCompare(b.name, 'pl')).map(d => `<button class="sh-row" data-d="${d.id}"><span>📚</span><b class="grow">${esc(d.name)}</b></button>`).join('')}</div>
    <button class="ghost" data-x>Anuluj</button>`);
  let mode = 'copy';
  w.ov.addEventListener('click', e => {
    const m = e.target.closest('[data-m]'), b = e.target.closest('[data-d]');
    if (m) { mode = m.dataset.m; w.ov.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === m)); w.$('.mv-sub').textContent = mode === 'copy' ? 'Oryginały zostają tutaj, kopie zaczynają naukę od nowa.' : 'Fiszki znikną z tej talii, a postęp nauki zostaje.'; }
    if (!b) return;
    let to = deckById(b.dataset.d); if (!to) { const name = prompt('Nazwa nowej talii:'); if (!name?.trim()) return; to = newDeck(freeDeckName(name.trim())); }
    (mode === 'copy' ? copyNotes : moveNotes)(ns, to); NOTE_SEL = null; save(); w.close(); render();
    toast(`${mode === 'copy' ? '📄 Skopiowano' : '📁 Przeniesiono'} ${ns.length} ${plural(ns.length, 'fiszkę', 'fiszki', 'fiszek')} do „${to.name}”`, 3000);
  });
}
Object.assign(ACTIONS, {
  'deck-link': el => { const d = deckById(el.dataset.id); if (d) shareDeckSheet(d); },
  'deck-dup': el => { const d = deckById(el.dataset.id); if (d) deckDup(d); },
  'note-move': () => moveSheet(),
  'note-share': el => { const d = deckById(el.dataset.id), ns = selNotes(); if (d && ns.length) shareDeckSheet(d, ns); },
  'note-copytext': () => { const t = notesText(selNotes()); t ? copyText(t, `📋 Skopiowano ${t.split('\n').length} jako tekst`) : toast('To same obrazy – użyj „Udostępnij” → plik'); },
});
