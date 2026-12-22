'use strict';
/* 📥 Pakiety fiszek: gotowa talia w prostym tekście – np. przygotowana przez Claude ze zdjęć slajdów / notatek.
   Format (jedna fiszka w linii, separator „ | ”):
     #fiszki
     #talia: Anatomia – kończyna dolna
     #przedmiot: medycyna            (opcjonalnie – podpowiada metody nauki)
     #odwrotne: tak                   (opcjonalnie – ucz się w obie strony)
     Pytanie | Odpowiedź | skojarzenie (opcjonalnie)
     Zdanie z {{c1::luką}} i {{c2::drugą luką}}
   Linie zaczynające się od „//” to komentarze. Import przez: Dodaj → 📥 Pakiet, link #/import?f=assets/imports/plik.txt
   albo wklejenie tekstu. Duplikaty (ta sama strona przednia w tej talii) są pomijane. */

const PACK_IMG_RE = /\[\s*obraz\s*:\s*([^\]]+)\]/gi, PACK_IMG_OK = /^(assets\/[\w\-\/.]+\.(webp|png|jpe?g)|shared:[A-Za-z0-9_:.-]{1,80})$/i;
// pobiera obrazek pakietu (ta sama strona) i zapisuje go jak zdjęcie fiszki
async function packImage(src, imgs) { if (imgs && src.startsWith('shared:') && okImgData(imgs[src.slice(7)])) return putImage(imgs[src.slice(7)]);   // plik z talią: obrazki w środku
  if (src.startsWith('shared:')) { const id = src.slice(7); if (!IMG[id] && typeof imgFetchShared === 'function') await imgFetchShared([id]); return IMG[id] ? putImage(IMG[id]) : null; }
  try { const r = await fetch(src); if (!r.ok) return null; const b = await r.blob();
  const url = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b); }); return await putImage(url); } catch { return null; } }
