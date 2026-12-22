// Test: link / plik / tekst / kopiowanie talii, ponowny import, wspólna talia (limit serwera, długie fiszki) i sesja nauki.
// Uruchom: python3 -m http.server 8765, potem node tests/share-copy.test.js
const { chromium } = require('playwright');
const URL_ = process.env.APP_URL || 'http://localhost:8765/';
let fails = 0; const check = (ok, msg) => { console.log((ok ? 'OK   ' : 'FAIL ') + msg); if (!ok) fails++; };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('**/config.json*', r => r.fulfill({ status: 404, body: '' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL_); await p.waitForFunction(() => typeof S !== 'undefined' && S && !document.querySelector('#view .loading')); await p.waitForTimeout(500); p.setDefaultTimeout(6000);
  await p.evaluate(() => { new MutationObserver(() => document.querySelectorAll('.wl-overlay').forEach(x => x.remove())).observe(document.body, { childList: true }); document.querySelectorAll('.wl-overlay').forEach(x => x.remove()); });   // okno powitalne nie zasłania
  // --- bez strat w obie strony
  const r = await p.evaluate(async () => {
    const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const d = newDeck('Biologia'), i1 = await putImage(px), add = x => addNote({ deckId: d.id, type: 'basic', back: '', hint: '', extra: '', ...x });
    add({ front: 'pion | poziom\ndruga linia', back: '1. raz\n2. dwa', extra: 'Dział 1', hint: 'h' });
    add({ front: '# to nie nagłówek', back: '// ani komentarz' }); add({ front: '- myślnik', back: 'b', reverse: true }); add({ front: 'tył', back: 'przód', revOnly: true });
    add({ front: 'zdjęcie z tyłu', backImageId: i1 }); addNote({ deckId: d.id, type: 'cloze', text: 'Ala ma {{c1::kota::zwierzę}}\ni {{c2::psa}}', hint: '', extra: 'x' });
    addNote({ deckId: d.id, type: 'occl', imageId: i1, title: 'Ryc', hideAll: false, style: 'pin', hint: '', extra: '', boxes: [{ id: 'b1', x: .123456, y: .2, w: .1, h: .1, label: 'a; b = c', hint: 'q' }] });
    save(); const strip = id => S.notes.filter(n => n.deckId === id).map(n => JSON.stringify([n.type, n.front, n.back, n.text, n.hint, n.extra, !!n.reverse, !!n.revOnly, n.boxes, n.hideAll, n.style, n.title, !!n.imageId, !!n.backImageId])).join('\n');
    const t = deckPackJSON(d), P = parseAnyPack(await packUnzip(await packZip(t))); P.src = 'innaosoba'; P.deck = 'Kopia'; P.imgs = { [i1]: px }; P.linked = true;
    const k = await importPack(P); await new Promise(r => setTimeout(r, 500));
    const out = { same: strip(d.id) === strip(k.id), a: strip(d.id), b: strip(k.id) };
    await copyText(notesText(deckNotes(d))); out.text = (await navigator.clipboard.readText()).split('\n').length;
    const n0 = S.notes.length; deckDup(d); out.dup = S.notes.length - n0; out.dupName = S.decks.at(-1).name;
    // ta sama nazwa od obcej osoby: domyślnie osobna talia
    const Q = () => ({ deck: 'Biologia', src: 'obcy1', linked: true, items: [{ front: 'obce', back: 'x', hint: '' }], subject: '', reverse: false });
    const pr = importPack(Q()); await new Promise(r => setTimeout(r, 60)); const first = document.querySelector('.ask-choices button'); out.firstChoice = first?.dataset.a; first.click(); const c = await pr;
    out.copyName = c.name; out.mineKept = S.notes.filter(n => n.deckId === d.id).length;
    const p2 = importPack(Q()); out.again = (await p2).id === c.id;   // ten sam link drugi raz → ta sama talia
    const p3 = importPack({ ...Q(), src: 'obcy2', items: [{ front: 'z', back: 'z' }] }); await new Promise(r => setTimeout(r, 60)); document.querySelector('.ask-choices [data-a=""]').click(); out.cancel = await p3;
    // aktualizacja zachowuje postęp i skojarzenie
    const cn = S.cards.find(x => x.deckId === c.id); cn.srs = { ...cn.srs, state: 'review', ivl: 9 }; noteById(cn.noteId).hint = 'moje';
    const p4 = importPack({ ...Q(), items: [{ front: 'obce', back: 'poprawione', hint: 'cudze' }] }); await new Promise(r => setTimeout(r, 60)); document.querySelector('.ask-choices [data-a="update"]').click(); await p4;
    const u = noteById(cn.noteId); out.upd = u.back === 'poprawione' && u.hint === 'moje' && cardById(cn.id).srs.ivl === 9;
    // przenoszenie zachowuje postęp
    const to = newDeck('Cel'); moveNotes([u], to); out.move = cardById(cn.id).deckId === to.id && cardById(cn.id).srs.ivl === 9;
    out.old = parseAnyPack('#talia: X\nA\\nB | C').items[0].front === 'A\nB';
    out.did = d.id; return out; });
  check(r.same, 'link/plik przenosi fiszki bez strat' + (r.same ? '' : '\n' + r.a + '\n---\n' + r.b));
  check(r.text === 5, 'kopiowanie jako tekst: ' + r.text); check(r.dup === 7 && /kopia/.test(r.dupName), 'kopia talii');
  check(r.firstChoice === 'copy' && r.copyName === 'Biologia (2)' && r.mineKept === 7, 'cudza talia o tej samej nazwie nie nadpisuje mojej');
  check(r.again, 'ten sam link drugi raz nie tworzy duplikatu'); check(r.cancel === null, 'anulowanie niczego nie dodaje');
  check(r.upd, 'aktualizacja zachowuje postęp i własne skojarzenie'); check(r.move, 'przeniesienie zachowuje postęp'); check(r.old, 'stary format tekstowy: \\n w pytaniu');
  // --- okienko i długi link otwarty jako nowa osoba
  await p.evaluate(id => { location.hash = '#/deck/' + id; }, r.did); await p.waitForTimeout(400);
  await p.click('.deck-link-btn'); await p.waitForSelector('.sh-main button:not([disabled])'); await p.evaluate(() => { navigator.share = undefined; }); await p.click('.sh-main [data-k="copy"]');
  const link = await p.evaluate(() => navigator.clipboard.readText()); check(/#\/import\?d=/.test(link), 'okienko: kopiuje link');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '-sheet.png' });
  const c2 = await b.newContext({ serviceWorkers: 'block' }); await c2.route('**/config.json*', x => x.fulfill({ status: 404, body: '' })); const p2 = await c2.newPage();
  await p2.goto(link); await p2.waitForFunction(() => typeof S !== 'undefined' && S?.decks?.some(d => d.name === 'Biologia'), null, { timeout: 15000 }).catch(() => {});
  check(await p2.evaluate(() => S.notes.length >= 6 && location.hash.startsWith('#/deck/')), 'link otwiera talię u nowej osoby'); await c2.close();
  await p.evaluate(() => { document.querySelector('.sheet-ov')?.remove(); location.hash = '#/t/AAAABBBB'; }); 
  // --- wspólna talia: tempo, błędy, długie fiszki, obrazki przez filtr bezpieczeństwa
  const s = await p.evaluate(async () => {
    const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', T = []; let fail = 0;
    window.cloudOn = () => true; window.myId = () => U1; window.CLOUD_FRIENDS = [{ id: U2, nick: 'A' }]; window.imgPublish = async () => {}; window.imgFetchMissing = async () => {};
    window.SB = { rpc: async () => ({ data: null }), from: () => ({ insert: async row => { if (fail-- > 0) return { error: { message: 'rate limit' } }; const b = JSON.stringify(row.body, null, 1).replace(/\n\s*/g, ' '); if (b.length >= 2000) return { error: { message: 'row-level security' } }; T.push({ id: T.length + 1, ...JSON.parse(JSON.stringify(row)) }); return { error: null }; } }) };
    const d = newDeck('Wspolna'); for (let i = 0; i < 100; i++) addNote({ deckId: d.id, type: 'basic', front: 'Pytanie ' + i + ', a: b', back: 'Odp "x": ' + i, hint: '', extra: '' });
    addNote({ deckId: d.id, type: 'basic', front: 'dluga', back: 'ż"\n, :'.repeat(300), hint: '', extra: '' });
    addNote({ deckId: d.id, type: 'occl', imageId: 'iabc', title: 'R', hideAll: true, style: 'box', boxes: Array.from({ length: 30 }, (_, i) => ({ id: 'b' + i, x: .1, y: .1, w: .1, h: .1, label: 'etykieta numer ' + i, hint: '' })) });
    d.share = { id: 'sdX', owner: U1, members: [U1, U2], sent: {} }; fail = 1;
    await sharePush(); const afterFail = Object.keys(d.share.sent).length; clearTimeout(shareTimer);
    for (let i = 0; i < 6; i++) { SH_SENT = []; await sharePush(); clearTimeout(shareTimer); }
    const sent = Object.keys(d.share.sent).length;
    // odbiorca
    const src = Object.fromEntries(S.notes.filter(n => n.deckId === d.id).map(n => [n.id, JSON.stringify([n.front, n.back, n.boxes?.length, n.imageId])])); deleteDeck(d); S.tomb = {};
    const k = newDeck('Odb'); k.share = { id: 'sdX', owner: U1, members: [U1, U2], sent: {} }; window.MSGS = T.map(sMsgRow); for (const m of MSGS) shareApply(m);
    const got = S.notes.filter(n => n.deckId === k.id); window.cloudOn = () => false; clearTimeout(shareTimer); delete k.share;
    return { afterFail, sent, got: got.length, ok: got.every(n => src[n.id] === JSON.stringify([n.front, n.back, n.boxes?.length, n.imageId])), msgs: T.length }; });
  check(s.afterFail === 0, 'błąd serwera nie oznacza fiszek jako wysłanych'); check(s.sent === 102 && s.got === 102 && s.ok, `wspólna talia: dotarło wszystko (${s.got}/102, wiadomości: ${s.msgs})`);
  // --- nauka
  const n = await p.evaluate(async () => {
    const o = {}, w = ms => new Promise(r => setTimeout(r, ms)), d = newDeck('Nauka'); for (let i = 0; i < 6; i++) addNote({ deckId: d.id, type: 'basic', front: 'q' + i, back: 'a' + i, hint: '', extra: '' });
    S.settings.steps = '10'; o.step1 = [1, 2, 3, 4].every(g => Number.isFinite(schedule(newSrs(), g).due)); S.settings.steps = '1 10';
    o.lbl = nextIvlLabel({ srs: { ...newSrs(), state: 'learning', step: 1, reps: 1 }, deckId: d.id }, 3);
    location.hash = `#/study/${d.id}/flip?cram=all`; await w(300); const c0 = SESSION.card.id; act('flip-card'); o.bar = document.querySelectorAll('.grades button').length; await w(420); answer(1); await w(50); act('undo'); o.cramUndo = SESSION.card.id === c0 && SESSION.done === 0 && SESSION.cram.length === 6;
    location.hash = `#/study/${d.id}/flip?all=1`; await w(200); act('flip-card'); answer(3); const done = SESSION.done; act('switch-mode', document.querySelectorAll('.studybar .seg button')[1]); await w(200); o.sw = SESSION.done === done && SESSION.mode === 'type' && SESSION.all;
    act('undo'); o.undo = SESSION.done === 0 && SESSION.newN === 0;
    const c = S.cards.find(x => x.deckId === d.id), e = addDays(dayStart(), 1) - 1000; c.srs = { ...c.srs, state: 'review', ivl: 5, due: e }; o.today = pickNext({ deckId: d.id, done: 0, only: new Set([c.id]) })?.id === c.id;
    location.hash = '#/%'; await w(100); o.pct = !!document.querySelector('.nf'); location.hash = '#/'; return o; });
  check(n.step1, 'jeden krok nauki nie psuje terminów'); check(n.lbl === '1 d', 'podpis oceny w dniach: ' + n.lbl); check(n.bar === 4, 'oceny widoczne od razu po obrocie');
  check(n.cramUndo, 'cofanie w powtórce bez harmonogramu'); check(n.sw, 'Fiszki ⇄ Wpisz nie zaczyna sesji od nowa'); check(n.undo, 'cofanie odtwarza liczniki'); check(n.today, 'powtórka na dziś dostępna przez cały dzień'); check(n.pct, 'uszkodzony adres nie blokuje aplikacji');
  check(!errs.length, 'brak wyjątków JS' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); console.log(fails ? `${fails} błędów` : 'Wszystko OK'); process.exit(fails ? 1 : 0);
})();
