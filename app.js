{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('ytr.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ytr.' + k, JSON.stringify(v)); } catch {} }
};

const GOOD = ['More like this', 'Great build-up', 'Love the vocals', 'Nostalgic', 'Good energy'];
const BAD = ['Too slow', 'Too fast', 'Wrong mood', 'Overplayed', 'Vocals grate', 'Too long', 'Too busy'];
const NONE = '';          // "not from one of my playlists"
const POLL_MS = 15000;

let cfg = store.get('cfg', {});
let data = store.get('data', { version: 1, ratings: [], playlists: [] }); // playlists = playlist-level ratings
let lists = store.get('lists', []);     // your YouTube playlists, read live (this is only a cache)
let listsAt = store.get('listsAt', 0);
let ctx = store.get('ctx', NONE);       // playlist you said you are listening to
let recent = [];                        // from ListenBrainz
let cur = null;                         // track being rated
let form = blank();
let dirty = store.get('dirty', false);

function blank() { return { score: 0, fit: null, better: '', reasons: [], note: '' }; }

/* ---------- matching ---------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*(edit|mix|version|remaster).*$/, '')
  .replace(/\b(feat|ft)\.?\s.*$/, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
const artistMatch = (a, b) => { a = norm(a); b = norm(b); return a && b && (a.includes(b) || b.includes(a)); };
function findIn(track) {
  // YouTube gives the video title ("Song" for songs, "Artist - Song (Official Video)" for videos)
  // and the channel ("Artist - Topic"), so match loosely but always check the artist.
  const t = norm(track.title), a = norm(track.artist), hits = [];
  if (!t) return hits;
  for (const p of lists) for (const s of p.tracks) {
    const st = norm(s.title);
    if ((st === t || (' ' + st + ' ').includes(' ' + t + ' ')) && (artistMatch(s.artist, track.artist) || (a && st.includes(a))))
      { hits.push({ list: p.name, id: s.id }); break; }
  }
  return hits;
}
const keyOf = (artist, title, list) => norm(artist) + '|' + norm(title) + '|' + (list || '');

/* ---------- ListenBrainz (free, no key: playing-now and listens are public) ---------- */
const LB = 'https://api.listenbrainz.org/1/user/';
function fromLB(x, now) {
  const m = x.track_metadata || {}, info = m.additional_info || {}, map = m.mbid_mapping || {};
  const rel = map.release_mbid || info.release_mbid;
  return { title: m.track_name || '', artist: m.artist_name || '', album: m.release_name || '',
    img: rel ? 'https://coverartarchive.org/release/' + rel + '/front-250' : '',
    now, at: x.listened_at ? x.listened_at * 1000 : Date.now() };
}
async function poll() {
  if (!cfg.lbUser) return;
  const u = LB + encodeURIComponent(cfg.lbUser);
  try {
    const [pn, ls] = await Promise.all([fetch(u + '/playing-now'), fetch(u + '/listens?count=12')]);
    if (pn.status === 404 || ls.status === 404) throw new Error('no user called ' + cfg.lbUser);
    if (!pn.ok || !ls.ok) throw new Error('error ' + (pn.ok ? ls.status : pn.status));
    const now = ((await pn.json()).payload?.listens || []).map(x => fromLB(x, true));
    const past = ((await ls.json()).payload?.listens || []).map(x => fromLB(x, false));
    // the song playing now is often also the newest listen: show it once
    recent = [...now, ...past.filter(p => !now.some(n => keyOf(n.artist, n.title) === keyOf(p.artist, p.title)))].slice(0, 12);
    const top = recent[0];
    if (!top && !cur) { $('np-state').textContent = 'Connected to ListenBrainz'; $('np-title').textContent = 'No plays yet'; $('np-artist').textContent = 'Play something in YouTube Music'; }
    if (top && (!cur || cur.auto) && (!cur || keyOf(cur.artist, cur.title) !== keyOf(top.artist, top.title))) pick(top, true);
    else if (cur && cur.auto && top) { cur.now = top.now; drawNow(); }
    drawRecent();
  } catch (e) { $('np-state').textContent = 'ListenBrainz: ' + e.message; }
}

/* ---------- rating form ---------- */
function pick(track, auto, keepCtx) {
  cur = { ...track, auto };
  const hits = findIn(track);
  cur.hits = hits;
  if (!keepCtx && hits.length && !hits.some(h => h.list === ctx)) { ctx = hits[0].list; store.set('ctx', ctx); }
  const old = find(keyOf(cur.artist, cur.title, ctx));
  form = old ? { score: old.score, fit: old.fit, better: old.better || '', reasons: [...(old.reasons || [])], note: old.note || '' } : blank();
  drawNow(); drawForm();
}
function find(k) { return data.ratings.find(r => r.key === k); }

