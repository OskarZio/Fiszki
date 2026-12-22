'use strict';
/* 🔨 Kuźnia: płacisz 💎 i od razu masz ulepszenie (+1 … +10). Bez czekania, cegieł i zadań.
   Każdy przedmiot (broń, hełm, pancerz, talizman) ulepszasz osobno; im rzadszy, tym drożej. */
const FORGE_BASE = { common: 40, rare: 70, epic: 110, legendary: 160, mythic: 220 };
const forgeCost = (id, to) => Math.round((FORGE_BASE[GEAR[id]?.r] || 60) * to);
const FORGE_BONUS = { w: n => `⚔️ +${6 * n}% ataku`, h: n => `❤️ +${5 * n} HP`, a: n => `🛡️ +${n}% obrony i +${3 * n} ❤️`, c: n => `🎯 +${n}% krytyka` };
// v411: rozpoczęte wcześniej ulepszenia kończą się od razu, a za 2. stanowisko wraca 1500 💎 (stałe id – bez dubli przy synchronizacji)
function forgeSettle() {
  const h = S.hero; if (!h || !(h.forgeJob?.length || h.forgeSlots === 2)) return;
  h.forge = h.forge || {}; const done = (Array.isArray(h.forgeJob) ? h.forgeJob : []).filter(j => GEAR[j?.id] && j.to >= 1 && j.to <= FORGE_MAX);
  for (const j of done) h.forge[j.id] = Math.max(h.forge[j.id] || 0, j.to);
  if (h.forgeSlots === 2 && !S.wallet.some(w => w.id === 'forge-slot-refund')) S.wallet.push({ id: 'forge-slot-refund', n: 1500, why: 'refund', t: Date.now() });
  h.forgeJob = []; h.forgeSlots = 1; h.mod = Date.now(); save();
}
on('start', forgeSettle);
function forgeUp(id) {
  const h = hero(), g = GEAR[id], to = (h.forge[id] || 0) + 1; if (!g || !ownsGear(id) || to > FORGE_MAX) return;
  if (!spend(forgeCost(id, to), 'forge')) return;
  h.forge[id] = to; h.mod = Date.now(); save(); FORGE_FX = id; render(); FORGE_FX = '';
  try { bossSfx('chest'); } catch { /* bez dźwięku */ } if (to === FORGE_MAX) confetti(120);
}
let FORGE_FX = '';
function forgeHTML() {
  forgeSettle(); const h = hero(), bal = coins(), on = id => h.eq[GEAR[id].slot] === id;
  const own = Object.keys(GEAR).filter(id => ownsGear(id)).sort((a, b) => on(b) - on(a) || (h.forge[b] || 0) - (h.forge[a] || 0));
  const rows = own.map(id => { const x = GEAR[id], f = h.forge[id] || 0, to = f + 1, c = forgeCost(id, to);
    return `<div class="fi${FORGE_FX === id ? ' fi-up' : ''}" style="--rc:${RARITY[x.r].color}"><div class="fi-top">${gearImg(id)}<div class="grow"><b>${esc(x.name)}${f ? ` +${f}` : ''}${on(id) ? ' <small class="fi-on">założone</small>' : ''}</b>
      <small>${f ? 'Teraz: ' + FORGE_BONUS[x.slot](f) : 'Bez ulepszeń'}${f < FORGE_MAX ? `<br>Po ulepszeniu: ${FORGE_BONUS[x.slot](to)}` : ''}</small></div></div>
      ${f >= FORGE_MAX ? '<span class="fi-busy">🏆 maksimum</span>' : `<button class="${bal >= c ? 'primary' : ''}" data-act="forge-go" data-id="${id}">Ulepsz do +${to} · ${c} 💎</button>`}</div>`; }).join('');
  return `<div class="forge2"><b>🔨 Kuźnia</b><p class="small muted" style="margin:6px 0 12px">Płacisz 💎 i od razu masz ulepszenie. Maksimum +${FORGE_MAX}.</p>
    ${own.length ? `<div class="fi-list">${rows}</div>` : '<p class="small muted">Nie masz jeszcze przedmiotów – zdobądź je w walkach z bossami albo w Skrzyni z bronią.</p>'}</div>`;
}
Object.assign(ACTIONS, { 'forge-go': el => forgeUp(el.dataset.id), 'hero-forge': () => { HERO_TAB = 'shop'; HERO_SUB = 'forge'; render(); } });
on('review', (c, g) => { if (g >= 3) S.stats.forgeRev = (S.stats.forgeRev || 0) + 1; });
