'use strict';
/* 👥 Wspólna talia: Ty i znajomi dodajecie fiszki do jednej talii, każdy uczy się z własnym postępem.
   Bez zmian w bazie: zmiany lecą jako ukryte wiadomości czatu między znajomymi (tabela messages, limit ~2 kB):
     {sdi: {id, name, owner, members}, text}  – zaproszenie (widoczne w czacie, z przyciskiem „Dołącz”)
     {sd: id, notes: [...]}                   – paczka nowych / zmienionych fiszek (ukryta)
     {sd: id, part: {id, i, n, s}}            – kawałek jednej długiej fiszki (składany u odbiorcy)
     {sd: id, del: [noteId…]}                 – usunięte fiszki (ukryta)
     {sd: id, members: [...]}                 – nowa lista członków (ukryta)
   Fiszki zachowują swoje id u wszystkich, więc zmiana jednej osoby nadpisuje starszą wersję (nowsze „mod” wygrywa).
   Zdjęcia nie mieszczą się w wiadomości – idą osobno do tabeli shared_images (odczyt po id dla zalogowanych), a odbiorca dociąga brakujące. */

const SHARE_FIELDS = ['id', 'type', 'front', 'back', 'hint', 'extra', 'wrong', 'text', 'reverse', 'revOnly', 'title', 'created', 'mod', 'imageId', 'backImageId', 'imgSrc', 'bimgSrc', 'boxes', 'hideAll', 'style'];
// 🖼️ obrazki fiszek do udostępnienia: wysyłka do shared_images (raz na obrazek) i dociąganie brakujących
const noteImgIds = ns => [...new Set(ns.flatMap(n => [n.imageId, n.backImageId]).filter(id => id && okId(id)))];
async function imgPublish(ids) {
  if (!cloudOn()) return;
  const done = S.stats.imgPub = S.stats.imgPub || {}, todo = ids.filter(id => IMG[id] && !done[id] && okImgData(IMG[id]) && IMG[id].length < 2.9e6);
  for (let i = 0; i < todo.length; i += 3) {
    const part = todo.slice(i, i + 3), r = await SB.from('shared_images').upsert(part.map(id => ({ id, data: IMG[id] })), { onConflict: 'id', ignoreDuplicates: true });
    if (r.error) { console.warn('img publish', r.error.message); return; }
    part.forEach(id => { done[id] = 1; });
  }
  if (todo.length) save();
}
async function imgFetchShared(ids) {
  if (!cloudOn()) return 0; const need = ids.filter(id => okId(id) && !IMG[id]); let n = 0;
  for (let i = 0; i < need.length; i += 8) {
    const r = await SB.from('shared_images').select('id,data').in('id', need.slice(i, i + 8)); if (r.error) { console.warn('img fetch', r.error.message); break; }
    for (const row of r.data || []) { if (!okId(row.id) || !okImgData(row.data)) continue; IMG[row.id] = row.data; await DB.set('img:' + row.id, row.data); n++; }
  }
  return n;
}
async function imgFetchMissing() { const n = await imgFetchShared([...referencedImages()].filter(id => !IMG[id])); if (n) render(); }
// obrazki z talii, które udostępniasz (wspólne talie i talie z linkiem) – wysyłane przy synchronizacji
const sharedImgIds = () => noteImgIds(S.notes.filter(n => { const d = deckById(n.deckId); return d && (d.share?.id || S.stats.deckLinks?.['dl:' + d.id]); }));
const sharedDecks = () => S.decks.filter(d => d.share?.id);
const deckByShare = sid => S.decks.find(d => d.share?.id === sid);
const shareNote = n => Object.fromEntries(SHARE_FIELDS.filter(k => n[k] !== undefined && n[k] !== '').map(k => [k, n[k]]));