function drawNow() {
  if (!cur) return;
  $('np-state').textContent = cur.now ? 'Playing now' : 'Played ' + ago(cur.at);
  $('np-title').textContent = cur.title;
  $('np-artist').textContent = cur.artist;
  $('np-art').style.backgroundImage = cur.img ? `url("${cur.img.replace(/"/g, '')}")` : '';
  const id = (cur.hits || []).find(h => h.list === ctx)?.id || cur.hits?.[0]?.id;
  const a = $('np-link'); a.hidden = false;
  a.href = id ? 'https://music.youtube.com/watch?v=' + encodeURIComponent(id)
    : 'https://music.youtube.com/search?q=' + encodeURIComponent(cur.artist + ' ' + cur.title);
}

function drawForm() {
  const names = lists.map(p => p.name);
  const inHits = new Set((cur?.hits || []).map(h => h.list));
  $('ctx').innerHTML = `<option value="">Not one of my playlists</option>` +
    names.map(n => `<option value="${esc(n)}"${n === ctx ? ' selected' : ''}>${inHits.has(n) ? '✓ ' : ''}${esc(n)}</option>`).join('');
  if (!names.includes(ctx)) { ctx = NONE; $('ctx').value = ''; }
  $('ctx-hint').textContent = !cur ? '' : cur.hits?.length
    ? (cur.hits.length > 1 ? 'This song is in ' + cur.hits.length + ' of your playlists (✓).' : 'Found in ' + cur.hits[0].list + '.')
    : lists.length ? 'Not in any of your playlists.' : 'Connect YouTube in Setup to see your playlists.';
  $('better').innerHTML = `<option value="">Not sure</option>` +
    names.filter(n => n !== ctx).map(n => `<option value="${esc(n)}"${n === form.better ? ' selected' : ''}>${esc(n)}</option>`).join('');
  $('fit-wrap').hidden = !ctx;
  for (const b of $('score').children) b.classList.toggle('on', +b.dataset.v <= form.score);
  for (const b of $('fit').children) b.classList.toggle('on', b.dataset.v === form.fit);
  $('better-wrap').hidden = form.fit !== 'wrong';
  const chips = form.score && form.score <= 2 ? BAD : form.score >= 4 ? GOOD : [...GOOD.slice(0, 2), ...BAD.slice(0, 3)];
  const shown = [...new Set([...chips, ...form.reasons])];
  $('reasons').innerHTML = shown.map(c => `<button type="button" class="${form.reasons.includes(c) ? 'on' : ''}">${esc(c)}</button>`).join('');
  $('note').value = form.note;
  $('save').disabled = !cur || !form.score;
  $('save').textContent = cur && find(keyOf(cur.artist, cur.title, ctx)) ? 'Update rating' : 'Save rating';
}

// once you start rating, a new song arriving won't wipe the form (it shows in Recently played)
const hold = () => { if (cur) cur.auto = false; };
$('score').addEventListener('click', e => { const v = +e.target.dataset.v; if (v) { hold(); form.score = v; drawForm(); } });
$('fit').addEventListener('click', e => { const v = e.target.dataset.v; if (v) { hold(); form.fit = form.fit === v ? null : v; drawForm(); } });
$('better').addEventListener('change', e => { form.better = e.target.value; });
$('reasons').addEventListener('click', e => {
  const c = e.target.closest('button')?.textContent; if (!c) return; hold();
  form.reasons = form.reasons.includes(c) ? form.reasons.filter(x => x !== c) : [...form.reasons, c]; drawForm();
});
$('note').addEventListener('input', e => { hold(); form.note = e.target.value; });
$('ctx').addEventListener('change', e => {
  ctx = e.target.value; store.set('ctx', ctx);
  if (cur) { const keep = form.note; pick(cur, cur.auto, true); if (!form.note) form.note = keep; drawForm(); }
});

