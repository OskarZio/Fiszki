// Test: obrazki udostępnionych talii (link do talii i wspólna talia) docierają do drugiej osoby.
// Baza jest symulowana w przeglądarce (tabela shared_images w pamięci). Uruchom: python3 -m http.server 8765, potem node tests/share-images.test.js
const { chromium } = require('playwright');
const URL = process.env.APP_URL || 'http://localhost:8765/';
let fails = 0; const check = (ok, msg) => { console.log((ok ? 'OK   ' : 'FAIL ') + msg); if (!ok) fails++; };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: 'block' });
  await ctx.route('**/config.json*', r => r.fulfill({ status: 404, body: '' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL); await p.waitForFunction(() => typeof S !== 'undefined' && !document.querySelector('#view .loading'));
  const r = await p.evaluate(async () => {
    // symulowana baza: tabela shared_images
    const T = new Map();
    window.cloudOn = () => true;
    // każde inne zapytanie aplikacji dostaje pustą odpowiedź (łańcuch dowolnych metod)
    const empty = () => new Proxy(Promise.resolve({ data: [], error: null }), { get: (t, k) => k === 'then' ? t.then.bind(t) : () => empty() });
    window.SB = { rpc: () => empty(), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {},
      from: t => t !== 'shared_images' ? empty() : ({
        upsert: async rows => { for (const x of rows) if (!T.has(x.id)) T.set(x.id, x.data); return { error: null }; },
        select: () => ({ in: async (_, ids) => ({ data: ids.filter(id => T.has(id)).map(id => ({ id, data: T.get(id) })), error: null }) }) }) };
    const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const d = newDeck('Talia z obrazkami'), i1 = await putImage(px), i2 = await putImage(px);
    addNote({ deckId: d.id, type: 'basic', front: 'Co to jest?', back: 'odpowiedź', imageId: i1 });
    addNote({ deckId: d.id, type: 'occl', imageId: i2, title: 'Rycina', hideAll: true, boxes: [{ id: 'b1', x: .1, y: .1, w: .2, h: .1, label: 'element A' }, { id: 'b2', x: .5, y: .5, w: .2, h: .1, label: 'element B' }] });
    save();
    await imgPublish(noteImgIds(S.notes.filter(n => n.deckId === d.id)));
    const txt = deckPackText(d), out = { inPack: txt.includes('[obraz: shared:') && txt.includes('[luki: shared:'), published: T.size };
    // „drugie urządzenie”: brak lokalnych obrazków, import pakietu z linku
    for (const k of Object.keys(IMG)) delete IMG[k];
    const P = parsePack(txt.replace('#talia: Talia z obrazkami', '#talia: Kopia'));
    out.parsed = P.items.length; out.occl = P.items.some(x => x.occl);
    importPack(P); await new Promise(r => setTimeout(r, 800));
    const k = S.decks.find(x => x.name === 'Kopia'), ns = S.notes.filter(n => n.deckId === k.id);
    out.imgOk = ns.every(n => n.imageId && IMG[n.imageId]); out.cards = S.cards.filter(c => c.deckId === k.id).length;
    // wspólna talia: wiadomość z fiszką z obrazkiem → odbiorca dociąga brakujący obrazek
    for (const x of Object.keys(IMG)) delete IMG[x];
    const sh = newDeck('Wspólna'); sh.share = { id: 'sh1', owner: 'u1', members: ['u1', 'me'] };
    shareApply({ from_id: 'u1', body: { sd: 'sh1', notes: [{ id: 'n-img', type: 'basic', front: 'Pytanie', back: 'Odp', imageId: i1, mod: Date.now() }] } });
    await new Promise(r => setTimeout(r, 1200));
    out.shared = !!IMG[i1];
    out.fields = SHARE_FIELDS.includes('boxes') && SHARE_FIELDS.includes('imageId');
    return out; });
  check(r.published === 2, 'obrazki talii trafiają do udostępnionej tabeli');
  check(r.inPack, 'link do talii zawiera odwołania do obrazków i obrazy z lukami');
  check(r.parsed === 2 && r.occl, 'pakiet z linku się wczytuje (z obrazem z lukami)');
  check(r.imgOk, 'po imporcie z linku obrazki są na drugim urządzeniu');
  check(r.cards === 3, 'karty: 1 zwykła + 2 luki');
  check(r.shared, 'wspólna talia: odbiorca dociąga brakujący obrazek');
  check(r.fields, 'wspólna talia wysyła obrazki i luki');
  check(!errs.length, 'brak wyjątków JS' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); console.log(fails ? `${fails} błędów` : 'Wszystko OK'); process.exit(fails ? 1 : 0);
})();