// paczki mieszczące się w limicie serwera: length(body::text) < 2000. Postgres dopisuje spację po każdym „:” i „,”,
// więc liczymy je z zapasem (wcześniej duże paczki po cichu przepadały). Za długa fiszka idzie w kawałkach.
const SHARE_MAX = 1800, jbLen = j => j.length + (j.match(/[:,]/g) || []).length;
function shareBundles(notes) {   // → [{ ids, body }]
  const out = []; let cur = [], ids = [], size = 0;
  const flush = () => { if (cur.length) out.push({ ids, body: { notes: cur } }); cur = []; ids = []; size = 0; };
  for (const n of notes) {
    const x = shareNote(n), j = JSON.stringify(x), l = jbLen(j) + 2;
    if (l > SHARE_MAX) { flush();
      const pid = 'p' + uid(), parts = []; let s = '', sl = 0;
      for (const ch of j) { const k = JSON.stringify(ch).length - 2 + (/[:,]/.test(ch) ? 1 : 0); if (sl + k > SHARE_MAX - 150) { parts.push(s); s = ''; sl = 0; } s += ch; sl += k; } parts.push(s);
      if (parts.length > 60) { console.warn('fiszka za długa do wspólnej talii', n.id); continue; }
      parts.forEach((p, i) => out.push({ ids: i === parts.length - 1 ? [n.id] : [], body: { part: { id: pid, i, n: parts.length, s: p } } })); continue; }
    if (size + l > SHARE_MAX) flush();
    cur.push(x); ids.push(n.id); size += l;
  }
  flush(); return out;
}
const friendIds = () => new Set((CLOUD_FRIENDS || []).map(f => f.id));
async function sendTo(uids, body) { for (const u of uids) if (u !== myId()) await sendMsg(u, 'text', body); }

// ---------- wysyłanie zmian (po zapisie, z opóźnieniem)
// Serwer przyjmuje 30 wiadomości na minutę. Wysyłamy w tym tempie, a fiszkę oznaczamy jako wysłaną dopiero,
// gdy naprawdę dotarła – po błędzie albo zamknięciu aplikacji reszta dosyła się później.
let shareTimer = null, sharePushing = false, SH_SENT = [];
const shareSoon = ms => { clearTimeout(shareTimer); shareTimer = setTimeout(sharePush, ms); };
on('save', () => { if (sharedDecks().length && !sharePushing) shareSoon(4000); });
async function shareSend(u, body) {
  const now = Date.now(); SH_SENT = SH_SENT.filter(t => now - t < 65e3);
  if (SH_SENT.length >= 24) throw Object.assign(new Error('tempo'), { wait: 66e3 - (now - SH_SENT[0]) });   // zapas na zwykłe wiadomości
  SH_SENT.push(now);
  const r = await SB.from('messages').insert({ from_id: myId(), to_id: u, kind: 'text', body });
  if (!r.error) return;
  if (/row-level|policy|blocked/i.test(r.error.message)) throw Object.assign(new Error(r.error.message), { skip: true });   // już nie znajomy / zablokował
  throw new Error(r.error.message);
}
async function sharePush() {
  if (sharePushing || !cloudOn()) return; sharePushing = true; let again = 0;
  try {
    const fr = friendIds();
    for (const d of sharedDecks()) {
      const sh = d.share, dead = new Set(), to = (sh.members || []).filter(u => u !== myId() && fr.has(u)); if (!to.length) continue;
      sh.sent = sh.sent || {}; const todo = sh.todo = sh.todo || {};
      const send = async (us, body) => { for (const u of us) { if (dead.has(u)) continue; try { await shareSend(u, body); } catch (e) { if (!e.skip) throw e; dead.add(u); } } };
      const notes = S.notes.filter(n => n.deckId === d.id), byId = new Map(notes.map(n => [n.id, n]));
      // nowi członkowie: cała talia (kolejka zapisana w talii – przetrwa zamknięcie aplikacji)
      for (const u of Object.keys(todo)) {
        if (!to.includes(u)) { if (!(sh.members || []).includes(u)) delete todo[u]; continue; }
        const ns = todo[u].map(id => byId.get(id)).filter(Boolean); await imgPublish(noteImgIds(ns));
        for (const b of shareBundles(ns)) { await send([u], { sd: sh.id, ...b.body }); if (b.ids.length) { const done = new Set(b.ids); todo[u] = todo[u].filter(id => !done.has(id)); } }
        delete todo[u];
      }
      const mod = n => n.mod || n.created || 0, changed = notes.filter(n => mod(n) > (sh.sent[n.id] || 0)), was = new Map(changed.map(n => [n.id, mod(n)]));
      const gone = Object.keys(sh.sent).filter(id => !byId.has(id));
      if (changed.length) await imgPublish(noteImgIds(changed));
      for (const b of shareBundles(changed)) { await send(to, { sd: sh.id, ...b.body }); b.ids.forEach(id => { sh.sent[id] = was.get(id); }); }
      for (let i = 0; i < gone.length; i += 40) { const part = gone.slice(i, i + 40); await send(to, { sd: sh.id, del: part }); part.forEach(id => delete sh.sent[id]); }
      if (changed.length || gone.length) touch(d);
    }
  } catch (e) { console.warn('share push', e); again = e.wait || 60e3; }
  finally { sharePushing = false; DB.set('state', S); if (again) shareSoon(Math.max(3000, again)); }
}