$('rate').addEventListener('submit', e => {
  e.preventDefault(); if (!cur || !form.score) return;
  const key = keyOf(cur.artist, cur.title, ctx), now = new Date().toISOString(), old = find(key);
  const id = (cur.hits || []).find(h => h.list === ctx)?.id || cur.hits?.[0]?.id || null;
  const rec = {
    key, artist: cur.artist, title: cur.title, album: cur.album || '', videoId: id, playlist: ctx || null,
    score: form.score, fit: ctx ? form.fit : null, better: ctx && form.fit === 'wrong' ? form.better || null : null,
    reasons: form.reasons, note: form.note.trim(), playedAt: new Date(cur.at).toISOString(),
    ratedAt: old?.ratedAt || now, updatedAt: now
  };
  data.ratings = data.ratings.filter(r => r.key !== key); data.ratings.push(rec);
  save(); $('saved').textContent = old ? 'Updated' : 'Saved';
  setTimeout(() => $('saved').textContent = '', 2500);
  cur.auto = true; drawForm(); drawRecent();
});

function drawRecent() {
  $('recent').innerHTML = recent.map((t, i) => {
    const r = data.ratings.filter(x => keyOf(x.artist, x.title) === keyOf(t.artist, t.title)).pop();
    return `<li><button type="button" data-i="${i}"><span><span class="t">${esc(t.title)}</span>
      <span class="a">${esc(t.artist)} · ${t.now ? 'now' : esc(ago(t.at))}</span></span>
      ${r ? `<span class="badge s${r.score}">${r.score}</span>` : ''}</button></li>`;
  }).join('') || '<li class="hint">Nothing from ListenBrainz yet.</li>';
}
$('recent').addEventListener('click', e => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  pick(recent[+b.dataset.i], false); scrollTo({ top: 0, behavior: 'smooth' });
});

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
}

/* ---------- ratings log ---------- */
function drawLog() {
  const f = $('log-filter'), sel = f.value;
  const used = [...new Set(data.ratings.map(r => r.playlist || ''))];
  f.innerHTML = `<option value="*">All ratings (${data.ratings.length})</option>` +
    used.map(n => `<option value="${esc(n)}"${n === sel ? ' selected' : ''}>${esc(n || 'Not a playlist')}</option>`).join('');
  if (sel && [...f.options].some(o => o.value === sel)) f.value = sel;
  const rows = data.ratings.filter(r => f.value === '*' || (r.playlist || '') === f.value)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  $('log').innerHTML = rows.map(r => `<li><span class="badge s${r.score}">${r.score}</span>
    <span><b>${esc(r.title)}</b> · ${esc(r.artist)}<br><span class="meta">${esc(r.playlist || 'Not a playlist')}${
      r.fit === 'fits' ? ' · fits' : r.fit === 'wrong' ? ' · wrong mix' + (r.better ? ' → ' + esc(r.better) : '') : ''}${
      r.reasons?.length ? ' · ' + esc(r.reasons.join(', ')) : ''}</span></span>
    ${r.note ? `<span class="note">“${esc(r.note)}”</span>` : ''}
    <button type="button" class="edit" data-k="${esc(r.key)}">Edit</button></li>`).join('')
    || '<li class="hint">No ratings yet. Rate something from the Now tab.</li>';
}
$('log-filter').addEventListener('change', drawLog);
$('log').addEventListener('click', e => {
  const k = e.target.dataset?.k; if (!k) return;
  const r = find(k); if (!r) return;
  ctx = r.playlist || NONE;
  pick({ title: r.title, artist: r.artist, album: r.album, img: '', now: false, at: Date.parse(r.playedAt) || Date.now() }, false, true);
  show('now'); scrollTo({ top: 0 });
});
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(data, null, 1)); $('copy').textContent = 'Copied'; }
  catch { $('copy').textContent = 'Copy failed'; }
  setTimeout(() => $('copy').textContent = 'Copy all', 2000);
});

