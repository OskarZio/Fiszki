'use strict';
/* Konto w chmurze (Supabase): logowanie e-mailem i hasłem, synchronizacja fiszek na koncie,
   ranking znajomych z bazy oraz kanały Realtime do bitew (zamiast publicznego przekaźnika).
   Adres projektu i klucz „anon” ustawia host (Panel hosta → Supabase) – trafiają do assets/config.json,
   więc każdy użytkownik łączy się automatycznie. Klucz „anon” jest publiczny z założenia; dane chronią
   reguły RLS w bazie (supabase.sql). */

let CLOUD_READY = false;
let SB = null, SB_USER = null, SB_CFG = null, SB_PROFILE = null, CLOUD_FRIENDS = [], cloudBusy = false, cloudTimer;
// 🔑 powrót z maila potwierdzającego / logowania Google: Supabase dokleja do adresu tokeny (#access_token=…) albo błąd (#error=…).
// Zabieramy je z adresu, ZANIM zobaczy je router (wcześniej pokazywał wtedy błąd strony), i logujemy po załadowaniu Supabase.
const AUTH_RET = (() => { try {
  const h = location.hash.replace(/^#\/?/, ''), q = new URLSearchParams(location.search), hp = new URLSearchParams(h.includes('=') ? h : '');
  const r = { at: hp.get('access_token'), rt: hp.get('refresh_token'), type: hp.get('type'), code: q.get('code'), err: hp.get('error_description') || q.get('error_description') || hp.get('error') || q.get('error'), errCode: hp.get('error_code') || q.get('error_code') };
  if (r.at || r.code || r.err) { history.replaceState(null, '', location.pathname + '#/'); return r; }
} catch { /* */ } return null; })();
const authErr = m => { m = String(m || '');
  return /rate limit|too many/i.test(m) ? 'Za dużo prób albo maili w krótkim czasie – odczekaj kilka minut i spróbuj ponownie'
    : /confirm/i.test(m) ? 'Najpierw potwierdź e-mail (link w skrzynce – sprawdź też spam)'
    : /invalid login|invalid credentials/i.test(m) ? 'Zły e-mail lub hasło'
    : /already registered|already exists/i.test(m) ? 'To konto już istnieje – zaloguj się'
    : /expired|otp/i.test(m) ? 'Link z maila wygasł albo był już użyty. Spróbuj się zalogować – konto mogło zostać już potwierdzone'
    : /password/i.test(m) ? 'Hasło jest za słabe – min. 10 znaków, litery i cyfry'
    : /fetch|network|load failed/i.test(m) ? 'Brak połączenia z serwerem – sprawdź internet i spróbuj jeszcze raz'
    : 'Błąd: ' + m; };
async function authReturn() {
  const r = AUTH_RET; if (!r || !SB) return;
  try {
    if (r.err) return toast(authErr(r.errCode || r.err), 7000);
    if (r.at && r.rt) { const { error } = await SB.auth.setSession({ access_token: r.at, refresh_token: r.rt }); if (error) throw error; }
    else if (r.code) { const { error } = await SB.auth.exchangeCodeForSession(r.code); if (error) throw error; }
    toast(r.type === 'signup' ? '✅ E-mail potwierdzony – jesteś zalogowany' : '✅ Zalogowano', 4000);
  } catch (e) { toast(authErr(e.message), 6000); }
}
const cloudOn = () => !!(SB && SB_USER);

// adres i klucz w config.json są zakodowane (pole „sb”), żeby automaty przeszukujące GitHuba nie zbierały klucza;
// sam klucz „anon” jest publiczny z natury – bezpieczeństwo daje RLS i blokady w bazie (supabase.sql)
const sbPack = (url, key) => btoa(unescape(encodeURIComponent(JSON.stringify([url, key])))).split('').reverse().join('');
function sbUnpack(x) { if (!x || x.supabaseUrl || !x.sb) return x; try { const [u, k] = JSON.parse(decodeURIComponent(escape(atob(x.sb.split('').reverse().join(''))))); return { ...x, supabaseUrl: u, supabaseAnonKey: k }; } catch { return null; } }
async function loadCloudConfig() {
  if (S.settings.sbUrl && S.settings.sbKey) return { url: S.settings.sbUrl, key: S.settings.sbKey, local: true };
  const get = url => fetch(url, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const repo = typeof hostRepo === 'function' ? hostRepo() : 'OskarZio/aa';
  const [a, b] = await Promise.all([get('assets/config.json?t=' + Date.now()), get(`https://raw.githubusercontent.com/${repo}/HEAD/assets/config.json?t=${Date.now()}`)]);
  const c = [a, b].map(sbUnpack).filter(x => x?.supabaseUrl && x?.supabaseAnonKey).sort((x, y) => (y.updated || 0) - (x.updated || 0))[0];
  return c ? { url: c.supabaseUrl, key: c.supabaseAnonKey, owner: c.policyOwner || null } : null;
}
// 🔒 konto, ranking i czat działają tylko w oficjalnej aplikacji – skopiowana strona na innym adresie zostaje bez chmury
const OFFICIAL_HOSTS = ['oskarzio.github.io', 'localhost', '127.0.0.1'];
const isOfficial = () => OFFICIAL_HOSTS.includes(location.hostname);
function unofficialBanner() {
  if (isOfficial() || document.getElementById('unoff')) return;
  const d = document.createElement('div'); d.id = 'unoff';
  d.innerHTML = '⚠️ To nieoficjalna kopia Fiszek – konto, ranking i czat są tu wyłączone. Oficjalna aplikacja: <a href="https://oskarzio.github.io/Fiszki/">oskarzio.github.io/Fiszki</a>';
  document.body.prepend(d);
}
async function initCloud() {
  try {
    if (!isOfficial()) { SB_CFG = null; unofficialBanner(); return; }
    // ⚡ biblioteka bazy pobiera się równolegle z konfiguracją (wcześniej po kolei – dłuższe „ładowanie” konta)
    const libP = typeof supabase === 'undefined' ? loadScript('vendor/supabase.js').catch(() => null) : null;
    const cfg = await loadCloudConfig(); if (!cfg) { SB_CFG = null; return; }
    if (SB && SB_CFG && SB_CFG.url === cfg.url && SB_CFG.key === cfg.key) return;   // już połączone
    SB_CFG = cfg;
    if (libP) await libP; if (typeof supabase === 'undefined') await loadScript('vendor/supabase.js');
    stayInCheck();
    SB = supabase.createClient(SB_CFG.url, SB_CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    let { data } = await SB.auth.getSession();
    // 🔐 nie wylogowuj: kopia sesji w osobnym miejscu – gdy biblioteka zgubi sesję (np. błąd sieci przy odświeżaniu), przywracamy ją
    if (!data?.session) data = { session: await sessRestore() };
    setCloudUser(data?.session?.user || null);
    SB.auth.onAuthStateChange(async (ev, session) => {
      if (session) sessSave(session);
      if (ev === 'SIGNED_OUT' && !SESS_MANUAL_OUT) { const back = await sessRestore(); if (back) return setCloudUser(back.user); }
      setCloudUser(session?.user || null);
    });
    await authReturn(); CLOUD_READY = true; authGate();
    rerenderIf(['more', 'me', 'rank', '']);
  } catch (e) { console.warn('Supabase', e); SB = null; }
  finally { CLOUD_READY = true; }
}
on('start', initCloud);
function rerenderIf(routes) { if (routes.includes(parseRoute().parts[0] || '')) render(); }
function setCloudUser(u) {
  const changed = (u?.id || null) !== (SB_USER?.id || null);
  SB_USER = u;
  if (changed && u) {
    // 🔒 inne konto na tym samym urządzeniu: nie mieszamy po cichu cudzych fiszek z nowym kontem
    const owner = S.settings.ownerUid;
    if (owner && owner !== u.id && (S.notes.length || S.decks.length > 1)) {
      if (!confirm('Na tym urządzeniu są fiszki z innego konta.\n\nOK – dołącz je do konta, na które się logujesz\nAnuluj – usuń je z urządzenia i pobierz tylko dane tego konta')) {
        S.settings.ownerUid = u.id; save();
        return (typeof wipeDevice === 'function' ? wipeDevice(true) : Promise.resolve()).then(() => location.reload());
      }
    }
    S.settings.ownerUid = u.id; save();
    cloudSync(false).then(loadCloudFriends);
  }
  if (changed) rerenderIf(['more', 'me', 'rank', '']);
  authGate();
}

let SESS_MANUAL_OUT = false, SESS_NET_FAIL = false;
// 🔒 „Nie wylogowuj mnie”: domyślnie włączone. Wyłączone = po zamknięciu aplikacji / przeglądarki trzeba zalogować się znowu.
function stayInCheck() {
  try {
    if (localStorage.getItem('stayIn') === '0' && !sessionStorage.getItem('sessAlive'))
      Object.keys(localStorage).filter(k => k === 'sbSessBak' || /^sb-.*-auth-token$/.test(k)).forEach(k => localStorage.removeItem(k));
    sessionStorage.setItem('sessAlive', '1');
  } catch { /* */ }
}
const stayInSave = () => { try { localStorage.setItem('stayIn', document.getElementById('acc-stay')?.checked === false ? '0' : '1'); sessionStorage.setItem('sessAlive', '1'); } catch { /* */ } };
const sessSave = ss => { try { if (ss?.refresh_token) localStorage.setItem('sbSessBak', JSON.stringify({ access_token: ss.access_token, refresh_token: ss.refresh_token })); } catch { /* */ } };
async function sessRestore() {
  let b = null; try { b = JSON.parse(localStorage.getItem('sbSessBak') || 'null'); } catch { /* */ }
  if (!b?.refresh_token || !SB) return null;
  try { const { data, error } = await SB.auth.setSession(b); if (error) throw error; SESS_NET_FAIL = false; return data.session; }
  catch (e) { if (/fetch|network|load failed|timeout/i.test(e.message || '')) SESS_NET_FAIL = true; else { try { localStorage.removeItem('sbSessBak'); } catch { /* */ } } return null; }
}
// ---------- synchronizacja na koncie
async function cloudSync(manual) {
  if (!cloudOn() || cloudBusy) return;
  cloudBusy = true; if (manual) toast('Synchronizuję z kontem…', 15000);
  try {
    const uid = SB_USER.id;
    let r = await SB.from('user_data').select('data').eq('user_id', uid).maybeSingle();
    if (r.error) throw r.error;
    if (r.data?.data) mergeState(r.data.data);
    // obrazy: pobierz brakujące, wyślij nowe
    const used = referencedImages();
    r = await SB.from('user_images').select('id').eq('user_id', uid); if (r.error) throw r.error;
    const remote = new Set((r.data || []).map(x => x.id));
    const need = [...used].filter(id => !IMG[id] && remote.has(id));
    for (let i = 0; i < need.length; i += 8) {
      const g = await SB.from('user_images').select('id,data').eq('user_id', uid).in('id', need.slice(i, i + 8)); if (g.error) throw g.error;
      for (const row of g.data || []) { if (!okId(row.id) || !okImgData(row.data)) continue; IMG[row.id] = row.data; await DB.set('img:' + row.id, row.data); }
    }
    // 🖼️ obrazki z udostępnionych talii: brakujące z cudzych talii z shared_images, własne udostępniane – tam wysyłamy
    if (typeof imgFetchShared === 'function') { try { await imgFetchShared([...used].filter(id => !IMG[id] && !remote.has(id))); await imgPublish(sharedImgIds()); } catch (e) { console.warn(e); } }
    const up = [...used].filter(id => IMG[id] && !remote.has(id));
    for (let i = 0; i < up.length; i += 4) {
      const u = await SB.from('user_images').upsert(up.slice(i, i + 4).map(id => ({ user_id: uid, id, data: IMG[id] }))); if (u.error) throw u.error;
    }
    if (!S.profile.avatarImg && !S.profile.imgMod) {   // starsza kopia bez zdjęcia – bierzemy je z profilu na koncie, zamiast nadpisać pustym
      const pr = await SB.from('profiles').select('avatar,avatar_img').eq('id', uid).maybeSingle();
      const img = safeImg(pr.data?.avatar_img);
      if (img) { S.profile.avatarImg = img; if (pr.data.avatar) S.profile.avatar = String(pr.data.avatar).slice(0, 16); S.profile.imgMod = 1; }
    }
    r = await SB.from('user_data').upsert({ user_id: uid, data: exportData(), updated_at: new Date().toISOString() }).select('data').maybeSingle(); if (r.error) throw r.error;
    // 🔁 serwer może wyciąć wpisy (limit dzienny, kary, blokada) – bierzemy jego wersję portfela i przedmiotów, żeby każde urządzenie miało to samo saldo
    if (r.data?.data) econReconcile(r.data.data);
    await publishCloudProfile();
    S.settings.lastSync = Date.now(); await DB.set('state', S); updateBadge();
    if (manual) toast('Zsynchronizowano z kontem ✓');
    rerenderIf(['', 'more', 'me', 'deck', 'rank', 'topics', 'palaces']);
  } catch (e) { console.error(e); if (manual) toast('Błąd synchronizacji: ' + (e.message || e), 5000); }
  finally { cloudBusy = false; }
}
async function publishCloudProfile() {
  if (!cloudOn()) return;
  const uid = SB_USER.id;
  // nigdy nie pokazujemy maila innym; zdjęcie awatara idzie tylko w kolumnie avatar_img (nie dublujemy go w stats)
  const { avatarImg, ...stats } = myProfile();
  const r = await SB.from('profiles').upsert({ id: uid, nick: (S.profile.nick || '').slice(0, 24) || 'Gracz', avatar: String(S.profile.avatar || '🦊').slice(0, 16),
    avatar_img: safeImg(avatarImg), stats, updated_at: new Date().toISOString() });
  if (r.error) throw r.error;
  const p = await SB.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (!p.error) SB_PROFILE = p.data;
}
// istniejąca synchronizacja (GitHub) zostaje dla osób bez konta; po zalogowaniu działa konto
const clSyncGist0 = syncNow;
syncNow = manual => cloudOn() ? cloudSync(manual) : clSyncGist0(manual);
const clSchedGist0 = scheduleSync;
scheduleSync = () => {
  if (!cloudOn()) return clSchedGist0();
  clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudSync(false), 12000);
};
document.addEventListener('visibilitychange', () => {
  if (!cloudOn()) return;
  if (document.visibilityState === 'hidden') { clearTimeout(cloudTimer); cloudSync(false); }
  else if (Date.now() - (S.settings.lastSync || 0) > 3 * MIN) cloudSync(false).then(loadCloudFriends);
});

// ---------- znajomi i ranking z bazy
async function loadCloudFriends() {
  if (!cloudOn()) return;
  // obustronnie: ci, których dodałem, i ci, którzy dodali mnie
  const me = SB_USER.id;
  const f = await SB.from('friends').select('user_id,friend_id').or(`user_id.eq.${me},friend_id.eq.${me}`);
  if (f.error) return console.warn(f.error);
  const ids = [...new Set((f.data || []).map(x => x.user_id === me ? x.friend_id : x.user_id))].filter(id => id !== me);
  if (!ids.length) { CLOUD_FRIENDS = []; return rerenderIf(['rank', '']); }
  const p = await SB.from('profiles').select('*').in('id', ids);
  if (!p.error) CLOUD_FRIENDS = p.data || [];
  const rows = rankRows().sort((x, y) => y.today - x.today);
  if (rows.length > 1 && rows[0].me && rows[0].today > 0 && !S.stats.rankFirst) { S.stats.rankFirst = 1; save(); }
  rerenderIf(['rank', '']);
}
const clRankRows0 = rankRows;
rankRows = function () { return cloudOn() ? rowsFromProfiles(CLOUD_FRIENDS) : clRankRows0(); };
// 🌍 ranking wszystkich: aktywni w ostatnich 14 dniach (bez osób, które się ukryły)
let RANK_SCOPE = 'friends', GLOBAL_PROFILES = [], globalLoaded = 0, globalBusy = false;
const GLOBAL_TOP = 100;
async function loadGlobalRank() {
  if (!cloudOn() || globalBusy) return; globalBusy = true;
  try {
    const since = new Date(Date.now() - 14 * DAY).toISOString();
    const p = await SB.from('profiles').select('id,code,nick,avatar,avatar_img,stats,updated_at').gte('updated_at', since).order('updated_at', { ascending: false }).limit(500);
    if (p.error) return console.warn(p.error);
    GLOBAL_PROFILES = (p.data || []).filter(x => x.id !== SB_USER.id && x.stats?.showGlobal === 1);
    globalLoaded = Date.now(); rerenderIf(['rank']);
  } finally { globalBusy = false; }
}
const globalRows = () => rowsFromProfiles(GLOBAL_PROFILES);
function rowsFromProfiles(list) {
  // podstawiamy profile z bazy pod istniejące wyliczanie rankingu
  const keepF = S.friends, keepD = FRIEND_DATA;
  S.friends = list.map(p => ({ id: 'sb:' + p.id, code: 'sb:' + p.id, name: p.nick }));
  FRIEND_DATA = Object.fromEntries(list.map(p => ['sb:' + p.id, { ...(p.stats || {}), app: 'fiszki-profil', nick: p.nick || 'Gracz', avatar: p.avatar, avatarImg: p.avatar_img, updated: Date.parse(p.updated_at) }]));
  try { return clRankRows0(); } finally { S.friends = keepF; FRIEND_DATA = keepD; }
};
// 🔒 nowa baza: profil po kodzie i dodanie znajomego tylko przez funkcje (kod = zaproszenie); stara baza: bezpośrednio
async function findProfileByCode(code) {
  const r = SB.rpc ? await SB.rpc('find_profile', { p_code: code }) : { error: { message: 'no rpc' } };
  if (!r.error) return (Array.isArray(r.data) ? r.data[0] : r.data) || null;
  const p = await SB.from('profiles').select('id,nick,avatar').eq('code', code).maybeSingle();
  return p.error ? null : p.data;
}
async function addFriendByCode(code, id) {
  const r = SB.rpc ? await SB.rpc('add_friend', { p_code: code }) : { error: { message: 'no rpc function' } };
  if (!r.error || !/function|schema cache|does not exist|404/i.test(r.error.message || '')) return r;
  return SB.from('friends').insert({ user_id: SB_USER.id, friend_id: id });
}
async function cloudAddFriend(code) {
  code = String(code || '').trim().toUpperCase().replace(/^.*FRIEND\//, '');
  if (!code) return toast('Wpisz kod znajomego');
  if (code === SB_PROFILE?.code) return toast('To Twój własny kod 🙂');
  const p = await findProfileByCode(code);
  if (!p) return toast('Nie znaleziono gracza o tym kodzie', 3500);
  if (CLOUD_FRIENDS.some(f => f.id === p.id)) return toast('Ten znajomy już jest w rankingu');
  if (!confirm(`Dodać ${p.avatar || ''} ${p.nick || 'gracza'} do rankingu?`)) return;
  const r = await addFriendByCode(code, p.id);
  if (r.error) return toast(/rate limit/.test(r.error.message) ? 'Za dużo zaproszeń naraz – spróbuj za godzinę' : 'Błąd: ' + r.error.message, 4000);
  S.stats.friendsAdded = (S.stats.friendsAdded || 0) + 1; save();
  toast(`Dodano ${p.nick || "znajomego"} ✓`); await loadCloudFriends(); go('#/rank');
}

const clRankRoute0 = ROUTES.rank;
ROUTES.rank = (...a) => cloudOn() ? cloudRankRoute() : clRankRoute0(...a);
let cloudRankLoaded = 0;
function cloudRankRoute() {
  if (Date.now() - cloudRankLoaded > 60e3) { cloudRankLoaded = Date.now(); publishCloudProfile().then(loadCloudFriends).catch(() => {}); }
  const tabs = [['today', 'Dziś'], ['week', 'Tydzień'], ['time', '⏱ Czas'], ['streak', 'Seria'], ['xp', 'Poziom'], ['elo', 'Elo'], ['wboss', '🏆 Boss']];
  const key = r => RANK_TAB === 'wboss' ? r.wboss || 0 : RANK_TAB === 'xp' ? r.xp : RANK_TAB === 'elo' ? (r.elo || 1000) : RANK_TAB === 'time' ? r.weekMin || 0 : r[RANK_TAB];
  const val = r => RANK_TAB === 'wboss' ? `🏆 ${(r.wboss || 0).toLocaleString('pl')} <small>obrażeń</small>` : RANK_TAB === 'time' ? `⏱ ${fmtDur((r.weekMin || 0) * MIN)} <small>w tym tyg.</small>` : RANK_TAB === 'today' ? `${r.today} <small>powt.</small>` : RANK_TAB === 'week' ? `${r.week} <small>powt.</small>` : RANK_TAB === 'streak' ? `🔥 ${r.streak}`
    : RANK_TAB === 'elo' ? eloHTML(r.elo || 1000) : `⭐ ${r.level} <small>${r.xp} XP</small>`;
  const all = RANK_SCOPE === 'all' && !!S.settings.rankAll;   // 🌍 ranking wszystkich – domyślnie ukryty, włączasz w Ustawieniach
  if (all && Date.now() - globalLoaded > 60e3) loadGlobalRank();
  const sorted = (all ? globalRows() : rankRows()).sort((a, b) => key(b) - key(a) || (b.me ? 1 : 0) - (a.me ? 1 : 0));
  const myPos = sorted.findIndex(r => r.me);
  // ranking wszystkich: top 100 + Twoje miejsce, jeśli jesteś niżej
  const rows = all ? sorted.slice(0, GLOBAL_TOP).concat(myPos >= GLOBAL_TOP ? [sorted[myPos]] : []) : sorted;
  const posOf = r => sorted.indexOf(r), maxToday = Math.max(1, ...rows.map(r => r.today));
  const fids = new Set(CLOUD_FRIENDS.map(f => 'sb:' + f.id)), codeOf = id => GLOBAL_PROFILES.find(p => 'sb:' + p.id === id)?.code;
  const code = SB_PROFILE?.code;
  onMount(mountRank);
  return { tab: 'home', html: `
  <div class="row nowrap"><button class="iconbtn" data-go="#/">‹</button><h1 class="grow">Ranking</h1><button class="iconbtn" data-act="cloud-rank-refresh">🔄</button></div>
  ${S.settings.rankAll ? `<div class="seg rank-scope" style="display:flex"><button class="grow ${all ? '' : 'on'}" data-act="rank-scope" data-k="friends">👥 Znajomi</button><button class="grow ${all ? 'on' : ''}" data-act="rank-scope" data-k="all">🌍 Wszyscy</button></div>` : ''}
  <div class="seg rank-tabs">${tabs.map(([k, l]) => `<button class="${RANK_TAB === k ? 'on' : ''}" data-act="rank-tab" data-k="${k}">${l}</button>`).join('')}</div>
  ${all ? `<p class="small muted center" style="margin:6px 0">${globalLoaded ? `Wszyscy aktywni w ostatnich 14 dniach · ${sorted.length} os. · Twoje miejsce: <b>#${myPos + 1}</b>` : 'Wczytywanie rankingu…'}${S.settings.showGlobal ? '' : ' · 🙈 inni Cię tu nie widzą'}</p>` : ''}
  <div class="card">${(PL_ROWS = rows, '')}${rows.map((r, i) => { const pos = posOf(r); return `${all && i === GLOBAL_TOP ? '<div class="rank-gap">⋯</div>' : ''}<div class="rankrow${r.me ? ' me' : ''}" data-act="pl-view" data-i="${i}" role="button">
      <span class="medal">${['🥇', '🥈', '🥉'][pos] || pos + 1 + '.'}</span><span class="av">${avatarHTML(r, 34)}</span>
      <div class="grow"><div class="row nowrap"><b class="grow nickrow"><span class="nm">${typeof nickHTML === 'function' ? nickHTML(r.nick, r.cos, false) : esc(r.nick)}</span>${r.me ? '<span>(Ty)</span>' : ''}${typeof showcaseHTML === 'function' ? `<span>${showcaseHTML(r.showcase)}</span>` : ''}</b><span>${val(r)}</span></div>
        ${RANK_TAB === 'today' ? progress(r.today / maxToday, true) : ''}
        <div class="small muted">${typeof cosTitleHTML === 'function' ? cosTitleHTML(sCos(r.cos)).replace('class="ttl', 'class="ttl ttl-l') : ''}poziom ${r.level} · 🔥 ${r.streak}${r.me ? ` · ${r.total} powtórek łącznie` : r.updated ? ` · aktywność ${ago(r.updated)}` : ''}</div></div>
      ${r.me ? '' : all ? (fids.has(r.id) ? '<span class="small muted" title="Znajomy">👥</span>' : codeOf(r.id) ? `<button class="ghost sm" data-act="rank-add" data-code="${esc(codeOf(r.id))}" title="Dodaj do znajomych">➕</button>` : '')
        : `<button class="ghost sm" data-act="cloud-friend-del" data-id="${String(r.id).replace('sb:', '')}">✕</button>`}</div>`; }).join('')}
    ${all ? (globalLoaded && sorted.length < 2 ? '<p class="muted small center">Na razie nikogo więcej tu nie ma – zaproś znajomych! 🌍</p>' : '') : CLOUD_FRIENDS.length ? '' : '<p class="muted small center">Dodaj znajomych kodem, żeby się porównywać 💪</p>'}</div>
  ${all ? `<div class="card"><label class="row nowrap small" style="gap:10px"><input type="checkbox" data-act="rank-hide" ${S.settings.showGlobal ? 'checked' : ''}><span class="grow"><b>🌍 Pokazuj mnie w rankingu wszystkich</b><br><span class="muted">Domyślnie wyłączone. Po włączeniu Twój nick, awatar i statystyki zobaczą wszyscy zalogowani. Znajomi widzą Cię zawsze.</span></span></label></div>` : ''}
  <div class="card"><h3 style="margin-top:0">Znajomi</h3>
    <p class="small">Twój kod: <b class="code-sm">${code || '…'}</b></p>
    <button class="primary block" data-act="cloud-invite" ${code ? '' : 'disabled'}>📤 Zaproś znajomego</button>
    <div class="spacer"></div>
    <div class="row nowrap"><input id="friend-code" class="grow" placeholder="Kod znajomego (8 znaków)" maxlength="40" autocapitalize="characters" style="text-transform:uppercase"><button data-act="cloud-friend-add">Dodaj</button></div>
    <p class="small muted">Ranking pokazuje tylko nick i liczby (powtórki, serię, poziom, Elo) – fiszki zostają prywatne.</p></div>` };
}
Object.assign(ACTIONS, {
  'rank-scope': el => { RANK_SCOPE = el.dataset.k; render(); },
  'rank-add': el => cloudAddFriend(el.dataset.code),
  'rank-hide': el => { S.settings.showGlobal = el.checked; delete S.settings.hideGlobal; save(); publishCloudProfile().catch(() => {}); toast(el.checked ? '🌍 Jesteś widoczny w rankingu wszystkich' : '🙈 Nie widać Cię już w rankingu wszystkich'); render(); },
});
const clFriendRoute0 = ROUTES.friend;
ROUTES.friend = (parts, q) => {
  if (cloudOn() && /^[0-9A-Za-z]{8}$/.test(parts[1] || '')) { setTimeout(() => cloudAddFriend(parts[1]), 50); return cloudRankRoute(); }
  return clFriendRoute0(parts, q);
};

// ---------- kanał Realtime do bitew (używany przez battle.js, gdy Supabase jest podłączone)
function sbChannel(topic, recv) {
  const ch = SB.channel('fb-' + topic, { config: { broadcast: { self: false } } });
  let ready = false; const queue = [];
  ch.on('broadcast', { event: 'm' }, msg => recv(msg.payload));
  ch.subscribe(status => {
    if (status === 'SUBSCRIBED') { ready = true; queue.splice(0).forEach(p => ch.send({ type: 'broadcast', event: 'm', payload: p })); }
  });
  return {
    send: m => { const p = { ...m, from: MY_ID }; ready ? ch.send({ type: 'broadcast', event: 'm', payload: p }) : queue.push(p); },
    close: () => { try { SB.removeChannel(ch); } catch { /* */ } },
  };
}

// ---------- karta konta w zakładce „Więcej”
// nick z pola formularza → profil (zwraca, czy jakiś nick jest ustawiony)
function takeNick() {
  const v = ($('#acc-nick')?.value || '').trim().slice(0, 24);
  if (v && v !== S.profile.nick) { S.profile.nick = v; S.profile.mod = Date.now(); save(); }
  return !!S.profile.nick;
}
// ekran konta: rejestracja domyślnie (nowa osoba), logowanie gdy na tym urządzeniu ktoś już się logował
let AUTH_MODE = '';
const authMode = () => { if (AUTH_MODE) return AUTH_MODE; try { return localStorage.getItem('hadAcc') ? 'login' : 'reg'; } catch { return 'reg'; } };
function accountCardHTML() {
  if (!SB) return `<div class="card row nowrap"><span style="font-size:30px">☁️</span><div class="grow"><b>Konto w chmurze</b>
      <div class="small muted">${SB_CFG === null ? 'Jeszcze nie podłączone – host musi dodać Supabase (instrukcja).' : 'Łączę…'}</div></div>
      <button class="sm" data-go="#/cloud-help">Instrukcja</button></div>`;
  if (!SB_USER) {
    const reg = authMode() === 'reg';
    return `<div class="card auth-card"><h2 style="margin-top:0">${reg ? 'Załóż konto' : 'Zaloguj się'}</h2>
      ${reg ? `<input id="acc-nick" placeholder="Nick (widzą go znajomi)" maxlength="24" value="${esc(S.profile.nick || '')}"><div class="spacer"></div>` : ''}
      <input id="acc-email" type="email" placeholder="E-mail" autocomplete="email" autocapitalize="off">
      <div class="spacer"></div>
      <input id="acc-pass" type="password" placeholder="${reg ? 'Hasło (min. 10 znaków, litery i cyfry)' : 'Hasło'}" autocomplete="${reg ? 'new-password' : 'current-password'}">
      <div class="spacer"></div>
      <label class="check small stay-in"><input type="checkbox" id="acc-stay" ${(() => { try { return localStorage.getItem('stayIn') === '0' ? '' : 'checked'; } catch { return 'checked'; } })()}> <span>Nie wylogowuj mnie</span></label>
      <button class="primary block" data-act="${reg ? 'acc-signup' : 'acc-login'}" style="min-height:50px">${reg ? 'Załóż konto' : 'Zaloguj się'}</button>
      <p class="center small" style="margin:12px 0 4px">${reg ? 'Masz już konto?' : 'Nie masz konta?'} <button class="ghost sm" data-act="acc-mode">${reg ? 'Zaloguj się' : 'Zarejestruj się'}</button></p>
      <button class="ghost sm" data-act="cloud-check">🩺 Sprawdź połączenie z bazą</button>${cloudCheckHTML()}</div>`;
  }
  return `<div class="card"><h2 style="margin-top:0">☁️ Konto</h2>
    <label class="small muted">Twój nick – tak widzą Cię znajomi w rankingu i bitwach</label>
    <div class="row nowrap"><input id="acc-nick" class="grow" maxlength="24" placeholder="Wpisz nick" value="${esc(S.profile.nick || '')}"><button class="${S.profile.nick ? '' : 'primary pulse'}" data-act="acc-nick">Zapisz</button></div>
    <div class="spacer"></div>
    <div class="kv"><span>Zalogowano jako</span><b class="nm">${esc(SB_USER.email || '')}</b></div>
    <div class="kv"><span>Ostatnia synchronizacja</span><b>${ago(S.settings.lastSync)}</b></div>
    ${SB_PROFILE?.code ? `<div class="kv"><span>Kod znajomego</span><b>${SB_PROFILE.code}</b></div>` : ''}
    <div class="spacer"></div>
    <button class="primary block" data-act="sync">🔄 Synchronizuj teraz</button>
    <div class="row" style="margin-top:8px"><button class="grow" data-go="#/rank">👥 Ranking znajomych</button><button class="ghost" data-act="acc-logout">Wyloguj</button></div>
    <button class="ghost sm" data-act="cloud-check">🩺 Sprawdź połączenie z bazą</button>${cloudCheckHTML()}</div>`;
}

ROUTES['cloud-help'] = () => {
  onMount(async () => { const t = $('#sql-box'); if (t && !t.value) t.value = await fetch('supabase.sql', { cache: 'no-store' }).then(r => r.text()).catch(() => 'Nie udało się wczytać supabase.sql'); });
  return { tab: 'more', html: `<div class="row nowrap"><button class="iconbtn" data-go="#/more">‹</button><h1 class="grow">☁️ Podłączenie Supabase</h1></div>
  <div class="card small"><ol class="steps">
    <li>Wejdź na <a href="https://supabase.com/dashboard" target="_blank" rel="noopener">supabase.com</a> i załóż konto (najprościej „Continue with GitHub”).</li>
    <li>Kliknij <b>New project</b>: nazwa np. <i>fiszki</i>, wymyśl hasło do bazy (zapisz je), region <b>Central EU (Frankfurt)</b> → <b>Create</b>. Poczekaj ok. 2 minuty.</li>
    <li>Po lewej otwórz <b>SQL Editor</b> → <b>New query</b>, wklej cały skrypt poniżej i kliknij <b>Run</b>. Ma się pojawić „Success”.</li>
    <li>Po lewej <b>Authentication → Sign In / Providers → Email</b>: zostaw włączone razem z <b>Confirm email</b> (potwierdzenie e-maila chroni przed fałszywymi kontami). W <b>Authentication → Policies / Passwords</b> ustaw minimalną długość hasła na <b>10</b> i włącz <b>Leaked password protection</b>, jeśli jest dostępne.</li>
    <li><b>Project Settings → API</b> (lub <b>API Keys</b>): skopiuj <b>Project URL</b> oraz klucz <b>anon / publishable</b>. <u>Nie</u> kopiuj klucza <i>service_role / secret</i>.</li>
    <li>W tej aplikacji: <b>Więcej → 🔑 Panel hosta → Supabase</b>: wklej URL i klucz → <b>Zapisz dla wszystkich</b>. Po 1–2 minutach każdy użytkownik zobaczy logowanie w <b>Więcej → Konto</b>.</li>
    <li>Ty i kolega: <b>Więcej → Konto → Załóż konto</b>. Potem w <b>Rankingu</b> wymieńcie się kodami znajomego.</li></ol></div>
  <div class="card"><div class="row nowrap"><h3 class="grow" style="margin:0">Skrypt SQL</h3><button class="sm primary" data-act="copy-sql">📋 Kopiuj</button></div>
    <textarea id="sql-box" rows="10" readonly style="font-family:ui-monospace,monospace;font-size:12px;margin-top:8px"></textarea></div>` };
};

// Diagnostyka: czy baza odpowiada, czy są tabele ze skryptu SQL i jak ustawione jest logowanie
let CLOUD_CHECK = null;
const cloudCheckHTML = () => CLOUD_CHECK ? `<div class="checklist">${CLOUD_CHECK.map(x => `<div class="${x.ok ? 'c-rev' : 'c-lrn'}">${x.ok ? '✓' : '✗'} ${esc(x.text)}</div>`).join('')}</div>` : '';
async function cloudCheck() {
  const res = []; const step = (ok, text) => { res.push({ ok, text }); CLOUD_CHECK = [...res]; render(); };
  CLOUD_CHECK = []; render();
  if (!SB) return step(false, 'Brak konfiguracji – host musi zapisać adres i klucz Supabase w Panelu hosta.');
  try {
    const r = await fetch(SB_CFG.url + '/auth/v1/settings', { headers: { apikey: SB_CFG.key } });
    if (!r.ok) return step(false, `Serwer Supabase odpowiada błędem ${r.status} – sprawdź adres i klucz (czy projekt nie jest wstrzymany).`);
    const st = await r.json();
    step(true, `Połączono z ${SB_CFG.url.replace('https://', '')}`);
    step(st.external?.email !== false, st.external?.email === false ? 'Logowanie e-mailem jest wyłączone – włącz Authentication → Providers → Email.' : 'Logowanie e-mailem włączone');
    step(true, st.mailer_autoconfirm ? 'Potwierdzanie e-maila wyłączone – konto działa od razu' : 'Po rejestracji trzeba kliknąć link w mailu (Confirm email włączone)');
  } catch (e) { return step(false, 'Brak połączenia z Supabase: ' + e.message); }
  for (const t of ['profiles', 'user_data', 'user_images', 'friends']) {
    const { error } = await SB.from(t).select('*', { count: 'exact', head: true });
    step(!error, error ? `Brak tabeli „${t}” (${error.message}) – uruchom skrypt SQL w SQL Editor.` : `Tabela „${t}” jest`);
  }
}

Object.assign(ACTIONS, {
  'cloud-check': () => cloudCheck(),
  'acc-skip': () => { try { sessionStorage.setItem('authSkip', '1'); } catch { /* */ } AUTH_SKIP_MEM = true; authGate(); render(); },
  'acc-mode': () => { AUTH_MODE = authMode() === 'reg' ? 'login' : 'reg'; const g = document.getElementById('auth-gate'); if (g) { g.remove(); authGate(); } else render(); },
  'acc-login': async () => {
    takeNick();
    const email = $('#acc-email').value.trim(), password = $('#acc-pass').value;
    if (!email || !password) return toast('Wpisz e-mail i hasło');
    const { error } = await SB.auth.signInWithPassword({ email, password });
    if (error) return toast(authErr(error.message), 5000);
    try { localStorage.setItem('hadAcc', '1'); } catch { /* */ } stayInSave();
    toast('Zalogowano ✓ Synchronizuję fiszki…');
  },
  'acc-nick': async () => {
    if (!takeNick()) return toast('Wpisz nick');
    try { await publishCloudProfile(); toast(`Nick zapisany: ${S.profile.nick} ✓`); } catch (e) { toast('Błąd: ' + (e.message || e), 4000); }
    render();
  },
  'acc-signup': async () => {
    const email = $('#acc-email').value.trim(), password = $('#acc-pass').value;
    if (!takeNick()) return toast('Wpisz nick – zobaczą go znajomi');
    if (!/^\S+@\S+\.\S+$/.test(email)) return toast('Wpisz poprawny e-mail');
    if (password.length < 6) return toast('Hasło musi mieć min. 6 znaków');
    const pend = typeof pendGet === 'function' ? pendGet() : null, pd = pend && (pend.t || pend.f) ? { t: pend.t, f: pend.f, name: pend.name } : null;
    const { data, error } = await SB.auth.signUp({ email, password, options: { emailRedirectTo: APP_URL(), data: pd ? { pending_deck: pd } : {} } });
    if (!error) { try { localStorage.setItem('hadAcc', '1'); } catch { /* */ } stayInSave(); }
    if (error) return toast(authErr(error.message), 5000);
    if (!data.session) { AUTH_SENT = email; authGate(); toast('Konto utworzone ✓ Kliknij link w mailu (sprawdź też spam)', 7000); }
    else toast('Konto utworzone i zalogowano ✓');
  },
  'acc-resend': async () => { if (!AUTH_SENT) return; const { error } = await SB.auth.resend({ type: 'signup', email: AUTH_SENT, options: { emailRedirectTo: APP_URL() } }); toast(error ? authErr(error.message) : '📧 Wysłano ponownie – sprawdź skrzynkę i spam', 5000); },
  'acc-logout': async () => {
    if (!confirm('Wylogować? Fiszki zostaną na tym urządzeniu.')) return;
    await cloudSync(false); SESS_MANUAL_OUT = true; try { localStorage.removeItem('sbSessBak'); } catch { /* */ } await SB.auth.signOut(); SB_USER = null; SB_PROFILE = null; CLOUD_FRIENDS = []; render();
  },
  'cloud-rank-refresh': () => { cloudRankLoaded = 0; toast('Odświeżam…'); render(); },
  'cloud-friend-add': () => cloudAddFriend($('#friend-code').value),
  'cloud-friend-del': async el => {
    const f = CLOUD_FRIENDS.find(x => x.id === el.dataset.id);
    if (!confirm(`Usunąć ${f?.nick || 'znajomego'} z rankingu?`)) return;
    const me = SB_USER.id, id = el.dataset.id;
    await SB.from('friends').delete().or(`and(user_id.eq.${me},friend_id.eq.${id}),and(user_id.eq.${id},friend_id.eq.${me})`);
    CLOUD_FRIENDS = CLOUD_FRIENDS.filter(x => x.id !== el.dataset.id); render();
  },
  'cloud-invite': async () => {
    const url = APP_URL() + '#/friend/' + SB_PROFILE.code, text = `Uczę się w Fiszkach 🧠 Dodaj mnie do rankingu – mój kod: ${SB_PROFILE.code}`;
    if (navigator.share) { try { await navigator.share({ title: 'Fiszki', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Skopiowano zaproszenie'); } catch { prompt('Skopiuj:', url); }
  },
  'copy-sql': async () => { const t = $('#sql-box'); try { await navigator.clipboard.writeText(t.value); toast('Skopiowano skrypt SQL ✓'); } catch { t.select(); document.execCommand('copy'); toast('Skopiowano'); } },
});

// 🚪 konto wymagane od początku: dopóki nie jesteś zalogowany, aplikację zasłania ekran logowania / rejestracji
// (gdy serwer jest niedostępny – np. brak internetu – nie blokujemy, żeby dało się uczyć offline)
let AUTH_SENT = '', AUTH_SKIP_MEM = false;
function authGate() {
  let skip = false; try { skip = sessionStorage.getItem('authSkip') === '1'; } catch { /* */ }
  const need = !!SB && !SB_USER && !SESS_NET_FAIL && !skip && !AUTH_SKIP_MEM, ov = document.getElementById('auth-gate');   // bez internetu (a z zapisaną sesją) nie zasłaniamy aplikacji
  document.body.classList.toggle('auth-locked', need);
  if (!need) { ov?.remove(); return; }
  const pend = typeof pendGet === 'function' ? pendGet() : null;
  const html = `<div class="auth-box"><div class="auth-logo">🧠</div><h1>Fiszki</h1>
    ${pend ? `<div class="card auth-pend"><b>📚 Ktoś udostępnił Ci talię${pend.name ? ` „${esc(pend.name)}”` : ''}${pend.n ? ` (${pend.n} ${plural(pend.n, 'fiszka', 'fiszki', 'fiszek')})` : ''}</b><p class="small" style="margin:6px 0 0">${authMode() === 'reg' ? 'Załóż konto' : 'Zaloguj się'} – talia od razu doda się do Twoich zestawów.</p></div>`
      : `<p class="muted">Załóż konto albo zaloguj się, żeby zacząć. Fiszki, postęp i kryształy będą na każdym Twoim urządzeniu.</p>`}
    ${AUTH_SENT ? `<div class="card auth-sent"><b>📧 Sprawdź skrzynkę</b><p class="small" style="margin:6px 0">Wysłaliśmy link na <b>${esc(AUTH_SENT)}</b>. Kliknij go na tym urządzeniu, a zalogujesz się automatycznie. Nie ma maila? Zajrzyj do spamu.</p><button class="sm" data-act="acc-resend">Wyślij ponownie</button></div>` : ''}
    ${accountCardHTML()}
    ${S.notes.length ? `<button class="block" data-act="acc-skip" style="min-height:50px;margin-top:12px">📚 Ucz się bez logowania (fiszki z tego telefonu)</button>` : ''}</div>`;
  if (ov) { if (!ov.contains(document.activeElement)) ov.innerHTML = html; return; }
  const d = document.createElement('div'); d.id = 'auth-gate'; d.innerHTML = html; document.body.append(d);
}