function parsePack(text) {
  const out = { deck: '', subject: '', reverse: false, items: [], bad: 0, loose: [], tagCol: -1 };
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.trim(); if (!line || line.startsWith('//')) continue;
    const h = line.match(/^#\s*(talia|deck|przedmiot|subject|odwrotne|reverse)\s*:\s*(.+)$/i);
    if (h) { const k = h[1].toLowerCase(), v = h[2].trim(); if (/talia|deck/.test(k)) out.deck = v.slice(0, 80); else if (/przedmiot|subject/.test(k)) out.subject = v.slice(0, 40); else out.reverse = /^(tak|yes|1|true)/i.test(v); continue; }
    // nagłówki eksportu Anki: „#tags column:3” = kolumna z tagiem (np. wykład) → pole „Dodatkowe” (dział); reszta „#…” jest pomijana
    const tc = line.match(/^#\s*tags\s+column\s*:\s*(\d+)/i); if (tc) { out.tagCol = +tc[1] - 1; continue; }
    if (line.startsWith('#')) continue;
    line = line.replace(/^(\d+[.)]|[-•*])\s+/, '');
    if (/\{\{c\d+::/.test(line)) { out.items.push({ cloze: line.replace(/\\n/g, '\n').slice(0, 4000) }); continue; }
    // 🖼️ obraz z lukami (image occlusion): [luki: assets/…/plik.webp | tytuł] x,y,w,h=etykieta; … (x,y,w,h w % obrazka)
    const oc = line.match(/^\[\s*luki\s*:\s*([^|\]]+?)\s*(?:\|\s*([^\]]*))?\]\s*(.+)$/i);
    if (oc) { const src = oc[1].trim(); if (!PACK_IMG_OK.test(src)) { out.bad++; continue; }
      const boxes = oc[3].split(';').map(x => x.trim().match(/^([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*=\s*(.+)$/)).filter(Boolean)
        .map((m, i) => ({ id: 'b' + (i + 1), x: +m[1] / 100, y: +m[2] / 100, w: +m[3] / 100, h: +m[4] / 100, label: m[5].trim().slice(0, 200), hint: '' }));
      if (boxes.length) out.items.push({ occl: { src, title: (oc[2] || '').trim().slice(0, 200), boxes } }); else out.bad++; continue; }
    let parts = line.split(/\s+\|\s+|\t/), tag = '';
    if (out.tagCol >= 2 && parts.length > out.tagCol) { tag = parts[out.tagCol].trim().replace(/_/g, ' ').slice(0, 120); parts.splice(out.tagCol, 1); }
    if (parts.length < 2) { const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/); if (m) parts = [m[1], m[2]]; }   // eksport Quizletu z „ - ” jako separatorem
    if (parts.length < 2 || !parts[0].trim() || !parts[1].trim()) { out.bad++; out.loose.push(line); continue; }
    // kolumna z błędnymi odpowiedziami ABCD: „✗ źle1; źle2; źle3” (albo „źle: …”) – w dowolnym miejscu po odpowiedzi
    const wi = parts.findIndex((x, i) => i >= 2 && /^\s*(✗|źle\s*:|zle\s*:|wrong\s*:)/i.test(x)), wrong = wi >= 0 ? parts[wi].replace(/^\s*(✗|źle\s*:|zle\s*:|wrong\s*:)\s*/i, '').trim().slice(0, 600) : '';
    const hint = (parts.find((x, i) => i >= 2 && i !== wi) || '').trim().slice(0, 1000);
    // obrazek z tej samej strony: „[obraz: assets/…/plik.webp]” na przodzie i/lub na tyle fiszki
    const takeImg = t => { let src = ''; t = t.replace(PACK_IMG_RE, (m, u) => { if (!src && PACK_IMG_OK.test(u.trim())) src = u.trim(); return ''; }).trim(); return [t, src]; };
    const [front, img] = takeImg(parts[0].trim()), [back, bimg] = takeImg(parts[1].trim());
    if (!front && !img) { out.bad++; continue; }
    const nl = t => t.replace(/\\n/g, '\n');
    out.items.push({ front: nl(front).slice(0, 2000), back: nl(back).slice(0, 2000), hint: nl(hint), ...(tag ? { tag } : {}), ...(wrong ? { wrong } : {}), ...(img ? { img } : {}), ...(bimg ? { bimg } : {}) });
  }
  // skopiowana lista ze strony Quizletu: pojęcie i definicja w kolejnych liniach, bez separatora
  const QL_NOISE = /^(pojęcia w tym zestawie|terms in this set|\d+\s*\/\s*\d+|ucz się|fiszki|test|dopasowania|zagraj|udostępnij|zapisz|flashcards|learn|match|share|save)\b/i;
  const loose = out.loose.filter(l => !QL_NOISE.test(l));
  if (!out.items.length && loose.length >= 2) { for (let i = 0; i + 1 < loose.length; i += 2) out.items.push({ front: loose[i].slice(0, 2000), back: loose[i + 1].slice(0, 2000), hint: '' }); out.paired = true; out.bad = loose.length % 2; }
  return out;
}
// ---------- talia ↔ JSON (link i plik): bez strat – dodatkowe pola, kierunki, znaki „|”, nowe linie, style obrazów
const noteImgRef = (id, src) => src && PACK_IMG_OK.test(src) && !src.startsWith('shared:') ? src : id && IMG[id] ? 'shared:' + id : src && PACK_IMG_OK.test(src) ? src : '';
function noteItem(n) {
  const img = noteImgRef(n.imageId, n.imgSrc), bimg = noteImgRef(n.backImageId, n.bimgSrc), com = { ...(n.hint ? { hint: n.hint } : {}), ...(n.extra ? { tag: n.extra } : {}) };
  if (n.type === 'cloze') return { cloze: n.text, ...com };
  if (n.type === 'occl') return img && n.boxes?.length ? { occl: { src: img, title: n.title || '', boxes: n.boxes, hideAll: n.hideAll !== false, style: n.style || 'box' }, ...com } : null;
  if (!n.front && !img && !n.back && !bimg) return null;
  return { front: n.front || '', back: n.back || '', ...com, ...(n.wrong ? { wrong: n.wrong } : {}), ...(img ? { img } : {}), ...(bimg ? { bimg } : {}), ...(n.reverse ? { reverse: 1 } : {}), ...(n.revOnly ? { revOnly: 1 } : {}) };
}
const deckNotes = d => S.notes.filter(n => n.deckId === d.id).sort((a, b) => a.created - b.created);
const cleanDeckName = d => d.name.replace(/^(👥|🏫)\s*/, '');
// notes podane = tylko wybrane fiszki (wtedy bez „src” – to nie jest aktualizacja całej talii)
function deckPackJSON(d, notes) {
  return JSON.stringify({ fiszki: 2, ...(notes ? {} : { src: d.id }), deck: (cleanDeckName(d) + (notes ? ' – wybrane' : '')).slice(0, 80), subject: d.subject || '', items: (notes || deckNotes(d)).map(noteItem).filter(Boolean) });
}
function parsePackJSON(t) {
  let j; try { j = JSON.parse(t); } catch { return null; } if (!j || !j.fiszki || !Array.isArray(j.items)) return null;
  const st = (v, n) => typeof v === 'string' ? v.slice(0, n) : '', im = v => typeof v === 'string' && PACK_IMG_OK.test(v) ? v : '';
  const items = j.items.slice(0, 20000).map(x => {
    if (!x || typeof x !== 'object') return null;
    const com = { hint: st(x.hint, 1000), tag: st(x.tag, 2000) };
    if (x.cloze) return { cloze: st(x.cloze, 4000), ...com };
    if (x.occl) { const o = x.occl, src = im(o.src), boxes = sArr(o.boxes, 80, sBox).filter(Boolean); return src && boxes.length ? { occl: { src, title: st(o.title, 200), boxes, hideAll: o.hideAll !== false, style: o.style === 'pin' ? 'pin' : 'box' }, ...com } : null; }
    const r = { front: st(x.front, 4000), back: st(x.back, 4000), ...com, ...(x.wrong ? { wrong: st(x.wrong, 600) } : {}), ...(im(x.img) ? { img: x.img } : {}), ...(im(x.bimg) ? { bimg: x.bimg } : {}), ...(x.reverse ? { reverse: true } : {}), ...(x.revOnly ? { revOnly: true } : {}) };
    return r.front || r.img || r.back || r.bimg ? r : null;
  }).filter(Boolean);
  return { deck: st(j.deck, 80), subject: st(j.subject, 40), src: okId(j.src) ? j.src : '', reverse: false, items, bad: j.items.length - items.length, loose: [], imgs: j.imgs && typeof j.imgs === 'object' ? j.imgs : null };
}
const parseAnyPack = t => String(t || '').trimStart().startsWith('{') && parsePackJSON(t) || parsePack(t);
// ---------- porównanie z talią, którą już masz: klucz = pytanie + obrazek
const packKey = (front, img) => (String(front || '').replace(/\\n/g, '\n').trim() + (img ? ' ' + img : '')).toLowerCase();
const itemKey = x => x.occl ? packKey('occl ' + x.occl.title, x.occl.src) : packKey(x.cloze || x.front, x.img);
const noteKeys = n => { const t = n.type === 'occl' ? 'occl ' + (n.title || '') : n.type === 'cloze' ? n.text : n.front; return [packKey(t, n.imgSrc), ...(n.imageId ? [packKey(t, 'shared:' + n.imageId)] : []), ...(n.type === 'occl' ? [] : [packKey(t)])]; };
function packDiff(P, d) {
  const by = new Map(); for (const x of P.items) if (!by.has(itemKey(x))) by.set(itemKey(x), x);
  const used = new Set(), pairs = [], stale = [];
  for (const n of S.notes) { if (n.deckId !== d.id) continue; const k = noteKeys(n).find(k => by.has(k)); if (k === undefined) { stale.push(n); continue; } if (!used.has(k)) pairs.push([n, by.get(k)]); used.add(k); }
  const changed = pairs.filter(([n, x]) => n.type === 'basic' && !x.cloze && !x.occl && (x.back !== n.back || (x.wrong || '') !== (n.wrong || '')));
  return { stale, changed, fresh: [...by].filter(([k]) => !used.has(k)).map(([, x]) => x) };
}
function addPackItems(P, d, items) {
  const jobs = [], t0 = Date.now(); let i = 0;
  for (const x of items) {
    const base = { deckId: d.id, created: t0 + i++, hint: x.hint || '', extra: x.tag || '' };
    if (x.occl) { const o = x.occl; jobs.push([addNote({ ...base, type: 'occl', imageId: null, imgSrc: o.src, boxes: o.boxes.map(b => ({ ...b })), title: o.title, hideAll: o.hideAll !== false, style: o.style || 'box' }), o.src, null]); continue; }
    if (x.cloze) { addNote({ ...base, type: 'cloze', text: x.cloze }); continue; }
    const n = addNote({ ...base, type: 'basic', front: x.front, back: x.back, ...(x.wrong ? { wrong: x.wrong } : {}), reverse: !!(x.reverse || P.reverse), ...(x.revOnly ? { revOnly: true } : {}), ...(x.img ? { imgSrc: x.img } : {}), ...(x.bimg ? { bimgSrc: x.bimg } : {}) });
    if (x.img || x.bimg) jobs.push([n, x.img, x.bimg]);
  }
  if (jobs.length) packImages(jobs, P.imgs);
  return i;
}
async function packImages(jobs, imgs) {
  let bad = 0; const memo = {}, get = src => memo[src] = memo[src] || packImage(src, imgs);   // ten sam obrazek w wielu fiszkach – pobierany raz
  for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map(async ([n, a, b]) => {
    const [x, y] = await Promise.all([a ? get(a) : null, b ? get(b) : null]); if (x) n.imageId = x; if (y) n.backImageId = y; if ((a && !x) || (b && !y)) bad++; if (x || y) touch(n); }));
  save(); render(); if (bad) toast(`🖼️ ${bad} ${plural(bad, 'obrazek', 'obrazki', 'obrazków')} nie pobrało się – spróbuję ponownie przy następnym uruchomieniu`, 4500);
}
// obrazki, które nie pobrały się przy imporcie (np. brak internetu) – ponawiamy przy starcie
on('start', () => setTimeout(() => { if (navigator.onLine === false) return;
  const jobs = S.notes.filter(n => (n.imgSrc && !n.imageId) || (n.bimgSrc && !n.backImageId)).filter(n => cloudOn() || ![n.imgSrc, n.bimgSrc].some(x => x?.startsWith('shared:'))).slice(0, 60)
    .map(n => [n, n.imgSrc && !n.imageId ? n.imgSrc : null, n.bimgSrc && !n.backImageId ? n.bimgSrc : null]);
  if (jobs.length) packImages(jobs); }, 9000));