/* ---------- playlists view ---------- */
function drawLists() {
  $('lists').innerHTML = lists.map((p, i) => {
    const rs = data.ratings.filter(r => r.playlist === p.name);
    const avg = rs.length ? (rs.reduce((s, r) => s + r.score, 0) / rs.length).toFixed(1) : '–';
    const fits = rs.filter(r => r.fit === 'fits').length, wrong = rs.filter(r => r.fit === 'wrong').length;
    const n = p.tracks.length, pr = data.playlists.find(x => x.playlist === p.name) || {};
    const w = x => (100 * x / n).toFixed(1) + '%';
    return `<li data-i="${i}"><h4>${esc(p.name)}</h4>
      <div class="bars" aria-hidden="true"><span style="width:${w(fits)};background:var(--cool)"></span><span style="width:${w(wrong)};background:var(--ink)"></span><span style="width:${w(rs.length - fits - wrong)};background:var(--hot)"></span></div>
      <span class="hint">${rs.length} of ${n} rated · average ${avg} · ${fits} fit · ${wrong} wrong mix</span>
      <div class="stars" aria-label="Rate the playlist as a whole">${[1, 2, 3, 4, 5].map(v =>
        `<button type="button" data-v="${v}" class="${v <= (pr.score || 0) ? 'on' : ''}" aria-label="Playlist ${v} out of 5">${v}</button>`).join('')}</div>
      <input id="pl-note-${i}" placeholder="Note on the mix as a whole" value="${esc(pr.note || '')}"></li>`;
  }).join('') || '<li class="hint">No playlists yet. Connect YouTube in Setup.</li>';
}
function setList(name, patch) {
  const now = new Date().toISOString();
  const old = data.playlists.find(x => x.playlist === name);
  data.playlists = data.playlists.filter(x => x.playlist !== name);
  data.playlists.push({ playlist: name, score: 0, note: '', ...old, ...patch, updatedAt: now });
  save();
}
$('lists').addEventListener('click', e => {
  const v = +e.target.dataset?.v, li = e.target.closest('li[data-i]'); if (!v || !li) return;
  setList(lists[+li.dataset.i].name, { score: v }); drawLists();
});
$('lists').addEventListener('change', e => {
  const li = e.target.closest('li[data-i]'); if (!li || e.target.tagName !== 'INPUT') return;
  setList(lists[+li.dataset.i].name, { note: e.target.value.trim() });
});

/* ---------- gist sync ---------- */
const GH = 'https://api.github.com/gists';
const gh = (url, opt = {}) => fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + cfg.ghToken, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' } })
  .then(async r => { if (!r.ok) throw new Error('GitHub ' + r.status + (r.status === 401 ? ' (check token)' : '')); return r.json(); });

function merge(a, b, k) { // newest updatedAt wins per key
  const m = new Map();
  for (const r of [...a, ...b]) { const o = m.get(r[k]); if (!o || (r.updatedAt || '') > (o.updatedAt || '')) m.set(r[k], r); }
  return [...m.values()];
}
async function fileText(f) { return f.truncated ? (await fetch(f.raw_url)).text() : f.content; }

async function pull() {
  if (!cfg.ghToken || !cfg.gistId) return;
  const g = await gh(GH + '/' + cfg.gistId);
  const rf = g.files['ratings.json'];
  if (rf) {
    const remote = JSON.parse(await fileText(rf) || '{}');
    data.ratings = merge(remote.ratings || [], data.ratings, 'key');
    data.playlists = merge(remote.playlists || [], data.playlists, 'playlist');
  }
  store.set('data', data);
}
let timer = 0;
function save() { store.set('data', data); dirty = true; store.set('dirty', true); clearTimeout(timer); timer = setTimeout(push, 1500); status(); }
async function push() {
  if (!dirty || !cfg.ghToken || !cfg.gistId) return status();
  try {
    await pull(); // merge in edits from other devices first
    await gh(GH + '/' + cfg.gistId, { method: 'PATCH', body: JSON.stringify({ files: { 'ratings.json': { content: JSON.stringify(data, null, 1) } } }) });
    dirty = false; store.set('dirty', false); status('Saved to gist');
  } catch (e) { status('Not synced yet: ' + e.message); }
}
function status(msg) {
  $('sync').textContent = msg || (!cfg.gistId ? 'Ratings are only on this phone. Connect a gist in Setup.'
    : dirty ? 'Waiting to sync…' : data.ratings.length + ' ratings, synced');
}

