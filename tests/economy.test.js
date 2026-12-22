// Test: jedna waluta 💎, trzy skrzynki, natychmiastowa kuźnia, brak nagrody dnia, jedno podsumowanie po nauce.
// Uruchom: python3 -m http.server 8765, potem node tests/economy.test.js
const { chromium } = require('playwright');
const URL_ = process.env.APP_URL || 'http://localhost:8765/', SHOT = process.env.SHOT;
let fails = 0; const check = (ok, msg) => { console.log((ok ? 'OK   ' : 'FAIL ') + msg); if (!ok) fails++; };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await ctx.route('**/config.json*', r => r.fulfill({ status: 404, body: '' }));
  const p = await ctx.newPage(); p.setDefaultTimeout(8000); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const ready = async () => { await p.waitForFunction(() => typeof S !== 'undefined' && S && !document.querySelector('#view .loading')); await p.waitForTimeout(400);
    await p.evaluate(() => { const f = () => document.querySelectorAll('.wl-overlay').forEach(x => x.remove()); new MutationObserver(f).observe(document.body, { childList: true }); f(); }); };
  await p.goto(URL_); await ready();
  check(await p.evaluate(() => S.wallet.filter(w => w.id === 'gold-start').length === 1 && coins() >= 300), 'nowa osoba: 300 💎 na start');
  // dawny zapis: złoto, cegły, żetony, mikstury, skrzynki, trwające ulepszenie
  const before = await p.evaluate(async () => {
    const h = hero(), t = Date.now(), W = (id, n, why) => S.wallet.push({ id, n, why, t }), I = (id, kind, key, q) => S.items.push({ id, kind, key, q, t }); delete S.stats.simp;
    const c0 = coins(); W('g1', 1000, 'boss'); W('g2', -300, 'forge'); I('a1', 'forgemat', 'epic', 3); I('a2', 'forgemat', 'epic', -1); I('a3', 'uptok', 'wup', 2); I('a4', 'potion', 'phoenix', 1); I('a5', 'potion', 'heal', 2);
    I('b1', 'case', 'basic', 2); I('b2', 'case', 'forge', 1); I('b3', 'case', 'epic', 1); I('b4', 'skincase', 'free', 1); I('b5', 'case', 'royal', 1);
    const w = Object.keys(GEAR).find(id => GEAR[id].slot === 'w'); I('c1', 'gear', w, 1); h.eq.w = w; h.forgeJob = [{ id: w, to: 3, start: t, cut: 0 }]; h.forgeSlots = 2; h.mod = t; save(); await DB.set('state', S); return { c0, w, look: itemCount('case', 'look') }; });
  await p.waitForTimeout(700); await p.reload(); await ready();
  const m = await p.evaluate(w => ({ c: coins(), up: hero().forge[w], jobs: hero().forgeJob.length, d: itemCount('case', 'daily'), we: itemCount('case', 'weapon'), l: itemCount('case', 'look'), r: itemCount('case', 'royal'), heal: potionN('heal'), ph: potionN('phoenix') }), before.w);
  const exp = before.c0 + 700 + 160 + 300 + 150 + 1500;
  check(m.c >= exp && m.c <= exp + 700, `złoto, cegły, żetony i mikstury → 💎 (${before.c0} → ${m.c}, oczekiwane ${exp} + ew. osiągnięcia)`);
  check(m.up === 3 && m.jobs === 0, 'trwające ulepszenie od razu gotowe'); check(m.d === 2 && m.we === 1 && m.l >= 2 && m.r === 1, `stare skrzynki → nowe (${JSON.stringify(m)})`); check(m.heal === 2 && m.ph === 0, 'mikstury: zostają 3 rodzaje');
  const r = await p.evaluate(async w => {
    const o = {}, wt = ms => new Promise(r => setTimeout(r, ms)); let c = coins(); forgeUp(w); o.forge = hero().forge[w] === 4 && coins() === c - forgeCost(w, 4);
    // synchronizacja z tym samym zapisem nic nie dubluje
    c = coins(); const R = structuredClone(S); (typeof mergeState === 'function' ? mergeState : typeof mergeRemote === 'function' ? mergeRemote : () => {})(R); o.sync = coins() === c;
    // każda skrzynka: tylko poprawne nagrody, szanse = 100%
    o.sum = Object.keys(CASES).map(k => Math.round(caseDrops(k).reduce((a, x) => a + x.p, 0)));
    const seen = {}; o.badPrize = 0; for (const k of Object.keys(CASES)) for (let i = 0; i < 400; i++) { const x = rollPrize(k); (seen[k] = seen[k] || new Set()).add(x.kind); if (!x.name || !RARITY[x.r] || /undefined|NaN/.test(x.name + (x.ico || ''))) o.badPrize++; }
    o.seen = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].sort().join()]));
    // średnia wartość zwrotu za duplikaty niższa niż cena (nie da się farmić)
    let v = 0; for (let i = 0; i < 4000; i++) { const x = rollPrize('weapon'); v += GEAR_DUP[x.r]; } o.dup = v / 4000 < CASES.weapon.price;
    c = coins(); const g = { kind: 'gear', id: w, r: GEAR[w].r }; grantPrize(g, 'weapon'); o.dupGems = coins() - c === GEAR_DUP[GEAR[w].r];
    o.draw = battleReward({ t: SIMP_T + 1, won: 0 }) === 0 && battleReward({ t: SIMP_T + 1, won: 1 }) === 50 && battleReward({ t: 1, won: 0 }) === 25;
    o.boss = Array.from({ length: 300 }, () => rollLoot(4)).every(x => x.k !== 'potion' || POTIONS[x.id]);
    return o; }, before.w);
  check(r.forge, 'kuźnia: ulepszenie od razu, cena pobrana'); check(r.sync, 'ponowna synchronizacja nie zmienia salda'); check(r.sum.every(x => x === 100), 'szanse w skrzynkach sumują się do 100%: ' + r.sum); check(!r.badPrize, 'nagrody mają nazwy i obrazki ' + JSON.stringify(r.seen));
  check(r.dup, 'duplikaty nie zwracają więcej niż cena'); check(r.dupGems, 'duplikat = 💎'); check(r.draw, 'bitwy: płatna tylko wygrana, historia bez zmian'); check(r.boss, 'łupy bossów bez wycofanych mikstur');
  // otwarcie w sklepie
  await p.waitForTimeout(1500);   // darmowa skrzynka powitalna dochodzi z opóźnieniem
  await p.evaluate(() => { location.hash = '#/shop'; }); await p.waitForTimeout(300); if (SHOT) await p.screenshot({ path: SHOT + '-shop.png' });
  check(await p.evaluate(() => [...document.querySelectorAll('.case-row')].every(r => r.querySelector('.cr-mid').getBoundingClientRect().right <= r.querySelector('.cr-btns button, .cr-btns small').getBoundingClientRect().left + 1)), 'sklep: opis nie wchodzi pod przycisk');
  for (const k of ['look', 'daily', 'weapon']) { await p.evaluate(k => { SPIN = null; location.hash = `#/case/${k}?free=1`; }, k); await p.waitForTimeout(250); const n0 = await p.evaluate(k => itemCount('case', k), k);
    await p.click('[data-act="case-spin"]'); await p.waitForSelector('.card.reveal'); check(await p.evaluate(([k, n]) => itemCount('case', k) === n - 1 && !document.querySelector('.celebrate b')?.textContent.includes('MITYCZNA'), [k, n0]), 'otwarcie: ' + k); if (SHOT) await p.screenshot({ path: `${SHOT}-open-${k}.png` }); }
  await p.evaluate(() => { HERO_TAB = 'shop'; HERO_SUB = 'forge'; location.hash = '#/hero'; }); await p.waitForTimeout(300); if (SHOT) await p.screenshot({ path: SHOT + '-forge.png' });
  // nauka: nic nie wyskakuje, wszystko na końcu
  await p.evaluate(() => { document.querySelectorAll('.celebrate').forEach(x => x.remove()); S.items = S.items.filter(i => !/^daily-/.test(i.id)); S.settings.goal = 3; const d = newDeck('Test'); for (let i = 0; i < 6; i++) addNote({ deckId: d.id, type: 'basic', front: 'q' + i, back: 'a' + i, hint: '', extra: '' }); save(); location.hash = `#/study/${d.id}/type`; }); await p.waitForTimeout(900);
  await p.evaluate(() => document.querySelectorAll('.celebrate').forEach(x => x.remove()));
  let pop = 0; for (let i = 0; i < 6; i++) { await p.evaluate(() => { const s = SESSION; s.shown = true; s.verdict = 'ok'; s.typed = 'x'; answer(4); }); await p.waitForTimeout(350); pop += await p.evaluate(() => document.querySelectorAll('.celebrate').length); }
  await p.waitForTimeout(2300); const e = await p.evaluate(() => ({ pop: document.querySelectorAll('.celebrate').length, txt: document.querySelector('#rew-sum')?.innerText || '' }));
  if (SHOT) { await p.evaluate(() => document.querySelector('#rew-sum')?.scrollIntoView({ block: 'end' })); await p.screenshot({ path: SHOT + '-end.png' }); }
  check(pop + e.pop === 0, 'w trakcie nauki i na jej końcu żadnych wyskakujących okienek'); check(/Cel dzienny/.test(e.txt) && /Codzienna skrzynka/.test(e.txt), 'jedno podsumowanie: ' + e.txt.replace(/\n/g, ' | '));
  await p.evaluate(() => { location.hash = '#/'; }); await p.waitForTimeout(500); check(await p.evaluate(() => REW.length === 0 && !document.querySelector('.celebrate')), 'pokazane nagrody nie wracają po wyjściu');
  await p.evaluate(() => { for (let i = 0; i < 5; i++) celebrate('Komunikat ' + i, 'opis'); }); check(await p.evaluate(() => document.querySelectorAll('.celebrate').length) === 1, 'kilka komunikatów naraz = jedno okienko'); await p.waitForTimeout(450); if (SHOT) await p.screenshot({ path: SHOT + '-cel.png' });
  // brak nagrody dnia
  const txt = await p.evaluate(async () => { let t = ''; for (const h of ['#/', '#/me', '#/more', '#/quests', '#/inv', '#/shop', '#/season', '#/cos']) { location.hash = h; await new Promise(r => setTimeout(r, 120)); t += [document.querySelector('#view'), document.querySelector('#tabs')].map(x => x?.innerText || '').join(' '); } return t; });
  check(!/Nagroda dnia/i.test(txt) && !(await p.$('.dr-box')), 'nagroda dnia usunięta'); check(!/🪙|cegł|żeton/i.test(txt), 'brak śladów starych walut w widokach ' + (txt.match(/.{0,40}(🪙|cegł|żeton).{0,40}/i)?.[0] || ''));
  check(!errs.length, 'brak wyjątków JS' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); console.log(fails ? `${fails} błędów` : 'Wszystko OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL wyjątek testu', String(e).slice(0, 600)); process.exit(1); });