// ---------- odbiór (wywoływane po każdym wczytaniu wiadomości)
function shareApply(m) {
  const b = m.body || {}, d = deckByShare(b.sd); if (!d) return false;
  const sh = d.share; sh.sent = sh.sent || {};
  // 🔒 zmiany tylko od członków talii; listę członków poszerza tylko właściciel
  if (!(sh.members || []).includes(m.from_id)) return false;
  if (b.members && m.from_id === sh.owner) sh.members = [...new Set([...(sh.members || []), ...b.members])].slice(0, 50);
  let notes = b.notes || [];
  if (b.part && typeof MSGS !== 'undefined') {   // długa fiszka w kawałkach: składamy, gdy są wszystkie
    const ps = MSGS.filter(x => x.from_id === m.from_id && x.body?.sd === b.sd && x.body.part?.id === b.part.id).map(x => x.body.part), by = new Map(ps.map(p => [p.i, p.s]));
    if (by.size === b.part.n) try { notes = [sNote(JSON.parse(Array.from({ length: b.part.n }, (_, i) => by.get(i)).join('')))].filter(Boolean); } catch { notes = []; }
  }
  for (const x of notes) {
    if (!x?.id || (S.tomb[x.id] && S.tomb[x.id] >= (x.mod || 0))) continue;
    let n = noteById(x.id);
    if (n && n.deckId !== d.id) continue;      // nie pozwalamy „przejąć” fiszki z innej talii
    if (n && (n.mod || 0) >= (x.mod || 0)) continue;
    if (!n) { n = { ...x, deckId: d.id }; S.notes.push(n); } else Object.assign(n, x, { deckId: d.id });
    n.mod = x.mod || Date.now(); syncCards(n); sh.sent[n.id] = n.mod;
  }
  for (const id of b.del || []) { const n = noteById(id); if (n && n.deckId === d.id) deleteNote(n, true); delete sh.sent[id]; }
  if (notes.some(x => x.imageId || x.backImageId)) setTimeout(() => imgFetchMissing().catch(() => {}), 500);
  return true;
}
let SHARE_WOKEN = false;
function shareScan() {
  if (typeof MSGS === 'undefined' || !cloudOn()) return;
  if (!SHARE_WOKEN) { SHARE_WOKEN = true; if (sharedDecks().length) shareSoon(5000); }   // zalogowano – doślij, co czekało
  const me = myId(); let changed = false;
  for (const d of sharedDecks()) {   // każda wspólna talia ma własny „przeczytane do”
    const sh = d.share, last = +(sh.lastIn || 0);
    const list = MSGS.filter(m => m.to_id === me && m.body?.sd === sh.id && m.id > last).sort((a, b) => a.id - b.id);
    for (const m of list) { if (shareApply(m)) changed = true; sh.lastIn = m.id; }
    if (list.length) touch(d);
  }
  // ukryte wiadomości od razu „przeczytane”, żeby nie nabijały licznika
  const hidden = MSGS.filter(m => m.to_id === me && m.body?.sd && !m.read_at);
  if (hidden.length) { const now = new Date().toISOString(); hidden.forEach(m => { m.read_at = now; }); SB.from('messages').update({ read_at: now }).in('id', hidden.map(m => m.id)).then(() => {}, () => {}); }
  if (changed || hidden.length) { save(); if (['deck', '', 'chat', 'inbox'].includes(parseRoute().parts[0])) render(); }
}
const shHandle0 = handleMsgs;
handleMsgs = (...a) => { const r = shHandle0(...a); try { shareScan(); } catch (e) { console.warn(e); } return r; };