/* ---------- YouTube playlists, live ---------- */
const YT = 'https://www.googleapis.com/youtube/v3/';
let ytToken = store.get('ytToken', null); // {t, exp}
const ytOk = () => ytToken && ytToken.exp > Date.now() + 60000;
let tokenClient = null;
function ytConnect() { // must run from a tap: Google shows its sign-in popup
  if (!cfg.gClient) return ytMsg('Add your Google client ID first.');
  if (!window.google?.accounts?.oauth2) return ytMsg('Google sign-in is still loading, try again.');
  if (tokenClient?.cid !== cfg.gClient) tokenClient = null; // client ID changed: start again
  tokenClient ||= Object.assign(google.accounts.oauth2.initTokenClient({
    client_id: cfg.gClient, scope: 'https://www.googleapis.com/auth/youtube.readonly',
    callback: r => {
      if (r.error) return ytMsg('Google: ' + r.error);
      ytToken = { t: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 }; store.set('ytToken', ytToken);
      loadLists(true);
    }
  }), { cid: cfg.gClient });
  tokenClient.requestAccessToken({ prompt: ytToken ? '' : 'consent' });
}
async function yt(path, params) {
  const r = await fetch(YT + path + '?' + new URLSearchParams(params), { headers: { Authorization: 'Bearer ' + ytToken.t } });
  const j = await r.json();
  if (!r.ok) { if (r.status === 401) { ytToken = null; store.set('ytToken', null); } throw new Error(j.error?.message || 'YouTube ' + r.status); }
  return j;
}
async function all(path, params) {
  let out = [], pageToken = '';
  do { const j = await yt(path, { ...params, maxResults: 50, ...(pageToken && { pageToken }) }); out = out.concat(j.items || []); pageToken = j.nextPageToken; } while (pageToken);
  return out;
}
async function loadLists(force) {
  if (!ytOk()) return drawYt();
  if (!force && Date.now() - listsAt < 3600000) return drawYt();
  ytMsg('Reading your playlists…');
  try {
    const pls = await all('playlists', { part: 'snippet', mine: 'true' });
    const next = [];
    for (const p of pls) {
      const items = await all('playlistItems', { part: 'snippet', playlistId: p.id });
      next.push({ name: p.snippet.title, id: p.id, tracks: items.map(i => ({
        id: i.snippet.resourceId?.videoId, title: i.snippet.title,
        artist: (i.snippet.videoOwnerChannelTitle || '').replace(/ - Topic$/, '') })) });
    }
    lists = next.sort((a, b) => a.name.localeCompare(b.name)); listsAt = Date.now();
    store.set('lists', lists); store.set('listsAt', listsAt);
    ytMsg(lists.length + ' playlists, ' + lists.reduce((n, p) => n + p.tracks.length, 0) + ' songs');
    if (cur) pick(cur, cur.auto, true); drawForm(); drawLists();
  } catch (e) { ytMsg(e.message); }
  drawYt();
}
function ytMsg(m) { $('yt-status').textContent = m; }
function drawYt() {
  $('yt-connect').textContent = ytOk() ? 'Refresh playlists' : ytToken ? 'Reconnect YouTube' : 'Connect YouTube';
  $('yt-age').textContent = listsAt ? 'Playlists read ' + ago(listsAt) + (ytOk() ? '' : '. Reconnect to refresh.') : '';
}
$('yt-connect').addEventListener('click', () => { cfg.gClient = $('g-client').value.replace(/\s+/g, ''); store.set('cfg', cfg); ytOk() ? loadLists(true) : ytConnect(); });

/* ---------- setup ---------- */
for (const [id, k] of [['lb-user', 'lbUser'], ['gh-token', 'ghToken'], ['gist-id', 'gistId'], ['g-client', 'gClient']]) $(id).value = cfg[k] || '';
$('setup').addEventListener('submit', async e => {
  e.preventDefault();
  cfg = { gClient: $('g-client').value.trim(), lbUser: $('lb-user').value.trim(), ghToken: $('gh-token').value.trim(), gistId: $('gist-id').value.trim() };
  const out = [];
  try { await poll(); out.push(recent.length ? 'ListenBrainz OK' : 'ListenBrainz: no plays yet'); } catch { out.push('ListenBrainz failed'); }
  if (cfg.ghToken) {
    try {
      if (!cfg.gistId) {
        const g = await gh(GH, { method: 'POST', body: JSON.stringify({ description: 'Track rater: ratings', public: false,
          files: { 'ratings.json': { content: JSON.stringify(data, null, 1) } } }) });
        cfg.gistId = g.id; $('gist-id').value = g.id; out.push('Created private gist');
      }
      await pull(); out.push('Gist OK'); dirty = true; push();
    } catch (err) { out.push(err.message); }
  }
  store.set('cfg', cfg); $('setup-status').textContent = out.join(' · ');
  drawForm(); drawLists(); status();
});

/* ---------- views ---------- */
function show(v) {
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'view-' + v;
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === v);
  if (v === 'log') drawLog(); if (v === 'lists') drawLists();
}
document.querySelector('nav').addEventListener('click', e => { const v = e.target.dataset?.view; if (v) show(v); });

/* ---------- start ---------- */
drawForm(); drawRecent(); status(); drawYt(); loadLists();
if (!cfg.lbUser) show('setup');
pull().then(() => { drawForm(); status(); if (dirty) push(); }).catch(e => status('Not synced: ' + e.message));
poll();
setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); if (dirty) push(); } });
}