const freeDeckName = name => { const has = x => S.decks.some(d => d.name.trim().toLowerCase() === x.toLowerCase()); if (!has(name)) return name; let i = 2; while (has(`${name} (${i})`)) i++; return `${name} (${i})`; };
// Import pakietu. Zwraca talię (albo null, gdy anulowano). P.linked = talia od kogoś z linku / pliku:
// przypadkowo taka sama nazwa nie może nadpisać Twojej talii – wtedy domyślnie powstaje osobna.
async function importPack(P) {
  if (!P?.items?.length) { toast('Brak fiszek do zaimportowania'); return null; }
  const name = P.deck || 'Nowa talia', same = P.src && (S.decks.find(x => x.from === P.src) || deckById(P.src));
  let d = same || S.decks.find(x => x.name.trim().toLowerCase() === name.toLowerCase()), how = 'add', D = null;
  if (d && S.notes.some(n => n.deckId === d.id)) {
    D = packDiff(P, d);
    const f = (n, a, b, c) => `${n} ${plural(n, a, b, c)}`;
    if (!D.stale.length && !D.changed.length && !D.fresh.length) { toast(`✓ Masz już tę talię – „${d.name}” jest aktualna`, 3500); IMPORT_TXT = ''; go('#/deck/' + d.id); return d; }
    const strange = P.linked && !same;
    if (D.stale.length || D.changed.length || strange) {
      const upd = ['update', same || !P.linked ? 'Zaktualizuj moją talię' : 'Zastąp moją talię', 'Postęp nauki takich samych fiszek zostaje'], add = ['add', 'Dodaj tylko nowe', `${f(D.fresh.length, 'fiszka', 'fiszki', 'fiszek')} do „${d.name}”`], copy = ['copy', 'Zapisz jako osobną talię', `„${freeDeckName(name)}” – Twoja zostaje bez zmian`];
      how = await askBox({ icon: '📚', title: `Masz już talię „${d.name}”`, intro: strange ? 'Ta z linku nazywa się tak samo, ale może być zupełnie inna.' : 'Przyszła inna wersja tej talii.',
        steps: [['➕', `${f(D.fresh.length, 'nowa fiszka', 'nowe fiszki', 'nowych fiszek')}`], ['✏️', `${f(D.changed.length, 'fiszka', 'fiszki', 'fiszek')} z inną odpowiedzią`], ['🗑️', `${f(D.stale.length, 'Twoja fiszka', 'Twoje fiszki', 'Twoich fiszek')} spoza nowej wersji (aktualizacja przeniesie je do kosza)`]],
        choices: strange ? [copy, add, upd] : [upd, add, copy] });
      if (!how) return null;
    }
  }
  if (how === 'copy') { d = null; D = null; }
  if (!d) { d = newDeck(how === 'copy' ? freeDeckName(name) : name); if (P.src && how !== 'copy') d.from = P.src; }
  if (how === 'copy' && P.src && !S.decks.some(x => x.from === P.src) && !deckById(P.src)) d.from = P.src;
  if (P.subject && !d.subject) { d.subject = P.subject; touch(d); }
  if (how === 'update') {
    D.stale.forEach(n => deleteNote(n));   // do kosza – da się przywrócić
    for (const [n, x] of D.changed) { n.back = x.back; n.wrong = x.wrong || ''; if (x.hint && !n.hint) n.hint = x.hint; if (x.tag) n.extra = x.tag; touch(n); }
  }
  const n = addPackItems(P, d, D ? D.fresh : [...new Map(P.items.map(x => [itemKey(x), x])).values()]), skip = P.items.length - n;
  save(); if (n) emit('cardsAdded', n); IMPORT_TXT = '';
  const bits = [n ? `dodano ${n}` : '', how === 'update' && D.changed.length ? `poprawiono ${D.changed.length}` : '', how === 'update' && D.stale.length ? `do kosza ${D.stale.length}` : '', how !== 'update' && skip ? `pominięto ${skip} powtórzonych` : ''].filter(Boolean);
  toast(`📥 „${d.name}”: ${bits.join(' · ') || 'bez zmian'}`, 4000);
  go('#/deck/' + d.id); return d;
}
let IMPORT_TXT = '', IMPORT_SRC = '';
// 🔗 talia w linku: pakiet tekstowy skompresowany (deflate) w adresie – działa bez konta i bez serwera; zdjęcia nie wchodzą
const b64u = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function packZip(txt) { const cs = new CompressionStream('deflate-raw'); const w = cs.writable.getWriter(); w.write(new TextEncoder().encode(txt)); w.close(); return b64u(new Uint8Array(await new Response(cs.readable).arrayBuffer())); }
async function packUnzip(z) { const ds = new DecompressionStream('deflate-raw'); const w = ds.writable.getWriter(); w.write(unb64u(z)); w.close(); return new TextDecoder().decode(await new Response(ds.readable).arrayBuffer()); }
function deckPackText(d) {
  const cl = t => String(t || '').replace(/\s*\|\s*/g, ' / ').replace(/\r?\n/g, '\\n').trim();
  const ns = S.notes.filter(n => n.deckId === d.id), rev = ns.some(n => n.reverse);
  return ['#fiszki', `#talia: ${d.name.replace(/^(👥|🏫)\s*/, '')}`, ...(d.subject ? [`#przedmiot: ${d.subject}`] : []), ...(rev ? ['#odwrotne: tak'] : []),
    ...ns.map(n => {
      const im = id => id && IMG[id] ? `[obraz: shared:${id}] ` : '', src = n.imgSrc && PACK_IMG_OK.test(n.imgSrc) ? `[obraz: ${n.imgSrc}] ` : '';   // 🖼️ obrazki: z pakietu (assets) albo udostępnione (shared_images)
      if (n.type === 'occl') { const s0 = n.imgSrc && PACK_IMG_OK.test(n.imgSrc) ? n.imgSrc : n.imageId && IMG[n.imageId] ? 'shared:' + n.imageId : ''; if (!s0 || !n.boxes?.length) return '';
        return `[luki: ${s0} | ${cl(n.title || '').replace(/[\]|]/g, ' ')}] ` + n.boxes.map(b => `${(b.x * 100).toFixed(1)},${(b.y * 100).toFixed(1)},${(b.w * 100).toFixed(1)},${(b.h * 100).toFixed(1)}=${cl(b.label || '').replace(/;/g, ',')}`).join('; '); }
      return n.type === 'cloze' ? cl(n.text) : (n.front || n.imageId) && n.back ? [(src || im(n.imageId)) + cl(n.front), im(n.backImageId) + cl(n.back), ...(n.hint ? [cl(n.hint)] : []), ...(n.wrong ? ['✗ ' + cl(n.wrong).replace(/\\n/g, '; ')] : [])].join(' | ') : ''; }).filter(Boolean)].join('\n');
}
// gotowy link do talii (albo wybranych fiszek) → { url, short, noImg, big }
async function deckLink(d, notes) {
  const ns = notes || deckNotes(d), txt = deckPackJSON(d, notes), z = await packZip(txt), base = location.origin + location.pathname, online = typeof cloudOn === 'function' && cloudOn();
  const imgs = noteImgIds(ns).filter(id => IMG[id] && txt.includes('shared:' + id));
  // krótki link (#/t/ID) – talia zapisana w bazie; bez konta → długi link z całą talią w adresie
  if (online && z.length < 790000) {
    const key = 'dl:' + d.id, prev = S.stats.deckLinks?.[key], h = z.length + '.' + idHash(z);
    await imgPublish(imgs);   // 🖼️ obrazki – żeby odbiorca je zobaczył
    const noImg = imgs.filter(id => !S.stats.imgPub?.[id]).length;
    if (!notes && prev?.z === h) return { url: `${base}#/t/${prev.id}`, short: true, noImg };
    const AB = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => AB[b % AB.length]).join('');
    try { const r = await SB.from('deck_links').insert({ id, owner: SB_USER.id, name: d.name.slice(0, 80), data: z });
      if (!r.error) { if (!notes) { (S.stats.deckLinks = S.stats.deckLinks || {})[key] = { id, z: h }; save(); } return { url: `${base}#/t/${id}`, short: true, noImg }; } } catch { /* brak sieci / stara baza */ }
  }
  return { url: `${base}#/import?d=${z}`, short: false, noImg: online ? 0 : imgs.length, big: z.length > 6000 };
}
// otwarcie linku (krótkiego lub długiego): od razu cała talia u odbiorcy i strona talii gotowa do nauki
let PACK_BUSY = '', PACK_ERR = '';
async function openPack(text, linked = true) {   // wspólne dla linku, pliku i talii czekającej na założenie konta
  const P = parseAnyPack(text); if (!P.items.length) { toast('W tej talii nie ma fiszek', 3500); return null; }
  P.linked = linked; const n0 = S.notes.length, d = await importPack(P);
  if (d && S.notes.length > n0) celebrate(`📚 Masz talię „${d.name}”!`, `${S.notes.filter(n => n.deckId === d.id).length} fiszek – możesz od razu się uczyć`);
  return d;
}
async function importZip(z) {
  const d = await openPack(await packUnzip(z)); IMPORT_SRC = '';
  location.replace(location.pathname + (d ? '#/deck/' + d.id : '#/'));
}
const packWait = (ic, t, sub, btn = '') => ({ tab: 'home', html: `<div class="card center" style="padding:40px 16px"><div style="font-size:44px">${ic}</div><h2>${t}</h2><p class="muted small">${sub}</p>${btn}</div>` });
ROUTES.t = parts => {
  const id = (parts[1] || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
  if (!id) return packWait('🔗', 'Link jest niepełny', 'Poproś o wysłanie go jeszcze raz.', '<button class="primary" data-go="#/">Na start</button>');
  if (PACK_ERR.startsWith(id + '|')) return packWait('😕', 'Nie udało się otworzyć talii', esc(PACK_ERR.slice(id.length + 1)), '<div class="row" style="justify-content:center"><button class="primary" data-act="pack-retry">🔄 Spróbuj ponownie</button><button data-go="#/">Na start</button></div>');
  if (PACK_BUSY !== id) {
    PACK_BUSY = id;
    (async () => {
      for (let i = 0; i < 40 && !(typeof SB !== 'undefined' && SB); i++) await new Promise(r => setTimeout(r, 250));
      if (typeof SB === 'undefined' || !SB) throw new Error('Brak połączenia z bazą – sprawdź internet.');
      const r = await SB.rpc('get_deck_link', { p_id: id });
      if (r.error) throw new Error('Baza nie odpowiada – sprawdź internet.'); if (!r.data) throw new Error('Nie ma takiej talii – link jest błędny albo został usunięty.');
      await importZip(r.data).catch(e => { console.warn(e); throw new Error('Dane talii są uszkodzone. Poproś o nowy link.'); });
    })().catch(e => { PACK_ERR = id + '|' + e.message; }).finally(() => { PACK_BUSY = ''; if (parseRoute().parts[0] === 't') render(); });
  }
  return packWait('📚', 'Pobieram talię…', 'Za chwilę będzie gotowa do nauki.');
};
ACTIONS['pack-retry'] = () => { PACK_ERR = ''; render(); };
window.addEventListener('hashchange', () => { PACK_ERR = ''; });
ROUTES.import = (parts, q) => {
  const f = q.get('f') || '', fv = f + '#' + (q.get('v') || '');   // ?v=… wymusza ponowne pobranie (zaktualizowany pakiet)
  if (f && fv !== IMPORT_SRC && /^assets\/imports\/[\w.-]+\.txt$/.test(f)) {
    IMPORT_SRC = fv;
    fetch(f + '?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.text() : Promise.reject(r.status)).then(t => { IMPORT_TXT = t; render(); })
      .catch(() => toast('Nie udało się pobrać pakietu – spróbuj za 1–2 min (GitHub publikuje plik)', 5000));
  }
  const dz = q.get('d') || '';
  if (dz && 'z:' + dz.length + dz.slice(-12) !== IMPORT_SRC) { IMPORT_SRC = 'z:' + dz.length + dz.slice(-12); importZip(dz).catch(() => { toast('Ten link do talii jest niepełny – komunikator mógł go uciąć. Poproś o krótki link albo plik.', 6000); go('#/'); }); return packWait('📚', 'Otwieram talię…', 'Za chwilę będzie gotowa do nauki.'); }
  if (dz) return packWait('📚', 'Otwieram talię…', 'Za chwilę będzie gotowa do nauki.');
  const P = parseAnyPack(IMPORT_TXT);
  return { tab: 'add', html: `
  <div class="row nowrap"><button class="iconbtn" data-go="#/add">‹</button><h1 class="grow" style="margin:0">📥 Pakiet fiszek</h1></div>
  <div class="card">
    <p class="small muted" style="margin-top:0">Wklej pakiet przygotowany np. przez Claude ze zdjęć slajdów albo notatek. Jedna fiszka w linii: <code>pytanie | odpowiedź</code> albo z tabulatorem (eksport z <b>Quizletu</b>), luki: <code>{{c1::…}}</code>, nazwa talii: <code>#talia: …</code>.</p>
    <textarea id="pack-in" rows="9" placeholder="#talia: Anatomia – kończyna dolna&#10;Najdłuższa kość człowieka | kość udowa (femur)&#10;Mięsień {{c1::czworogłowy}} prostuje staw kolanowy">${esc(IMPORT_TXT)}</textarea>
    <div class="row"><button class="grow" data-act="pack-paste">📋 Wklej ze schowka</button><button class="grow" data-act="pack-file">📄 Z pliku</button><button class="grow" data-act="pack-preview">👀 Podgląd</button></div>
  </div>
  ${P.items.length ? `<div class="card"><div class="row nowrap"><b class="grow">${esc(P.deck || 'Nowa talia')}</b><span class="small muted">${P.items.length} ${plural(P.items.length, 'fiszka', 'fiszki', 'fiszek')}${P.subject ? ' · ' + esc(P.subject) : ''}</span></div>
    <div class="pack-list">${P.items.slice(0, 40).map(x => x.occl ? `<div class="pack-it"><span class="tag">obraz z lukami</span><b>${esc(x.occl.title || 'Obraz')}</b><span>${x.occl.boxes.length} ${plural(x.occl.boxes.length, 'luka', 'luki', 'luk')}</span></div>` : x.cloze ? `<div class="pack-it"><span class="tag">luka</span>${fmt(x.cloze.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, '[$1]'))}</div>`
      : `<div class="pack-it"><b>${fmt(x.front)}</b><span>${fmt(x.back)}</span>${x.hint ? `<small>💡 ${fmt(x.hint)}</small>` : ''}</div>`).join('')}${P.items.length > 40 ? `<p class="small muted center">…i ${P.items.length - 40} więcej</p>` : ''}</div>
    ${P.paired ? '<p class="small" style="color:#ca8a04">Brak separatora – połączyłem kolejne linie w pary (pojęcie, definicja). Sprawdź podgląd!</p>' : ''}
    ${P.bad && !P.paired ? `<p class="small" style="color:#dc2626">Pominięto ${P.bad} ${plural(P.bad, 'linię', 'linie', 'linii')} bez separatora „ | ”.</p>` : ''}
    <button class="primary block" data-act="pack-import" style="min-height:54px">📥 Dodaj do aplikacji</button></div>` : ''}` };
};
Object.assign(ACTIONS, {
  'pack-file': async () => { const file = await pickFile('.json,.txt,.csv,.tsv'); if (!file) return; const t = await file.text().catch(() => '');
    if (parsePackJSON(t)) return openPack(t).catch(() => toast('Nie udało się otworzyć pliku', 3500));
    IMPORT_TXT = t.slice(0, 2e6); render(); },
  'pack-paste': async () => { try { IMPORT_TXT = await navigator.clipboard.readText(); render(); } catch { toast('Wklej ręcznie w pole (przytrzymaj → Wklej)'); } },
  'pack-preview': () => { IMPORT_TXT = $('#pack-in')?.value || ''; render(); },
  'pack-import': () => { IMPORT_TXT = $('#pack-in')?.value || IMPORT_TXT; importPack(parseAnyPack(IMPORT_TXT)); },
});
document.addEventListener('input', e => { if (e.target.id === 'pack-in') IMPORT_TXT = e.target.value; });
// wejście w zakładce Dodaj
const impAdd0 = viewAdd;
viewAdd = function (editId, ...a) {
  const h = impAdd0(editId, ...a);
  return editId ? h : `<button class="card row nowrap pack-cta" data-act="link-paste"><span class="pack-ic">🔗</span><span class="grow"><b>Wklej link do talii</b><small class="muted">Znajomy wysłał Ci link? Skopiuj go i stuknij tutaj</small></span><span>›</span></button><button class="card row nowrap pack-cta" data-go="#/import"><span class="pack-ic">📥</span><span class="grow"><b>Pakiet fiszek</b><small class="muted">Gotowa talia z tekstu – np. ze zdjęć slajdów przerobionych przez Claude</small></span><span>›</span></button>` + h;
};

// jednorazowo: stare dopiski „literówka” z pakietu Angielski kolokwium → wyjaśnienia, na czym polegał błąd
const QL_HINT_FIX = {"w Quizlecie: „Adjust a footstraps” (literówka)": "Błąd w Quizlecie: „Adjust a footstraps”. Rodzajnik „a” (= jeden) nie stoi przed liczbą mnogą – footstraps to wiele pasków, więc „the footstraps”.", "w Quizlecie: „Grap the handle” (literówka)": "Błąd w Quizlecie: „Grap”. Takiego słowa nie ma – chwytać = grab. Skojarzenie: grab ≈ grabie, którymi chwytasz liście.", "w Quizlecie: „Joins” (literówka)": "Błąd w Quizlecie: „Joins”. Join = łączyć, dołączać. Staw to joint – z „t” na końcu (stawy = joints).", "w Quizlecie: „Chichen pox” (literówka)": "Błąd w Quizlecie: „Chichen pox”. Kurczak = chicken, ospa wietrzna = chickenpox (pisane razem).", "w Quizlecie było „Menrally handicapped” – to znaczy co innego (niepełnosprawny umysłowo); ruchowa = physically disabled": "W Quizlecie było „Mentally handicapped” – to znaczy niepełnosprawny umysłowo. Niepełnosprawność ruchowa = physically disabled.", "w Quizlecie: „rouing” (literówka)": "Błąd w Quizlecie: „rouing” – to zapis wymowy. Wiosłować = row [czyt. rou], wioślarstwo = rowing.", "w Quizlecie było „Recoverment” – takiego słowa nie ma": "Błąd w Quizlecie: „Recoverment” – takiego słowa nie ma. Recover = wyzdrowieć, recovery = wyzdrowienie.", "w Quizlecie było „Cycle” (= jeździć na rowerze); kolarstwo jako sport = cycling": "W Quizlecie było „Cycle” – to czasownik (jeździć na rowerze). Kolarstwo jako sport = cycling.", "w Quizlecie: „Achivemnet” (literówka)": "Błąd w Quizlecie: „Achivemnet” – przestawione litery. Achieve (osiągnąć) + -ment = achievement.", "w Quizlecie: „lin on your back” (literówka)": "Błąd w Quizlecie: „lin”. Lie = leżeć / połóż się. Nie myl z lay (= kłaść coś).", "w Quizlecie: „bent your knees” (literówka)": "Błąd w Quizlecie: „bent”. Polecenie to bend (zegnij); bent to forma przeszła – „knees bent” = ze zgiętymi kolanami."};
on('start', () => { let n = 0; for (const x of S.notes) if (x.hint && QL_HINT_FIX[x.hint]) { x.hint = QL_HINT_FIX[x.hint]; touch(x); n++; } if (n) save(); });