// ---------- zaproszenie / dołączenie / opuszczenie
async function shareInvite(d, fid) {
  if (!cloudOn()) return toast('Wspólna talia działa po zalogowaniu');
  if (!d.share) { d.share = { id: 'sd' + uid(), owner: myId(), members: [myId()], sent: {} }; }
  const sh = d.share;
  if (sh.members.includes(fid)) return toast('Ten znajomy już jest w tej talii');
  const f = (CLOUD_FRIENDS || []).find(x => x.id === fid);
  const members = [...sh.members, fid];
  if (!await sendMsg(fid, 'text', { sdi: { id: sh.id, name: d.name.slice(0, 60), owner: sh.owner, members }, text: `👥 Zapraszam Cię do wspólnej talii „${d.name}”` })) return;   // nie wysłało się – nikogo nie dopisujemy
  // nowa osoba dostaje wszystkie fiszki (także obrazy z lukami) – kolejka w tle, w tempie, które przyjmuje serwer
  sh.members = members; const ids = S.notes.filter(n => n.deckId === d.id).map(n => n.id); (sh.todo = sh.todo || {})[fid] = ids; touch(d); save();
  // pozostali członkowie dowiadują się o nowej osobie
  await sendTo(sh.members.filter(u => u !== fid && friendIds().has(u)), { sd: sh.id, members: sh.members });
  shareSoon(200);
  touch(d); save(); toast(`👥 Zaproszono ${f?.nick || 'znajomego'} – fiszki (${ids.length}) wysyłają się w tle`, 3500); render();
}
function shareAccept(m) {
  const inv = m.body?.sdi; if (!inv?.id) return;
  if (deckByShare(inv.id)) { toast('Już masz tę wspólną talię'); return go('#/deck/' + deckByShare(inv.id).id); }
  const d = newDeck('👥 ' + String(inv.name || 'Wspólna talia').replace(/^👥\s*/, '').slice(0, 60));
  d.share = { id: inv.id, owner: inv.owner, members: [...new Set([...(inv.members || []), myId()])], sent: {} };
  d.share.lastIn = m.id; touch(d); save();
  shareScan(); toast('👥 Dołączono do wspólnej talii'); go('#/deck/' + d.id);
}

// ---------- widok w talii
function shareCardHTML(d) {
  if (!cloudOn()) return '';
  const sh = d.share, fr = CLOUD_FRIENDS || [];
  const names = (sh?.members || []).map(u => u === myId() ? 'Ty' : fr.find(f => f.id === u)?.nick || 'znajomy');
  const can = fr.filter(f => !(sh?.members || []).includes(f.id));
  return `<details class="share-box"${sh ? ' open' : ''}><summary>👥 ${sh ? `Wspólna talia · ${names.length} os.` : 'Zrób z tego wspólną talię'}</summary>
    ${sh ? `<p class="small" style="margin:6px 0">Razem: <b>${names.map(esc).join(', ')}</b>. Nowe i zmienione fiszki trafiają do wszystkich (także zdjęcia), a każdy ma własny postęp nauki.</p>` : '<p class="small muted" style="margin:6px 0">Zaproś znajomych – wszyscy dodajecie fiszki do tej talii na kolokwium, a każdy uczy się po swojemu.</p>'}
    ${(() => { const left = Object.values(sh?.todo || {}).reduce((a, x) => a + x.length, 0); return left ? `<p class="small muted" style="margin:0 0 6px">📨 Wysyłam jeszcze ${left} ${plural(left, 'fiszkę', 'fiszki', 'fiszek')}…</p>` : ''; })()}
    ${can.length ? `<div class="row nowrap"><select id="share-fid" class="grow">${can.map(f => `<option value="${f.id}">${esc(f.nick || 'Znajomy')}</option>`).join('')}</select><button class="sm primary" data-act="share-invite" data-id="${d.id}">Zaproś</button></div>`
      : `<p class="small muted" style="margin:0">${fr.length ? 'Wszyscy znajomi już są w tej talii.' : 'Dodaj znajomych w rankingu, żeby ich zaprosić.'}</p>`}
    ${sh ? `<button class="sm ghost" data-act="share-leave" data-id="${d.id}" style="margin-top:6px">Opuść wspólną talię (fiszki zostaną u Ciebie)</button>` : ''}</details>`;
}
Object.assign(ACTIONS, {
  'share-invite': el => { const d = deckById(el.dataset.id), fid = $('#share-fid')?.value; if (d && fid) shareInvite(d, fid); },
  'share-accept': el => { const m = MSGS.find(x => x.id === +el.dataset.id); if (m) shareAccept(m); },
  'share-leave': el => { const d = deckById(el.dataset.id); if (!d?.share || !confirm('Opuścić wspólną talię? Fiszki zostaną u Ciebie, ale przestaną się aktualizować.')) return; delete d.share; touch(d); save(); render(); },
});

// 🖼️ jednorazowo: fiszki z obrazkami i obrazy z lukami wysłane wcześniej bez zdjęć idą do członków ponownie
on('start', () => { if (S.stats.shareImgV === 2) return; S.stats.shareImgV = 2;
  // v410: wcześniej część fiszek (obrazki, duże paczki) nie docierała – założyciel talii wysyła wszystko jeszcze raz (powtórki odbiorca pomija)
  for (const d of sharedDecks()) { const sh = d.share; if (sh.sent) for (const n of S.notes) if (n.deckId === d.id && (sh.owner === myId() || n.imageId || n.backImageId || n.type === 'occl')) delete sh.sent[n.id]; }
  save(); });

// niedokończona wysyłka z poprzedniego uruchomienia
on('start', () => { if (sharedDecks().length) shareSoon(15e3); });
