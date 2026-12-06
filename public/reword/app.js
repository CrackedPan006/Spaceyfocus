'use strict';
window.__reword = true;   // lets index.html know this script started
/* Reword — speed-reading trainer, zen typing and a personal vocabulary, all in the browser.
   Everything you add (texts, progress, vocabulary) is stored locally in IndexedDB. */

/* ───────────────────────── basics ───────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const enc = encodeURIComponent;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const PAGE = 250; // tokens rendered at once (keeps huge books fast)

const LANGS = [['en', 'English'], ['sv', 'Svenska'], ['ar', 'العربية'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'],
  ['it', 'Italiano'], ['pt', 'Português'], ['nl', 'Nederlands'], ['ru', 'Русский'], ['fa', 'فارسی'], ['tr', 'Türkçe'],
  ['he', 'עברית'], ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['la', 'Latina'], ['fi', 'Suomi'], ['da', 'Dansk'],
  ['no', 'Norsk'], ['pl', 'Polski'], ['el', 'Ελληνικά']];
const langName = c => (LANGS.find(l => l[0] === c) || [c, c === 'und' ? 'Unknown' : c])[1];

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

const settings = Object.assign(
  { theme: 'light', paperTheme: 'light', paperDarkness: 0, font: 'serif', size: 22, wpm: 300, smart: true, ignoreCase: true, relax: null, typePunct: true, readerMode: 'speed' },
  LS.get('reword.settings', {}));
const saveSettings = () => LS.set('reword.settings', settings);
function applySettings() {
  const r = document.documentElement;
  const paper = settings.theme === 'paper';
  r.dataset.theme = paper ? settings.paperTheme || 'light' : settings.theme;
  if (paper) r.dataset.paper = 'true';
  else delete r.dataset.paper;
  r.dataset.font = settings.font;
  r.style.setProperty('--read-size', settings.size + 'px');
  r.style.setProperty('--paper-darkness', Math.min(40, Math.max(0, Number(settings.paperDarkness) || 0)) / 100);
}

/* ───────────────────────── storage (IndexedDB) ───────────────────────── */
const DB = (() => {
  let opened;
  const open = () => opened || (opened = new Promise((res, rej) => {
    const r = indexedDB.open('reword', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('texts', { keyPath: 'id' });   // metadata + progress
      d.createObjectStore('bodies', { keyPath: 'id' });  // the (large) text itself
      d.createObjectStore('vocab', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  return {
    all: s => run(s, 'readonly', o => o.getAll()),
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    put: (s, v) => run(s, 'readwrite', o => o.put(v)),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    count: s => run(s, 'readonly', o => o.count()),
  };
})();

/** Section → token index lookup (tokens joined back together equal the stored text exactly). */
function tokIndexer(tokens) {
  const ends = new Array(tokens.length); let o = 0;
  tokens.forEach((t, i) => { o += t.t.length + t.after.length; ends[i] = o; });
  return off => {
    let lo = 0, hi = tokens.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m] > off) hi = m; else lo = m + 1; }
    return lo;
  };
}
const KIND_LABEL = { front: 'Front matter', main: 'Main content', back: 'Back matter', other: 'Other' };
const firstMainTok = secs => { const s = secs.find(x => x.kind === 'main'); return s ? s.tok : 0; };

/** Analyse a text WITHOUT touching it, then tidy whitespace section by section (nothing is removed). */
function prepareText(o) {
  const raw = (o.content || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!raw) throw new Error('This text is empty.');
  const lang = !o.lang || o.lang === 'auto' ? detectLang(raw) : o.lang;
  let an;
  try { an = analyzeStructure(raw, { headings: o.headings, outline: o.outline, lang }); }
  catch (e) { console.warn('structure analysis failed', e); an = { sections: [{ id: 's0', title: 'Full text', kind: 'main', level: 1, start: 0 }], startOffset: 0, confidence: 'none', dominant: '' }; }
  if (o.outline) console.info('[Reword] PDF outline', an.dominant === 'outline' ? 'USED' : 'NOT used (fell back to heading detection)', '—', o.outline.length, 'entries');
  let content = '';
  const starts = an.sections.map((s, i) => {
    const a = i === 0 ? 0 : s.start, b = i + 1 < an.sections.length ? an.sections[i + 1].start : raw.length;
    const piece = normalizeText(raw.slice(a, b), o.preserve);
    if (content && piece) content += '\n\n';
    const at = content.length; content += piece;
    return at;
  });
  const tokens = tokenize(content, lang), idx = tokIndexer(tokens);
  if (!tokens.length) throw new Error('This text has no words in it.');
  const sections = an.sections.map((s, i) => ({ id: s.id, title: s.title, kind: s.kind, level: s.level, uncertain: !!s.uncertain, tok: idx(starts[i]) }));
  const si = an.startOffset > 0 ? an.sections.findIndex(s => s.start === an.startOffset) : -1;
  return {
    content,
    meta: {
      id: o.id, title: o.title || 'Untitled', author: o.author || '', lang, kind: o.kind || 'text', source: o.source || '', words: tokens.length,
      sections, struct: { confidence: an.confidence, dominant: an.dominant, startTok: si >= 0 ? sections[si].tok : 0 },
    },
  };
}
async function saveText(prep) {
  const old = await DB.get('texts', prep.meta.id);
  const meta = Object.assign({}, prep.meta, { added: old ? old.added : Date.now(), progress: old ? old.progress : { read: 0, zen: 0 } });
  await DB.put('bodies', { id: meta.id, content: prep.content });
  await DB.put('texts', meta);
  return meta;
}
/** One-step import (books, articles, poems from the Library tabs): analyse, then save with the default start. */
const addText = async o => saveText(prepareText(o));

async function loadText(id) {
  const [meta, body] = await Promise.all([DB.get('texts', id), DB.get('bodies', id)]);
  if (!meta || !body) return null;
  const tokens = tokenize(body.content, meta.lang);
  if (!meta.sections) {                                   // text saved before structure detection existed: analyse once, keep start at 0
    try {
      const an = analyzeStructure(body.content, { lang: meta.lang }), idx = tokIndexer(tokens);
      meta.sections = an.sections.map(s => ({ id: s.id, title: s.title, kind: s.kind, level: s.level, uncertain: !!s.uncertain, tok: idx(s.start) }));
      meta.struct = { confidence: an.confidence, dominant: an.dominant, startTok: 0 };
      DB.put('texts', meta).catch(() => {});
    } catch { meta.sections = []; meta.struct = { confidence: 'none', startTok: 0 }; }
  }
  return { meta, tokens };
}

/* ───────────────────────── network helpers ───────────────────────── */
async function fetchAny(urls, json = false) {
  let last;
  for (const u of urls) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(u, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return json ? await r.json() : await r.text();
    } catch (e) { last = e; } finally { clearTimeout(to); }
  }
  throw last || new Error('Network error');
}
const fetchJSON = u => fetchAny([u], true);
const proxied = u => ['https://corsproxy.io/?url=' + enc(u), 'https://api.allorigins.win/raw?url=' + enc(u)];

/* ───────────────────────── router ───────────────────────── */
const VIEWS = ['library', 'read', 'type', 'vocab'];
const mobileLayout = window.matchMedia('(max-width: 640px)');
let current = null;

function route() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const view = VIEWS.includes(parts[0]) ? parts[0] : 'library';
  if (view === 'type' && mobileLayout.matches) {
    const target = parts.slice(1).join('/');
    location.hash = '#/read' + (target ? '/' + target : '') + (qs ? '?' + qs : '');
    return;
  }
  const params = new URLSearchParams(qs || '');
  if (current === 'read') readerLeave();
  if (current === 'type') zenLeave();
  closePop(); closeParts();
  current = view;
  VIEWS.forEach(v => { $('#view-' + v).hidden = v !== view; });
  $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === view));
  window.scrollTo(0, 0);

  if (view === 'library') renderMine();
  else if (view === 'vocab') renderVocab();
  else {
    const id = parts[1] ? decodeURIComponent(parts[1]) : LS.get('reword.last', null);
    if (!id && seeding) { toast('Finding an article for you…', 6000); seeding.then(route); return; }
    if (!id) { toast('Pick a text in your library first.'); location.hash = '#/library'; return; }
    const at = params.has('at') ? +params.get('at') : null;
    (view === 'read' ? openReader : openZen)(id, at);
  }
}

/* ───────────────────────── shared text-page rendering ───────────────────────── */
function renderPage(box, tokens, p, cur) {
  const a = p * PAGE, b = Math.min(tokens.length, a + PAGE);
  let h = '';
  for (let i = a; i < b; i++) {
    const tk = tokens[i];
    h += `<span class="w${i < cur ? ' done' : i === cur ? ' cur' : ''}" data-i="${i}">${esc(tk.t)}</span>${esc(tk.after)}`;
  }
  box.innerHTML = h;
}
function keepVisible(box, span) {
  if (!span) return;
  const top = span.offsetTop, h = box.clientHeight;
  /* scroll only when the caret approaches the bottom edge, and only by the needed
     amount — a calm, continuous drift instead of a jump at every line end */
  if (top > box.scrollTop + h * 0.8) {
    box.scrollBy({ top: top - (box.scrollTop + h * 0.55), behavior: 'smooth' });
  } else if (top < box.scrollTop + h * 0.1) {
    box.scrollTo({ top: Math.max(0, top - h * 0.25), behavior: 'smooth' });
  }
}
const dirFor = lang => (lang === 'und' ? 'auto' : isRTL(lang) ? 'rtl' : 'ltr');

/** Shared view-model for "a text being worked on" (reader & zen use one each). */
function makeSession(boxSel) {
  return { text: null, tokens: [], idx: 0, page: -1, cur: null, box: () => $(boxSel), saveT: null };
}
function sessionShow(S, i, kind, opts = {}) {
  const n = S.tokens.length;
  i = clamp(i, 0, n);   // n means "finished" (zen only)
  const box = S.box();
  const p = Math.floor(Math.min(i, n - 1) / PAGE);
  const sequential = i === S.idx + 1 && S.cur && p === S.page;
  if (sequential) {
    S.cur.classList.remove('cur'); S.cur.classList.add('done');
    S.cur = box.querySelector(`.w[data-i="${i}"]`);
    if (S.cur) S.cur.classList.add('cur');
  } else {
    renderPage(box, S.tokens, p, i);
    S.page = p;
    S.cur = box.querySelector(`.w[data-i="${i}"]`);
    if (p !== S.pageShown || !opts.noScroll) box.scrollTop = 0;
    S.pageShown = p;
  }
  S.idx = i;
  if (!opts.noScroll) keepVisible(box, S.cur);
  scheduleSave(S, kind);
}
function scheduleSave(S, kind, now = false) {
  clearTimeout(S.saveT);
  const go = () => { if (S.text) { S.text.progress[kind] = S.idx; DB.put('texts', S.text).catch(() => {}); } };
  if (now) go(); else S.saveT = setTimeout(go, 1200);
}

/* ───────────────────────── speed reader ───────────────────────── */
const R = Object.assign(makeSession('#rText'), { playing: false, timer: null, wordAt: 0, ch: 0, len: 1, offs: [0], mode: 'speed', });
let rFullscreen = false;
/* letter-by-letter cursor: one thin bar glides over the current word, spending the word's time (60 / wpm) across its letters */
const rCaret = document.createElement('span');
rCaret.className = 'rcaret';
const graphemeStarts = (() => {
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  return t => { if (seg) return [...seg.segment(t)].map(s => s.index); const o = []; let i = 0; for (const ch of t) { o.push(i); i += ch.length; } return o; };
})();
function rMoveCaret() {
  const box = $('#rText');
  if (current !== 'read' || R.mode === 'read' || !R.cur || !R.cur.firstChild || !R.offs) { rCaret.style.display = 'none'; return; }
  if (rCaret.parentNode !== box) box.append(rCaret);          // the text is re-rendered page by page, which removes the bar
  const tn = R.cur.firstChild, a = Math.min(R.offs[R.ch], tn.length), b = Math.min(R.offs[R.ch + 1] != null ? R.offs[R.ch + 1] : tn.length, tn.length);
  const range = document.createRange();
  range.setStart(tn, a); range.setEnd(tn, Math.max(a, b));
  let r = range.getBoundingClientRect();
  if (!r.width && !r.height) r = R.cur.getBoundingClientRect();
  const bx = box.getBoundingClientRect(), rtl = getComputedStyle(box).direction === 'rtl';
  const s = rCaret.style;
  s.left = ((rtl ? r.right : r.left) - bx.left - box.clientLeft + box.scrollLeft - 1.5) + 'px';
  s.top = (r.top - bx.top - box.clientTop + box.scrollTop + r.height * 0.1) + 'px';
  s.height = (r.height * 0.8) + 'px';
  s.display = 'block';
}
function rSetWord() {
  const tk = R.tokens[R.idx];
  R.offs = tk ? graphemeStarts(tk.t) : [0];
  R.len = Math.max(1, R.offs.length); R.ch = 0;
  rMoveCaret();
}
const rBase = () => 60000 / settings.wpm;
const rTotal = tk => rBase() * (settings.smart ? pauseFactor(tk) : 1);

async function openReader(id, at) {
  rPause(); rvLeave();
  const rsvpModeButton = $('#rRsvpMode');
  rsvpModeButton.disabled = true;
  rsvpModeButton.title = 'Loading text...';
  const t = await loadText(id);
  if (!t) { toast('That text is no longer in your library.'); location.hash = '#/library'; return; }
  LS.set('reword.last', id);
  R.text = t.meta; R.tokens = t.tokens; R.text.opened = Date.now();
  $('#rTitle').textContent = t.meta.title;
  $('#rMeta').textContent = [t.meta.author, langName(t.meta.lang), t.meta.words.toLocaleString() + ' words'].filter(Boolean).join(' · ');
  $('#rSwitch').href = '#/type/' + enc(id);
  const box = $('#rText'); box.dir = dirFor(t.meta.lang); box.lang = t.meta.lang;
  $('#rPos').max = Math.max(0, R.tokens.length - 1);
  $('#rWpm').value = $('#rWpmNum').value = settings.wpm;
  $('#rSmart').checked = settings.smart;
  R.idx = -1; R.cur = null; R.page = -1;
  const start = at != null ? at : Math.min(t.meta.progress.read || (t.meta.struct && t.meta.struct.startTok) || 0, R.tokens.length - 1);
  sessionShow(R, clamp(start, 0, R.tokens.length - 1), 'read');
  rSetWord();
  rInfo(); rPlayLabel();
  R.mode = 'speed';
  $('#rsvpPanel').hidden = true; $('#rText').hidden = false;
  $('#view-read .controls').hidden = false; $('#rModeRead').hidden = false;
  $('#rRsvpMode').textContent = '⚡ RSVP';
  rsvpModeButton.disabled = false;
  rsvpModeButton.title = 'Read the current text one word at a time';
  RSVP.playing = false;
  if (settings.readerMode === 'read') rSetMode('read');   // come back in pure read mode
}
function rInfo() {
  if (!R.text) return;
  const n = R.tokens.length, left = (n - 1 - R.idx) / settings.wpm * 60;
  $('#rPos').value = R.idx; updateSecLabel(R, $('#rSec'));
  $('#rInfo').textContent = R.mode === 'read'
    ? `${(R.idx + 1).toLocaleString()} / ${n.toLocaleString()} · ${Math.round((R.idx + 1) / n * 100)}%`
    : `${(R.idx + 1).toLocaleString()} / ${n.toLocaleString()} · ${Math.round((R.idx + 1) / n * 100)}% · ${fmtTime(left)} left at ${settings.wpm} wpm`;
}
function rShow(i, opts) {
  if (R.mode === 'read') return;                       // pure read: position comes from scrolling, not the cursor
  sessionShow(R, clamp(i, 0, R.tokens.length - 1), 'read', opts); rSetWord(); rInfo();
}

/* ── pure read mode: the whole text as one scrollable page, no buttons, no cursor ──
   A long book (600 000 words) cannot be put into the page at once: one <span> per word means 600 000 elements,
   which freezes a phone for many seconds. So the text is cut into chunks of ~500 words. Every chunk is an empty
   block that already has the height it will have, and only the chunks near the screen are filled with words
   (a few thousand elements at any time, however long the book is). Scrolling, the scrollbar and jumping to a part
   work as if the whole text were there. */
const RV_CHUNK = 500;                     // words per chunk
const RV = { chunks: [], io: null, box: null, width: 0, timer: 0 };
const rvChunkOf = i => {                  // the chunk that contains word i
  const C = RV.chunks; let lo = 0, hi = C.length - 1, r = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (C[m].a <= i) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
};
function rvPlan() {                       // where the chunks start and end (always at a paragraph or line break when possible)
  const T = R.tokens, n = T.length, out = [];
  let a = 0, chars = 0;
  for (let i = 0; i < n; i++) {
    chars += T[i].t.length + T[i].after.length;
    const cnt = i - a + 1;
    if (i === n - 1 || cnt >= RV_CHUNK * 3 || (cnt >= RV_CHUNK && T[i].after.indexOf('\n') !== -1)) {
      out.push({ a, b: i + 1, chars, h: 0, on: false, el: null });
      a = i + 1; chars = 0;
    }
  }
  return out;
}
function rvText(c) {                      // chunk as one string, remembering where each word starts
  const T = R.tokens, at = new Uint32Array(c.b - c.a);
  let s = '';
  for (let i = c.a; i < c.b; i++) { at[i - c.a] = s.length; s += T[i].t + T[i].after; }
  c.at = at;
  return s;
}
function rvWordTop(c, i) {                // vertical position of word i inside the scrolling box (chunk must be filled)
  const box = RV.box, r = document.createRange(), a = c.at[i - c.a];
  r.setStart(c.el.firstChild, a);
  r.setEnd(c.el.firstChild, a + R.tokens[i].t.length);
  return r.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop;
}
function rvTokAt(c, off) {                // which word contains character `off` of the chunk
  let lo = 0, hi = c.at.length - 1, r = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (c.at[m] <= off) { r = m; lo = m + 1; } else hi = m - 1; }
  return c.a + r;
}
function rvFill(k, on) {                  // put the words of chunk k into the page, or take them out again
  const c = RV.chunks[k], box = RV.box;
  if (!c || !box || c.on === on) return;
  const el_ = c.el;
  if (on) {
    const was = el_.offsetHeight;
    el_.style.height = '';
    el_.textContent = rvText(c);
    c.on = true; c.h = el_.offsetHeight;
    if (el_.offsetTop + was <= box.scrollTop) box.scrollTop += c.h - was;   // it changed size above the screen: keep your place
  } else {
    c.h = el_.offsetHeight;
    el_.style.height = c.h + 'px';        // an emptied chunk keeps its height, so nothing moves
    el_.textContent = ''; c.at = null;
    c.on = false;
  }
}
function rvScrollTo(i, frac, smooth) {    // bring word i to `frac` of the way down the page
  const box = RV.box;
  if (!box || !RV.chunks.length) return;
  const k = rvChunkOf(i);
  rvFill(k, true);
  const c = RV.chunks[k];
  const top = Math.max(0, rvWordTop(c, i) - box.clientHeight * frac);
  if (smooth && Math.abs(top - box.scrollTop) < box.clientHeight * 3) box.scrollTo({ top, behavior: 'smooth' });
  else box.scrollTop = top;               // far away: jump (a smooth scroll across a whole book would only waste time)
}
function rvEnter(frac = 0.3) {            // build the page for the current text and show word R.idx
  const box = $('#rText'), n = R.tokens.length;
  rvLeave();
  RV.box = box;
  RV.chunks = rvPlan();
  const frag = document.createDocumentFragment();
  RV.chunks.forEach((c, k) => { const d = document.createElement('div'); d.className = 'rv-chunk'; d.dataset.k = k; c.el = d; frag.append(d); });
  box.innerHTML = ''; box.append(frag);
  R.page = -2; R.cur = null;
  // fill a few chunks around the start to learn how tall text is at this width and font size,
  // then give every other chunk a height of the same proportion
  const k0 = rvChunkOf(clamp(R.idx, 0, n - 1)), ks = [k0 - 1, k0, k0 + 1].filter(k => k >= 0 && k < RV.chunks.length);
  ks.forEach(k => rvFill(k, true));
  let hs = 0, cs = 0;
  ks.forEach(k => { hs += RV.chunks[k].h; cs += RV.chunks[k].chars; });
  const perChar = cs ? hs / cs : 0.9;
  RV.chunks.forEach(c => { if (!c.on) c.el.style.height = Math.max(24, Math.round(c.chars * perChar)) + 'px'; });
  rvScrollTo(clamp(R.idx, 0, n - 1), frac, false);
  RV.width = box.clientWidth;
  RV.io = new IntersectionObserver(entries => {      // fill what comes near the screen, empty what has gone far away
    const near = entries.filter(e => e.isIntersecting).map(e => +e.target.dataset.k).sort((x, y) => x - y);
    const far = entries.filter(e => !e.isIntersecting).map(e => +e.target.dataset.k);
    near.forEach(k => rvFill(k, true));
    far.forEach(k => rvFill(k, false));
  }, { root: box, rootMargin: '300% 0px' });
  RV.chunks.forEach(c => RV.io.observe(c.el));
}
function rvLeave() {
  if (RV.io) { RV.io.disconnect(); RV.io = null; }
  clearTimeout(RV.timer);
  RV.chunks = []; RV.box = null;
}
function rvRelayoutSoon(force) {          // a new font size or width changes every height: measure again, at the same place
  if (R.mode !== 'read' || !RV.box) return;
  if (!force && RV.box.clientWidth === RV.width) return;
  clearTimeout(RV.timer);
  RV.timer = setTimeout(() => { if (R.mode === 'read') rvEnter(0.15); }, 250);
}
let rScrollTimer;
/** While freely scrolling, follow the user's position: the first word near the top of the viewport becomes the cursor. */
function rReadScroll() {
  if (R.mode !== 'read' || !RV.chunks.length) return;
  clearTimeout(rScrollTimer);
  rScrollTimer = setTimeout(() => {
    const box = RV.box, C = RV.chunks;
    if (R.mode !== 'read' || !box || !C.length) return;
    const y = box.scrollTop + box.clientHeight * 0.15;
    let lo = 0, hi = C.length - 1, k = 0;                // which chunk, by vertical position
    while (lo <= hi) { const m = (lo + hi) >> 1; if (C[m].el.offsetTop <= y) { k = m; lo = m + 1; } else hi = m - 1; }
    const c = C[k];
    let ans;
    if (c.on) {
      let l = c.a, h = c.b - 1; ans = c.a;
      while (l <= h) { const m = (l + h) >> 1; if (rvWordTop(c, m) <= y) { ans = m; l = m + 1; } else h = m - 1; }
    } else ans = c.a + Math.floor((y - c.el.offsetTop) / Math.max(1, c.el.offsetHeight) * (c.b - c.a));   // not filled yet: estimate
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) ans = R.tokens.length - 1;               // at the very end
    ans = clamp(ans, 0, R.tokens.length - 1);
    if (ans !== R.idx) {
      R.idx = ans;
      rInfo(); updateSecLabel(R, $('#rSec')); scheduleSave(R, 'read');
    }
  }, 120);
}
function rSetMode(mode) {
  if (!R.text || R.mode === mode) return;
  R.mode = mode;
  settings.readerMode = mode; saveSettings();
  const read = mode === 'read';
  $('#rModeRead').textContent = read ? '⚡ Speed-read' : '📖 Pure read';
  $('#rModeRead').title = read ? 'Back to speed-reading with the moving cursor' : 'Plain reading view — scroll freely, no buttons';
  $('#rFullscreen').hidden = !read;
  $('#view-read .controls').classList.toggle('readmode', read);
  $('#rText').classList.toggle('readmode', read);
  rCaret.style.display = 'none';
  if (read) {
    rPause();
    rvEnter(0.3);
  } else {
    rvLeave();
    R.page = -1; R.cur = null;
    sessionShow(R, R.idx, 'read');
    rSetWord();
  }
  rInfo();
}
function rSetFullscreen(fullscreen) {
  rFullscreen = fullscreen;
  $('#rText').classList.toggle('fullscreen', fullscreen);
  $('#rsvpPanel').classList.toggle('fullscreen', fullscreen && R.mode === 'rsvp');
  $('#rFullscreenExit').hidden = !fullscreen;
  $('#rFullscreen').setAttribute('aria-label', fullscreen ? 'Exit full screen' : 'Fill screen');
  $('#rFullscreen').title = fullscreen ? 'Exit full screen' : 'Fill screen';
  requestAnimationFrame(() => { if (R.mode === 'read') rvRelayoutSoon(true); });
}
function rPlayLabel() { $('#rPlay').textContent = R.playing ? '⏸ Pause' : '▶ ' + (R.idx > 0 ? 'Resume' : 'Start'); }
function rPlay() {
  if (R.playing || !R.text) return;
  closePop();
  if (R.idx >= R.tokens.length - 1) rShow(0);
  R.playing = true; R.wordAt = performance.now() - rBase() * R.ch / R.len;   // carry on from the current letter
  rPlayLabel(); rSchedule();
}
function rPause() {
  clearTimeout(R.timer); R.timer = null;
  const was = R.playing; R.playing = false;
  if (R.text) { rPlayLabel(); if (was) scheduleSave(R, 'read', true); }
}
function rSchedule() {
  const tk = R.tokens[R.idx];
  const at = R.ch + 1 < R.len ? R.wordAt + rBase() * (R.ch + 1) / R.len : R.wordAt + rTotal(tk);   // letters share the word's time; pauses are held on the last letter
  R.timer = setTimeout(rTick, Math.max(0, at - performance.now()));
}
function rTick() {
  if (!R.playing) return;
  if (R.ch + 1 < R.len) { R.ch++; rMoveCaret(); }
  else {
    if (R.idx >= R.tokens.length - 1) { rPause(); toast('You reached the end. 🎉'); return; }
    R.wordAt += rTotal(R.tokens[R.idx]);
    const now = performance.now();
    if (R.wordAt < now - 400) R.wordAt = now;          // tab was throttled: don't rush to catch up
    rShow(R.idx + 1);
  }
  rSchedule();
}
const RSVP = { playing: false, timer: null, returnMode: 'speed' };

function rsvpRender() {
  if (!R.tokens.length) return;
  const word = R.tokens[R.idx]?.t || '';
  const chars = Array.from(word);
const pivot = Math.min(chars.length - 1, Math.floor(Math.max(0, chars.length - 1) * 0.35));

if (isRTL(R.text?.lang)) {
  const focus = $('#rsvpFocus');

  focus.textContent = word;

  // Highlight the focus character without breaking Arabic shaping.
  if (window.CSS?.highlights && window.Highlight) {
    const start = chars.slice(0, pivot).join('').length;
    const range = document.createRange();

    range.setStart(focus.firstChild, start);
    range.setEnd(focus.firstChild, start + chars[pivot].length);

    CSS.highlights.set('rsvp-focus', new Highlight(range));
  }

  $('#rsvpBefore').textContent = '';
  $('#rsvpAfter').textContent = '';
} else {
  $('#rsvpBefore').textContent = chars.slice(0, pivot).join('');
  $('#rsvpFocus').textContent = chars[pivot] || '';
  $('#rsvpAfter').textContent = chars.slice(pivot + 1).join('');
}
  $('#rsvpStage').dir = dirFor(R.text?.lang);
  $('#rsvpWpm').value = settings.wpm;
  $('#rsvpWpmValue').textContent = settings.wpm;
  $('#rsvpPlay').textContent = RSVP.playing ? 'Pause' : (R.idx > 0 ? 'Resume' : 'Start');
  rInfo();
}
function rsvpPause() {
  clearTimeout(RSVP.timer); RSVP.timer = null;
  RSVP.playing = false;
  if (R.text) scheduleSave(R, 'read', true);
  if ($('#rsvpPanel') && !$('#rsvpPanel').hidden) rsvpRender();
}
function rsvpSchedule() {
  if (!RSVP.playing) return;
  const tk = R.tokens[R.idx];
  const delay = 60000 / settings.wpm * (settings.smart ? pauseFactor(tk) : 1);
  RSVP.timer = setTimeout(rsvpTick, delay);
}
function rsvpTick() {
  if (!RSVP.playing) return;
  if (R.idx >= R.tokens.length - 1) {
    rsvpPause();
    toast('You reached the end.');
    return;
  }
  R.idx++;
  rsvpRender();
  scheduleSave(R, 'read');
  rsvpSchedule();
}
function rsvpPlay() {
  if (!R.text || RSVP.playing) return;
  if (R.idx >= R.tokens.length - 1) R.idx = 0;
  RSVP.playing = true;
  rsvpRender();
  rsvpSchedule();
}
function rsvpEnter() {
  if (!R.text || R.mode === 'rsvp') return;
  RSVP.returnMode = R.mode === 'read' ? 'read' : 'speed';
  rPause();
  rvLeave();
  R.mode = 'rsvp';
  rCaret.style.display = 'none';
  $('#view-read .controls').hidden = true;
  $('#rText').hidden = true;
  $('#rsvpPanel').hidden = false;
  $('#rModeRead').hidden = true;
  $('#rFullscreen').hidden = false;
  $('#rRsvpMode').textContent = '⚡ RSVP active';
  rsvpRender();
}
function rsvpExit() {
  if (R.mode !== 'rsvp') return;
  rsvpPause();
  if (rFullscreen) {
    if (history.state && history.state.rewordReaderFullscreen) history.back();
    else rSetFullscreen(false);
  }
  $('#rsvpPanel').hidden = true;
  $('#rText').hidden = false;
  $('#view-read .controls').hidden = false;
  $('#rModeRead').hidden = false;
  $('#rFullscreen').hidden = true;
  $('#rRsvpMode').textContent = '⚡ RSVP';
  R.mode = 'speed';
  R.page = -1; R.cur = null;
  sessionShow(R, R.idx, 'read');
  rSetWord();
  if (RSVP.returnMode === 'read') rSetMode('read');
  else rInfo();
}
function readerLeave() { rPause(); rsvpPause(); rvLeave(); scheduleSave(R, 'read', true); }

function setWpm(v) {
  settings.wpm = clamp(Math.round(+v) || 300, 30, 2000);
  $('#rWpm').value = $('#rWpmNum').value = settings.wpm;
  saveSettings(); rInfo();
}
function bindReader() {
  window.addEventListener('resize', rMoveCaret);
  window.addEventListener('resize', () => rvRelayoutSoon(false));
  ['#setSize', '#setFont'].forEach(q => ['input', 'change'].forEach(ev => $(q).addEventListener(ev, () => rvRelayoutSoon(true))));
  ['#setSize', '#setFont'].forEach(q => ['input', 'change'].forEach(ev => $(q).addEventListener(ev, () => requestAnimationFrame(rMoveCaret))));
  $('#rPlay').onclick = () => (R.playing ? rPause() : rPlay());
  $('#rBack').onclick = () => rShow(R.idx - 10);
  $('#rFwd').onclick = () => rShow(R.idx + 10);
  $('#rRestart').onclick = () => { rPause(); rShow(0); };
  $('#rWpm').oninput = e => setWpm(e.target.value);
  $('#rWpmNum').onchange = e => setWpm(e.target.value);
  $('#rSmart').onchange = e => { settings.smart = e.target.checked; saveSettings(); };
  $('#rPos').oninput = e => {
    const i = clamp(+e.target.value, 0, R.tokens.length - 1);
    if (R.mode === 'read') {                          // slider scrolls the page in pure read mode
      R.idx = i; rInfo(); updateSecLabel(R, $('#rSec')); scheduleSave(R, 'read');
      rvScrollTo(i, 0.3, false);
    } else if (R.mode === 'rsvp') {
      rsvpPause(); R.idx = i; rsvpRender(); scheduleSave(R, 'read');
    } else rShow(i, { noScroll: false });
  };
  // hand keyboard focus back to the page after using a control, so Space/arrows keep working
  $('.controls', $('#view-read')).addEventListener('click', e => { const b = e.target.closest('button'); if (b) b.blur(); });
  ['#rWpm', '#rPos', '#rWpmNum'].forEach(s => $(s).addEventListener('change', e => e.target.blur()));
  $('#rModeRead').onclick = () => {
    if (R.mode === 'rsvp') rsvpExit();
    rSetMode(R.mode === 'read' ? 'speed' : 'read');
  };
  $('#rRsvpMode').onclick = () => R.mode === 'rsvp' ? rsvpExit() : rsvpEnter();
  $('#rsvpExit').onclick = rsvpExit;
  $('#rsvpPlay').onclick = () => RSVP.playing ? rsvpPause() : rsvpPlay();
  $('#rsvpBack').onclick = () => { rsvpPause(); R.idx = clamp(R.idx - 10, 0, R.tokens.length - 1); rsvpRender(); scheduleSave(R, 'read', true); };
  $('#rsvpForward').onclick = () => { rsvpPause(); R.idx = clamp(R.idx + 10, 0, R.tokens.length - 1); rsvpRender(); scheduleSave(R, 'read', true); };
  $('#rsvpWpm').oninput = e => { setWpm(e.target.value); rsvpRender(); if (RSVP.playing) { clearTimeout(RSVP.timer); rsvpSchedule(); } };
  $('#rFullscreen').onclick = () => {
    const state = history.state && typeof history.state === 'object' ? history.state : {};
    history.pushState({ ...state, rewordReaderFullscreen: true }, '');
    rSetFullscreen(true);
  };
  $('#rFullscreenExit').onclick = () => history.back();
  $('#rText').addEventListener('scroll', rReadScroll, { passive: true });
  $('#rText').addEventListener('click', e => {
    if (getSelection().toString().trim()) return;     // selecting text = defining, not moving
    if (R.mode === 'read') return;                    // pure read: click does nothing, just read
    const w = e.target.closest('.w');
    if (w) rShow(+w.dataset.i, { noScroll: true });
  });
}

/* ───────────────────────── zen typing ───────────────────────── */
// Type straight into the text: a caret walks through the passage one character at a time,
// correct characters brighten, mistakes turn red, Backspace undoes.
const Z = {
  text: null, tokens: [], idx: 0, saveT: null, box: () => $('#zText'),
  chars: [], offs: [], tlen: [], st: null, bad: new Map(), pos: 0, page: -1, base: 0, spans: [], extra: '', exEl: null,
  norm: s => s, keys: 0, errs: 0, good: 0, active: 0, lastT: 0, ce: 0,
};
const isWs = ch => ch !== undefined && /\s/.test(ch);
const isPunct = ch => !/[\p{L}\p{N}\p{M}\s]/u.test(ch);
const zAuto = ch => (!$('#zPunct').checked && isPunct(ch)) || ($('#zRelax').checked && /\p{M}/u.test(ch));

async function openZen(id, at) {
  const t = await loadText(id);
  if (!t) { toast('That text is no longer in your library.'); location.hash = '#/library'; return; }
  LS.set('reword.last', id);
  Z.text = t.meta; Z.tokens = t.tokens; Z.text.opened = Date.now();
  $('#zTitle').textContent = t.meta.title;
  $('#zMeta').textContent = [t.meta.author, langName(t.meta.lang)].filter(Boolean).join(' · ');
  $('#zSwitch').href = '#/read/' + enc(id);
  const box = $('#zText'); box.dir = dirFor(t.meta.lang); box.lang = t.meta.lang;
  const inp = $('#zInput'); inp.dir = dirFor(t.meta.lang); inp.lang = t.meta.lang;
  $('#zPos').max = Math.max(0, Z.tokens.length);
  $('#zIgnoreCase').checked = settings.ignoreCase;
  $('#zRelax').checked = settings.relax ?? isRTL(t.meta.lang);
  $('#zPunct').checked = settings.typePunct;
  zNormUpdate();
  Z.chars = Array.from(t.tokens.map(k => k.t + k.after).join(''));
  Z.offs = []; Z.tlen = [];
  let o = 0;
  for (const k of t.tokens) { const a = [...k.t].length; Z.offs.push(o); Z.tlen.push(a); o += a + [...k.after].length; }
  Z.offs.push(o);
  zReset(clamp(at != null ? at : t.meta.progress.zen || (t.meta.struct && t.meta.struct.startTok) || 0, 0, t.tokens.length));
}
function zNormUpdate() {
  Z.norm = makeNorm({ ignoreCase: $('#zIgnoreCase').checked, relax: $('#zRelax').checked, lang: Z.text && Z.text.lang });
}
function zReset(tok) {
  Z.st = new Uint8Array(Z.chars.length); Z.bad = new Map(); Z.extra = '';
  Object.assign(Z, { keys: 0, errs: 0, good: 0, active: 0, lastT: 0, page: -1 });
  Z.pos = Z.offs[tok];
  Z.st.fill(1, 0, Z.pos);                 // resuming: everything before is "done"
  zAutoSkip();
  zRefresh(Z.pos);
  $('#zInput').focus({ preventScroll: true });
}
function zAutoSkip() {
  while (Z.pos < Z.chars.length && zAuto(Z.chars[Z.pos])) { Z.st[Z.pos] = 1; Z.pos++; }
}
function zTokAt(p) {
  let lo = 0, hi = Z.tokens.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (Z.offs[m] <= p) lo = m; else hi = m - 1; }
  return lo;
}

const zCls = i => 'c' + (Z.st[i] === 1 ? ' ok' : Z.st[i] === 2 ? ' bad' + (Z.bad.get(i) === ' ' ? ' sp' : '') : '') + (i === Z.pos ? ' cur' : '');
const zGlyph = i => (Z.st[i] === 2 && Z.bad.get(i) !== ' ' ? Z.bad.get(i) : Z.chars[i]);

function zRenderPage(p) {
  const n = Z.tokens.length, a = p * PAGE, b = Math.min(n, a + PAGE);
  let h = '';
  for (let k = a; k < b; k++) {
    const s = Z.offs[k], w = s + Z.tlen[k], e = Z.offs[k + 1];
    h += `<span class="w" data-i="${k}">`;
    for (let i = s; i < w; i++) h += `<span class="${zCls(i)}">${esc(zGlyph(i))}</span>`;
    h += '</span>';
    for (let i = w; i < e; i++) h += `<span class="${zCls(i)}" data-i="${k}">${esc(zGlyph(i))}</span>`;
  }
  const box = Z.box();
  box.innerHTML = h;
  Z.page = p; Z.base = Z.offs[a]; Z.exEl = null;
  Z.spans = [...box.querySelectorAll('.c')];
}
function zPaint(i) {
  const s = Z.spans[i - Z.base];
  if (!s) return;
  s.className = zCls(i);
  const g = zGlyph(i);
  if (s.textContent !== g) s.textContent = g;
}
function zExtra() {
  if (Z.exEl) { Z.exEl.remove(); Z.exEl = null; }
  const cur = Z.spans[Z.pos - Z.base];
  if (Z.extra && cur) { const e = el('span', 'ex', Z.extra); cur.before(e); Z.exEl = e; }
}
function zStats() {
  const n = Z.tokens.length;
  const wpm = Z.active > 2000 ? Math.round(Z.good / 5 / (Z.active / 60000)) : 0;
  $('#zWpmValue').textContent = wpm;
  const acc = Z.keys ? Math.round(100 * (Z.keys - Z.errs) / Z.keys) : 100;
  $('#zInfo').textContent = Z.idx >= n ? `finished ✓ · ${wpm || '–'} wpm · ${acc}% accuracy`
    : `${Z.idx + 1} / ${n} words · ${wpm || '–'} wpm · ${acc}% accuracy`;
  $('#zPos').value = Z.idx; updateSecLabel(Z, $('#zSec'));
}
/** Redraw after the caret moved from `old` to Z.pos. */
function zRefresh(old) {
  const n = Z.tokens.length, done = Z.pos >= Z.chars.length;
  Z.idx = done ? n : zTokAt(Z.pos);
  const page = Math.floor(Math.min(Z.idx, n - 1) / PAGE), box = Z.box();
  if (page !== Z.page) { zRenderPage(page); box.scrollTop = 0; }
  else for (let i = Math.min(old, Z.pos); i <= Math.max(old, Z.pos); i++) zPaint(i);
  zExtra();
  keepVisible(box, Z.spans[Z.pos - Z.base]);
  zStats();
  scheduleSave(Z, 'zen');
  $('#zInput').disabled = done;
  if (done && old < Z.chars.length) toast('Finished the whole text. 🎉');
}
/** Jump the caret (skip / slider): forward marks passed text as done, backward clears it. */
function zSetPos(np) {
  const old = Z.pos;
  np = clamp(np, 0, Z.chars.length);
  if (np < old) for (let i = np; i < old; i++) { Z.st[i] = 0; Z.bad.delete(i); }
  else for (let i = old; i < np; i++) if (!Z.st[i]) Z.st[i] = 1;
  Z.pos = np; Z.extra = '';
  zAutoSkip();
  zRefresh(old);
}
function zSkip(dir) {
  const tok = zTokAt(Z.pos);
  if (dir > 0) zSetPos(Z.offs[Math.min(tok + 1, Z.tokens.length)]);
  else zSetPos(Z.pos > Z.offs[tok] ? Z.offs[tok] : Z.offs[Math.max(0, tok - 1)]);
}

function zType(c) {
  if (Z.pos >= Z.chars.length) return;
  const now = performance.now();
  if (Z.lastT) Z.active += Math.min(now - Z.lastT, 5000);
  Z.lastT = now; Z.keys++;
  const exp = Z.chars[Z.pos], old = Z.pos;
  if (isWs(exp)) {
    if (isWs(c)) {                                   // space/Enter: step over the whole whitespace run
      Z.good++;
      let p = Z.pos;
      while (p < Z.chars.length && isWs(Z.chars[p])) Z.st[p++] = 1;
      Z.pos = p; Z.extra = '';
      zAutoSkip(); zRefresh(old);
    } else {                                         // a letter where a space belongs: shown as an extra red char
      Z.errs++; Z.extra = (Z.extra + c).slice(0, 12);
      zExtra(); zStats();
    }
    return;
  }
  if (isWs(c)) { Z.errs++; Z.st[Z.pos] = 2; Z.bad.set(Z.pos, ' '); }          // space too early
  else if (Z.norm(c) === Z.norm(exp)) { Z.good++; Z.st[Z.pos] = 1; }
  else { Z.errs++; Z.st[Z.pos] = 2; Z.bad.set(Z.pos, c); }
  Z.pos++;
  zAutoSkip(); zRefresh(old);
}
function zBack() {
  if (Z.extra) { Z.extra = Z.extra.slice(0, -1); zExtra(); return; }
  if (Z.pos <= 0) return;
  let p = Z.pos - 1;
  if (isWs(Z.chars[p])) while (p > 0 && isWs(Z.chars[p - 1])) p--;
  while (p > 0 && zAuto(Z.chars[p])) p--;
  zSetPos(p);
}
function zenLeave() { scheduleSave(Z, 'zen', true); }

function zDefineCurrent() {
  if (Z.idx >= Z.tokens.length) return;
  const w = $(`#zText .w[data-i="${Z.idx}"]`);
  if (w) openDefine({ term: core(Z.tokens[Z.idx].t), rect: w.getBoundingClientRect(), i0: Z.idx, i1: Z.idx });
}

function bindZen() {
  const inp = $('#zInput');
  inp.addEventListener('keydown', e => {
    if (e.isComposing || ['Process', 'Dead', 'Unidentified'].includes(e.key)) return;   // IME / dead keys: handled via input events
    const altGr = e.getModifierState && e.getModifierState('AltGraph');
    const mod = (e.ctrlKey || e.metaKey) && !altGr;
    if (e.key === 'Enter' && mod) { e.preventDefault(); zDefineCurrent(); return; }
    if (e.key === 'Tab') { e.preventDefault(); zSkip(e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Backspace') { e.preventDefault(); zBack(); return; }
    if (mod || (e.altKey && !altGr)) return;
    if (e.key === 'Enter') { e.preventDefault(); zType('\n'); }
    else if ([...e.key].length === 1) { e.preventDefault(); zType(e.key); }
  });
  const feed = s => { for (const ch of s || '') zType(ch); };
  inp.addEventListener('input', e => {
    if (e.isComposing) return;
    if (performance.now() - Z.ce > 40) feed(e.data || inp.value);   // ignore the duplicate that follows compositionend
    inp.value = '';
  });
  inp.addEventListener('compositionend', e => { Z.ce = performance.now(); feed(e.data); inp.value = ''; });
  inp.addEventListener('paste', e => e.preventDefault());

  $('#zSkip').onclick = () => zSkip(1);
  $('#zRestart').onclick = () => zReset(0);
  $('#zPos').oninput = e => zSetPos(Z.offs[clamp(+e.target.value, 0, Z.tokens.length)]);
  $('#zIgnoreCase').onchange = e => { settings.ignoreCase = e.target.checked; saveSettings(); zNormUpdate(); };
  $('#zRelax').onchange = e => { settings.relax = e.target.checked; saveSettings(); zNormUpdate(); zAutoSkip(); zRefresh(Z.pos); };
  $('#zPunct').onchange = e => { settings.typePunct = e.target.checked; saveSettings(); zAutoSkip(); zRefresh(Z.pos); };
  // after touching any control, give the keyboard back to the typing field
  $('#view-type .controls').addEventListener('click', () => setTimeout(() => inp.focus({ preventScroll: true }), 0));
  $('#zPos').addEventListener('change', () => inp.focus({ preventScroll: true }));
  const box = $('#zText');
  box.addEventListener('mouseup', () => { if (!getSelection().toString().trim()) inp.focus({ preventScroll: true }); });
}

/* ───────────────────────── definitions & vocabulary capture ───────────────────────── */
const pop = { key: null, token: 0 };
let mouseDown = false, selTimer;

const htmlToPlain = h => new DOMParser().parseFromString(h, 'text/html').body.textContent.replace(/\s+/g, ' ').trim();

const POS_NAMES = /^(noun|proper noun|verb|adjective|adverb|pronoun|preposition|postposition|conjunction|interjection|numeral|particle|article|determiner|phrase|prefix|suffix|abbreviation|substantiv|adjektiv)/i;
async function wiktExtract(host, v, b) {
  const d = await fetchJSON(`https://${host}.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&titles=${enc(v)}&format=json&formatversion=2&origin=*`);
  const text = d.query.pages[0] && d.query.pages[0].extract;
  if (!text) return null;
  const secs = text.split(/^== ([^=].*?) ==\s*$/m);               // [intro, "Swedish", body, "English", body, …]
  let want = '';
  try { want = b && b !== 'und' ? new Intl.DisplayNames(['en'], { type: 'language' }).of(b) : ''; } catch { /* unknown code */ }
  let body = '';
  for (let i = 1; i < secs.length; i += 2) {
    if (!body || secs[i].toLowerCase() === want.toLowerCase()) body = secs[i + 1];
    if (secs[i].toLowerCase() === want.toLowerCase()) break;
  }
  const parts = body.split(/^=== (.+?) ===\s*$/m), entries = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (!POS_NAMES.test(parts[i])) continue;
    const defs = parts[i + 1].split(/^====/m)[0].split('\n').map(s => s.trim())
      .filter(s => s.length > 2 && !/^(Declension|Inflection|Conjugation|Böjning)/i.test(s)).slice(1, 4);   // line 0 is the headword/inflection line
    if (defs.length) entries.push({ pos: parts[i], defs });
  }
  return entries.slice(0, 4);
}

async function lookup(term, lang) {
  const b = (lang || '').toLowerCase().split('-')[0];
  const hosts = ['en']; if (b && b !== 'en' && b !== 'und') hosts.push(b);
  const lower = term.toLocaleLowerCase();
  const variants = lower !== term ? [term, lower] : [term];
  for (const host of hosts) for (const v of variants) {
    try {
      const data = await fetchJSON(`https://${host}.wiktionary.org/api/rest_v1/page/definition/${enc(v)}`);
      const keys = Object.keys(data);
      const chosen = data[b] ? [b] : keys.slice(0, 2);          // prefer entries in the text's own language
      const entries = [];
      for (const k of chosen) for (const e of data[k]) {
        const defs = (e.definitions || []).slice(0, 3).map(d => htmlToPlain(d.definition || '')).filter(Boolean);
        if (defs.length) entries.push({ pos: e.partOfSpeech || '', defs });
      }
      if (entries.length) return { entries: entries.slice(0, 4), source: `${host}.wiktionary.org` };
    } catch { /* not found on this wiki: try the next */ }
  }
  // English: a dedicated free dictionary API
  if (!b || b === 'en' || b === 'und') {
    try {
      const d = await fetchJSON(`https://api.dictionaryapi.dev/api/v2/entries/en/${enc(lower)}`);
      const entries = d.flatMap(x => x.meanings || []).slice(0, 4)
        .map(m => ({ pos: m.partOfSpeech, defs: m.definitions.slice(0, 3).map(x => x.definition) }));
      if (entries.length) return { entries, source: 'dictionaryapi.dev' };
    } catch { /* not found */ }
  }
  // other languages, or if the Wiktionary REST endpoint is unavailable: parse the plain-text page extract
  for (const host of hosts) for (const v of variants) {
    try {
      const entries = await wiktExtract(host, v, b);
      if (entries && entries.length) return { entries, source: `${host}.wiktionary.org` };
    } catch { /* keep going */ }
  }
  // names, phrases, concepts: fall back to the Wikipedia summary
  try {
    const w = b && b !== 'und' ? b : 'en';
    const s = await fetchJSON(`https://${w}.wikipedia.org/api/rest_v1/page/summary/${enc(term.replace(/ /g, '_'))}`);
    if (s.extract && s.type !== 'disambiguation') return { entries: [{ pos: 'Wikipedia', defs: [s.extract.slice(0, 400)] }], source: `${w}.wikipedia.org` };
  } catch { /* nothing */ }
  return null;
}

function speak(text, lang) {
  if (!('speechSynthesis' in window)) return toast('Speech is not supported in this browser.');
  const u = new SpeechSynthesisUtterance(text);
  if (lang && lang !== 'und') u.lang = lang;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

function tokenIndex(node,offset) {
  const host = node.nodeType === 3 ? node.parentElement : node;
  const chunk = host && host.closest && host.closest('.rv-chunk');
  if (chunk) {
    const c = RV.chunks[+chunk.dataset.k];
    if (!c || !c.at) return null;
    return node.nodeType === 3 ? rvTokAt(c, offset) : offset ? c.b - 1 : c.a;
  }
  const base = node.nodeType === 3 ? node.parentElement : node;
  const w = base && base.closest && base.closest('[data-i]');
  if (w) return +w.dataset.i;
  const sib = node.nodeType === 3 ? (node.nextElementSibling || node.previousElementSibling) : null;
  return sib && sib.dataset && sib.dataset.i != null ? +sib.dataset.i : null;
}
function sentenceAround(tokens, i0, i1) {
  if (i0 == null) return '';
  if (i1 == null) i1 = i0;
  const end = /[.!?…。！？؟]["'”’»)\]]*$/u;
  let a = i0, b = i1;
  while (a > 0 && i0 - a < 60 && !end.test(tokens[a - 1].t)) a--;
  while (b < tokens.length - 1 && b - i1 < 60 && !end.test(tokens[b].t)) b++;
  return tokens.slice(a, b + 1).map((t, k, arr) => t.t + (k < arr.length - 1 ? ' ' : '')).join('').replace(/\s+/g, ' ').trim();
}

function positionPop(rect) {
  const box = $('#pop');
  const left = clamp(rect.left, 8, Math.max(8, innerWidth - box.offsetWidth - 8));
  let top = rect.bottom + 8;
  if (top + box.offsetHeight > innerHeight - 8) top = Math.max(8, rect.top - box.offsetHeight - 8);
  box.style.left = left + 'px'; box.style.top = top + 'px';
}

async function openDefine({ term, rect, i0, i1 }) {
  const S = current === 'read' ? R : Z;
  if (!S.text || !term) return;
  const lang = S.text.lang;
  const key = lang + '|' + term.toLowerCase();
  const box = $('#pop');
  if (!box.hidden && pop.key === key) return;
  pop.key = key;
  const mine = ++pop.token;
  if (current === 'read') rPause();
  const context = sentenceAround(S.tokens, i0, i1);

  const head = el('div', 'pop-head');
  const t = el('strong', 'pop-term', term); t.dir = 'auto';
  const say = el('button', 'icon', '🔊'); say.title = 'Pronounce'; say.onclick = () => speak(term, lang);
  const x = el('button', 'icon', '✕'); x.title = 'Close (Esc)'; x.onclick = closePop;
  head.append(t, say, x);
  const body = el('div', 'pop-body', 'Looking up…');
  const foot = el('div', 'pop-foot');
  const note = el('input', 'pop-note'); note.placeholder = 'Your note (optional)'; note.dir = 'auto';
  const add = el('button', 'btn primary', 'Add to vocabulary');
  foot.append(note, add);
  box.replaceChildren(head, body, foot);
  box.hidden = false;
  positionPop(rect);

  const existing = await DB.get('vocab', key);
  if (existing) { note.value = existing.note || ''; add.textContent = 'Update'; }
  let res = null;
  try { res = await lookup(term, lang); } catch { /* offline */ }
  if (mine !== pop.token) return;

  body.replaceChildren();
  if (res) {
    for (const e of res.entries) {
      const sec = el('div', 'pos');
      if (e.pos) sec.append(el('em', null, e.pos));
      const ol = el('ol');
      e.defs.forEach(d => ol.append(el('li', null, d)));
      sec.append(ol); body.append(sec);
    }
    body.append(el('p', 'muted src', 'Source: ' + res.source));
  } else {
    body.append(el('p', 'muted', 'No definition found. You can still save it with your own note.'));
    const p = el('p', 'src');
    const a1 = el('a', null, 'Translate'); a1.href = `https://translate.google.com/?sl=auto&tl=en&text=${enc(term)}&op=translate`;
    const a2 = el('a', null, 'Search Wiktionary'); a2.href = `https://en.wiktionary.org/w/index.php?search=${enc(term)}`;
    [a1, a2].forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
    p.append(a1, ' · ', a2); body.append(p);
  }
  if (context) { const c = el('p', 'ctx', context); c.dir = 'auto'; body.append(c); }
  positionPop(rect);

  const save = async () => {
    const entry = {
      id: key, term, lang, defs: res ? res.entries : [], note: note.value.trim(), context,
      textId: S.text.id, textTitle: S.text.title, at: i0 != null ? i0 : null,
      added: existing ? existing.added : Date.now(), updated: Date.now(),
    };
    await DB.put('vocab', entry);
    add.textContent = 'Saved ✓';
    refreshVocabCount();
  };
  add.onclick = () => save().catch(e => toast('Could not save: ' + e.message));
  note.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } else if (e.key === 'Escape') closePop(); };
}

function closePop() {
  const box = $('#pop');
  if (box.hidden) return;
  box.hidden = true; pop.key = null; pop.token++;
  const sel = getSelection(); if (sel) sel.removeAllRanges();
  if (current === 'type') $('#zInput').focus({ preventScroll: true });
}

function checkSelection() {
  if (current !== 'read' && current !== 'type') return;
  const box = current === 'read' ? $('#rText') : $('#zText');
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return;
  const term = core(sel.toString().replace(/\s+/g, ' ').trim());
  if (!term || term.length > 80 || term.split(' ').length > 8) return;
  openDefine({ term, rect: range.getBoundingClientRect(), i0: tokenIndex(range.startContainer, range.startOffset),
i1: tokenIndex(range.endContainer, Math.max(0, range.endOffset - 1)) });
}

/* ───────────────────────── library ───────────────────────── */
const lib = { next: null };

async function renderMine() {
  const items = (await DB.all('texts')).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
  const box = $('#mineList');
  if (!items.length) {
    box.innerHTML = seeding
      ? '<p class="muted empty">Finding an article for you…</p>'
      : '<div class="empty"><p class="muted">Nothing here yet.</p><button class="btn primary" id="randomStart">Read a random Wikipedia article</button><p class="muted">Or browse books and poems, or add your own text.</p></div>';
    return;
  }
  box.innerHTML = items.map(t => {
    const pr = t.progress || {};
    const bits = [t.author, langName(t.lang), t.words.toLocaleString() + ' words'];
    if (pr.read > 0) bits.push(Math.round(pr.read / t.words * 100) + '% read');
    if (pr.zen > 0) bits.push(Math.round(pr.zen / t.words * 100) + '% typed');
    const id = enc(t.id);
    return `<article class="item" data-id="${esc(t.id)}">
      <div class="info"><h3 dir="auto">${esc(t.title)}</h3><p class="muted">${esc(bits.filter(Boolean).join(' · '))}</p></div>
      <div class="actions"><a class="btn primary" href="#/read/${id}">Speed-read</a><a class="btn" href="#/type/${id}">Zen type</a>${t.struct && t.struct.startTok > 0 ? `<a class="btn ghost" href="#/read/${id}?at=0" title="Open from the very first word, front matter included">From start</a>` : ''}
      <button class="btn ghost" data-del>Delete</button></div></article>`;
  }).join('');
}

function renderResults(box, items, append = false) {
  if (!append) { box._items = []; box.innerHTML = ''; }
  if (!items.length && !append) { box.innerHTML = '<p class="muted empty">No results.</p>'; return; }
  const base = box._items.length;
  box._items.push(...items);
  box.insertAdjacentHTML('beforeend', items.map((it, k) => `<article class="item">
    <div class="info"><h3 dir="auto">${esc(it.title)}</h3><p class="muted">${esc(it.meta || '')}</p>${it.snippet ? `<p class="snip" dir="auto">${esc(it.snippet)}</p>` : ''}</div>
    <div class="actions"><button class="btn primary" data-go="read" data-i="${base + k}">Speed-read</button><button class="btn" data-go="type" data-i="${base + k}">Zen type</button></div></article>`).join(''));
}

async function runSearch(box, fn, btn) {
  box.innerHTML = '<p class="muted empty">Searching…</p>';
  if (btn) btn.disabled = true;
  try { renderResults(box, await fn()); }
  catch (e) { box.innerHTML = `<p class="muted empty">Search failed (${esc(e.message)}). Check your connection and try again.</p>`; }
  finally { if (btn) btn.disabled = false; }
}

/* sources */
async function gutSearch(url) {
  const data = await fetchJSON(url);
  lib.next = data.next ? data.next.replace(/^http:/, 'https:') : null;
  $('#gutMore').hidden = !lib.next;
  return data.results.map(b => ({
    title: b.title,
    meta: [b.authors.map(a => a.name).join('; '), (b.languages || []).join(', '), (b.download_count || 0).toLocaleString() + ' downloads'].filter(Boolean).join(' · '),
    load: () => gutLoad(b),
  }));
}
async function gutLoad(b) {
  const direct = Object.entries(b.formats || {}).filter(([k]) => k.startsWith('text/plain')).map(([, u]) => u);
  const urls = [...new Set([...direct, `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.txt`, `https://www.gutenberg.org/files/${b.id}/${b.id}-0.txt`])];
  const raw = await fetchAny([...urls, ...urls.flatMap(proxied)]);
  return {
    id: 'gut-' + b.id, title: b.title, author: (b.authors[0] || {}).name || '', lang: (b.languages || ['en'])[0], kind: 'book',
    source: `https://www.gutenberg.org/ebooks/${b.id}`, content: stripGutenberg(raw), preserve: false,
  };
}

const wikiApi = (project, lang) => `https://${lang}.${project}.org/w/api.php`;
async function wikiSearch(q, project, lang) {
  const d = await fetchJSON(`${wikiApi(project, lang)}?action=query&list=search&srsearch=${enc(q)}&srlimit=20&format=json&origin=*`);
  return d.query.search.map(r => ({
    title: r.title, meta: `${lang}.${project}.org`,
    snippet: htmlToPlain(r.snippet), load: () => wikiLoad(r.title, project, lang),
  }));
}
async function wikiRandom(project, lang) {
  const d = await fetchJSON(`${wikiApi(project, lang)}?action=query&list=random&rnnamespace=0&rnlimit=12&format=json&origin=*`);
  return d.query.random.map(r => ({ title: r.title, meta: `${lang}.${project}.org`, load: () => wikiLoad(r.title, project, lang) }));
}
/** Recognise pasted links such as https://en.wikipedia.org/wiki/Alan_Turing#Life, mobile links, or /w/index.php?title=… */
function parseWikiUrl(q) {
  let u;
  try { u = new URL(q.trim().replace(/^(?=(?:[a-z-]+\.)?(?:m\.)?wiki(?:pedia|source)\.org)/i, 'https://')); } catch { return null; }
  const m = /^([a-z-]+)(?:\.m)?\.(wikipedia|wikisource)\.org$/i.exec(u.hostname);
  if (!m) return null;
  let title = '';
  try {
    if (u.pathname.startsWith('/wiki/')) title = decodeURIComponent(u.pathname.slice(6));
    else if (u.searchParams.get('title')) title = u.searchParams.get('title');
    else if (/^\/w\/index\.php\/(.+)/.test(u.pathname)) title = decodeURIComponent(u.pathname.replace(/^\/w\/index\.php\//, ''));
  } catch { return null; }
  title = title.replace(/_/g, ' ').trim();
  return title ? { host: m[1].toLowerCase(), project: m[2].toLowerCase(), title } : null;
}
async function wikiLoad(title, project, lang) {
  const d = await fetchJSON(`${wikiApi(project, lang)}?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&titles=${enc(title)}&format=json&formatversion=2&origin=*`);
  const page = d.query.pages[0];
  if (!page || !page.extract) throw new Error('this page has no readable text');
  return {
    id: `${project}-${lang}-${title}`, title: page.title, author: project === 'wikipedia' ? 'Wikipedia' : 'Wikisource', lang, kind: 'article',
    source: `https://${lang}.${project}.org/wiki/${enc(title.replace(/ /g, '_'))}`, content: page.extract.replace(/\n+/g, '\n\n'), preserve: false,
  };
}

/* ───────────────────────── first visit: start with a random Wikipedia article ───────────────────────── */
let seeding = null;   // a promise while the starter article is being fetched

/** A random Wikipedia article of readable length (no stubs, no "List of …" pages). */
async function randomArticle(lang) {
  const d = await fetchJSON(`${wikiApi('wikipedia', lang)}?action=query&generator=random&grnnamespace=0&grnlimit=30&prop=info&format=json&formatversion=2&origin=*`);
  const pool = ((d.query && d.query.pages) || [])
    .filter(p => p.length >= 8000 && p.length <= 60000 && !/^(list|lists|index|outline|timeline)\b/i.test(p.title))
    .sort(() => Math.random() - 0.5);
  for (const p of pool.slice(0, 3)) {
    try {
      const t = await wikiLoad(p.title, 'wikipedia', lang);
      if (t.content.length > 2500) return t;
    } catch { /* try the next candidate */ }
  }
  throw new Error('no suitable article found');
}

/** Browser language if Reword supports it, otherwise English. */
function starterLang() {
  const b = (navigator.language || 'en').toLowerCase().split('-')[0];
  return LANGS.some(l => l[0] === b) ? b : 'en';
}

async function addRandomArticle() {
  let article, last;
  for (const lang of new Set([starterLang(), 'en'])) {
    try { article = await randomArticle(lang); break; } catch (e) { last = e; }
  }
  if (!article) throw last || new Error('Network error');
  const meta = await addText(article);
  LS.set('reword.last', meta.id);   // so the Speed-read and Zen typing tabs work straight away
  return meta;
}

/** On the very first visit (empty library) fetch one article in the background. */
function seedLibrary() {
  if (LS.get('reword.seeded', false)) return;
  seeding = (async () => {
    try {
      if ((await DB.all('texts')).length) { LS.set('reword.seeded', true); return; }   // already has texts
      const meta = await addRandomArticle();
      LS.set('reword.seeded', true);
      toast(`Started you off with “${meta.title}” from Wikipedia. Pick anything else under Library.`, 7000);
    } catch (e) { console.warn('could not fetch a starter article', e); }
  })().finally(() => {
    seeding = null;
    if (current === 'library') renderMine().catch(() => {});
  });
}

async function poemSearch(q, by) {
  const d = await fetchJSON(`https://poetrydb.org/${by}/${enc(q)}`);
  if (!Array.isArray(d)) return [];
  return d.slice(0, 60).map(p => ({
    title: p.title, meta: `${p.author} · ${p.linecount} lines`, snippet: p.lines.slice(0, 2).join(' / '),
    load: async () => ({
      id: `poem-${p.author}-${p.title}`, title: p.title, author: p.author, lang: 'en', kind: 'poem', source: 'https://poetrydb.org',
      content: p.title + '\n\n' + p.lines.join('\n'), preserve: true,
    }),
  }));
}

/* optional libraries (PDF / EPUB / DOCX) are downloaded only when needed, so a slow or blocked CDN can never freeze the site */
const loadScript = (src, ok) => new Promise((res, rej) => {
  if (ok()) return res();
  const s = document.createElement('script');
  s.src = src;
  s.onload = () => (ok() ? res() : rej(new Error('the library loaded but is not usable')));
  s.onerror = () => rej(new Error('could not download ' + src.split('/').pop() + ' — check your internet connection or ad-blocker'));
  document.head.append(s);
});
const needJSZip = () => loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', () => window.JSZip);
const needPdf = () => loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', () => window.pdfjsLib);

/* uploads: every extractor returns { title, author, lang, content, headings } — headings are format hints for structure detection */
const clean1 = s => s.replace(/\s+/g, ' ').trim();

function htmlExtract(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = clean1((doc.querySelector('title') || {}).textContent || '');   // read before <head> is removed
  doc.querySelectorAll('script,style,nav,head').forEach(n => n.remove());
  const headings = [...doc.querySelectorAll('h1,h2,h3,h4')].map(h => ({ text: clean1(h.textContent), level: Math.min(3, +h.tagName[1]) })).filter(h => h.text);
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,tr,section,article,div').forEach(n => n.append('\n\n'));
  return { text: doc.body ? doc.body.textContent : '', headings, title };
}

/* The PDF's own outline (bookmarks): [{ title, depth, page (0-based), y }] for every entry that points somewhere. */
async function pdfOutlineTargets(pdf) {
  const tree = await pdf.getOutline();
  if (!tree || !tree.length) return [];
  const firstDest = n => n.dest || (n.items || []).map(firstDest).find(Boolean) || null;   // a group without a link of its own: use its first child
  const flat = [];
  (function walk(items, depth) {
    for (const it of items) {
      if (flat.length >= 4000) return;
      flat.push({ title: clean1(it.title || ''), depth, dest: it.dest || firstDest(it) });
      if (it.items && it.items.length && depth < 7) walk(it.items, depth + 1);
    }
  })(tree, 0);
  const pageCache = new Map(), out = [];
  for (const f of flat) {
    if (!f.title || !f.dest) continue;                             // web links and empty entries are skipped
    try {
      let d = f.dest;
      if (typeof d === 'string') d = await pdf.getDestination(d);   // named destination
      if (!Array.isArray(d) || !d.length) continue;
      const r = d[0];
      let page;
      if (typeof r === 'number') page = r;
      else if (r && typeof r === 'object') {
        const k = r.num + ':' + r.gen;
        if (!pageCache.has(k)) pageCache.set(k, await pdf.getPageIndex(r));
        page = pageCache.get(k);
      } else continue;
      if (!(page >= 0 && page < pdf.numPages)) continue;
      const kind = d[1] && d[1].name;                                // where on the page (PDF y axis points up)
      const y = kind === 'XYZ' ? d[3] : kind === 'FitH' || kind === 'FitBH' ? d[2] : kind === 'FitR' ? d[5] : null;
      out.push({ title: f.title, depth: f.depth, page, y: typeof y === 'number' ? y : null });
    } catch { /* a broken bookmark: skip it */ }
  }
  return out;
}

async function pdfToText(buf, progress) {
  await needPdf();
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;

  /* 1 ── lines with position and font size */
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    if (progress) progress(p, pdf.numPages);
    const tc = await (await pdf.getPage(p)).getTextContent();
    const lines = []; let cur = null;
    for (const it of tc.items) {
      if (!it.str) continue;
      const x = it.transform[4], y = it.transform[5], w = it.width || 0;
      const size = Math.abs(it.transform[3]) || it.height || 10;
      if (cur && Math.abs(y - cur.y) <= Math.max(2, cur.size * 0.5)) {
        const tol = Math.max(cur.size, size) * 0.15;
        const touching = Math.abs(x - cur.maxX) <= tol || Math.abs(x + w - cur.minX) <= tol;   // left-to-right or right-to-left
        if (!touching && x - cur.maxX > Math.max(cur.size, size) * 3 && /^\s*(\d{1,4}|[ivxlc]{1,7})\s*$/i.test(it.str)) cur.tab = true;   // a page number far to the right: a contents line
        cur.text += (touching || /\s$/.test(cur.text) || /^\s/.test(it.str) ? '' : ' ') + it.str;
        cur.minX = Math.min(cur.minX, x); cur.maxX = Math.max(cur.maxX, x + w); cur.size = Math.max(cur.size, size);
      } else {
        if (cur) lines.push(cur);
        cur = { text: it.str, x, y, size, minX: x, maxX: x + w };
      }
    }
    if (cur) lines.push(cur);
    lines.forEach(l => { l.text = clean1(l.text); });
    pages.push(lines.filter(l => l.text));
  }

  /* 2 ── body font size = most common (by characters) */
  const freq = new Map();
  pages.forEach(pg => pg.forEach(l => { const k = Math.round(l.size * 2) / 2; freq.set(k, (freq.get(k) || 0) + l.text.length); }));
  const body = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
  const bodySize = body ? body[0] : 10;

  /* 3 ── running headers/footers and page numbers: moved to a section at the end, never discarded */
  const norm = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const numOnly = /^[-–—\s]*(\d{1,4}|[ivxlc]{1,6})[-–—\s]*$/i;
  const edge = new Map();
  pages.forEach(pg => { const e = new Set([pg[0], pg[pg.length - 1]].filter(Boolean).map(l => norm(l.text))); e.forEach(k => edge.set(k, (edge.get(k) || 0) + 1)); });
  const furn = [];
  pages.forEach((pg, pi) => {
    for (const l of new Set([pg[0], pg[pg.length - 1]])) {
      if (!l) continue;
      const isNum = numOnly.test(l.text) && l.size <= bodySize * 1.1;
      const repeated = pages.length >= 4 && edge.get(norm(l.text)) >= Math.max(3, pages.length * 0.3);
      if (isNum || repeated) { l.furn = true; furn.push(`p.${pi + 1}: ${l.text}`); }
    }
  });

  /* 3b ── the PDF's own outline: find the line each bookmark points at (by title on the target page, else by position) */
  const OKEY = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const live = pi => pages[pi].filter(l => !l.furn);
  let targets = [];
  try { targets = await pdfOutlineTargets(pdf); } catch { targets = []; }
  const exactAt = [], anchors = [];
  targets.forEach((e, ei) => {
    const tk = OKEY(e.title);
    let ls = live(e.page), hit = null;
    if (tk) {
      let best = null;
      for (let i = 0; i < ls.length; i++) {
        for (let n = 1; n <= 3 && i + n <= ls.length; n++) {           // a title can wrap over up to 3 lines
          const jk = OKEY(ls.slice(i, i + n).map(x => x.text).join(' '));
          if (jk && (jk === tk || (jk.length <= tk.length + 12 && (jk.endsWith(' ' + tk) || jk.startsWith(tk + ' '))))) {
            const d = e.y == null ? i : Math.abs(ls[i].y - e.y);
            if (!best || d < best.d) best = { i, n, d };
            break;
          }
        }
      }
      if (best) hit = { lines: ls.slice(best.i, best.i + best.n), exact: true };
    }
    if (!hit) {                                                          // title not found there: use the position, or the top of the page
      let pi = e.page;
      while (!ls.length && ++pi < pages.length) ls = live(pi);
      if (!ls.length) return;
      let at = ls[0];
      if (e.y != null) { let c = null; for (const l of ls) if (l.y <= e.y + l.size && (!c || l.y > c.y)) c = l; if (c) at = c; }
      hit = { lines: [at], exact: false };
    }
    exactAt[ei] = hit.exact;
    hit.lines.forEach((l, k) => {
      if (k === 0) (l.anchors = l.anchors || []).push(ei); else l.cont = true;
      if (hit.exact) l.head = true;                                      // a matched title is a heading block of its own
    });
  });

  /* 4 ── paragraphs (line gaps), big-font lines become their own heading blocks */
  const out = [], headings = [], hs = new Set();
  let para = '', lastTerminal = false, prevLine = '', prevTab = false;
  const LEAD = /(?:[.·•…]\s*){4,}\s*(?:\d{1,4}|[ivxlc]{1,7})$/i;   // "Title ....... 415": a contents line
  const flush = () => { if (para) out.push(para); para = ''; };
  const big = l => l.size >= bodySize * 1.18 && l.text.length <= 120;
  pages.forEach(pg => {
    const lines = pg.filter(l => !l.furn);
    const gaps = []; for (let i = 1; i < lines.length; i++) { const g = lines[i - 1].y - lines[i].y; if (g > 0 && g < lines[i].size * 3) gaps.push(g); }
    gaps.sort((a, b) => a - b);
    const med = gaps.length ? gaps[gaps.length >> 1] : bodySize * 1.3;
    lines.forEach((l, i) => {
      if (l.anchors) { flush(); l.anchors.forEach(ei => anchors.push({ ei, block: out.length })); }   // an outline entry starts a new block here
      if (big(l) || l.head) {
        const prev = out.length && !para ? out[out.length - 1] : null;
        if (!l.anchors && prev && prev.heading && (l.cont || Math.abs(prev.size - l.size) < 0.6)) { prev.text += '\n' + l.text; prev.hint.text += ' ' + l.text; return; }
        flush();
        const h = { text: l.text, heading: true, size: l.size, hint: { text: l.text, size: l.size } };
        out.push(h);
        if (big(l)) { headings.push(h.hint); hs.add(Math.round(l.size * 2) / 2); }
        lastTerminal = true; return;
      }
      const gap = i > 0 ? lines[i - 1].y - l.y : 0;
      const newPara = !para || (i > 0 && gap > med * 1.45) || (i === 0 && lastTerminal && /^\p{Lu}/u.test(l.text));
      if (newPara) { flush(); para = l.text; }
      else if (/\p{L}-$/u.test(para) && /^\p{Ll}/u.test(l.text)) para = para.slice(0, -1) + l.text;   // re-join words hyphenated at the line end
      else para += (l.tab || prevTab || LEAD.test(l.text) || LEAD.test(prevLine) ? '\n' : ' ') + l.text;
      lastTerminal = /[.!?:;"”’»)]$/.test(l.text); prevLine = l.text; prevTab = !!l.tab;
    });
  });
  flush();
  const sizes = [...hs].sort((a, b) => b - a);
  headings.forEach(h => { h.level = Math.min(3, sizes.indexOf(Math.round(h.size * 2) / 2) + 1); });
  let content = out.map(b => (typeof b === 'string' ? b : b.text)).join('\n\n');
  let at = 0;                                                            // character offset of every block, for the outline
  const blockAt = out.map(b => { const o = at; at += (typeof b === 'string' ? b : b.text).length + 2; return o; });
  const outline = anchors.filter(a => a.block < out.length).map(a => ({
    title: targets[a.ei].title, depth: targets[a.ei].depth, exact: !!exactAt[a.ei], start: blockAt[a.block],
    snippet: (typeof out[a.block] === 'string' ? out[a.block] : out[a.block].text).slice(0, 40),
  }));
  if (furn.length) content += '\n\nPage headers, footers & page numbers\n\n' + furn.join('\n');
  if (content.replace(/\s/g, '').length < 20) throw new Error('this PDF has no selectable text (it may be a scanned image)');
  let info = {};
  try { info = (await pdf.getMetadata()).info || {}; } catch { /* no metadata */ }
  console.info('[Reword] PDF bookmarks:', targets.length, 'found,', outline.length, 'placed in the text');
  return { title: info.Title || '', author: info.Author || '', lang: '', content, headings, outline: outline.length >= 3 ? outline : null, bookmarks: [targets.length, outline.length] };
}

async function docxToText(buf) {
  await needJSZip();
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file('word/document.xml');
  if (!f) throw new Error('this does not look like a .docx file');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const doc = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
  const paras = [], headings = [];
  for (const p of doc.getElementsByTagNameNS(W, 'p')) {
    let t = '';
    for (const n of p.getElementsByTagNameNS('*', '*')) {
      if (n.localName === 't') t += n.textContent;
      else if (n.localName === 'tab') t += ' ';
      else if (n.localName === 'br') t += '\n';
    }
    t = t.trim();
    if (!t) continue;
    const st = p.getElementsByTagNameNS(W, 'pStyle')[0], id = st ? st.getAttributeNS(W, 'val') || st.getAttribute('w:val') || '' : '';
    const m = /^(?:heading|rubrik|überschrift|titre|encabezado|título)\s*(\d)/i.exec(id);
    if (m) headings.push({ text: clean1(t), level: Math.min(3, +m[1]) });
    else if (/^(title|titel|titre|título)$/i.test(id)) headings.push({ text: clean1(t), level: 1 });
    paras.push(t);
  }
  let title = '', author = '';
  try {
    const core = zip.file('docProps/core.xml');
    if (core) { const c = new DOMParser().parseFromString(await core.async('string'), 'application/xml'); title = (c.getElementsByTagNameNS('*', 'title')[0] || {}).textContent || ''; author = (c.getElementsByTagNameNS('*', 'creator')[0] || {}).textContent || ''; }
  } catch { /* no metadata */ }
  return { title, author, lang: '', content: paras.join('\n\n'), headings };
}

async function epubToText(buf) {
  await needJSZip();
  const zip = await JSZip.loadAsync(buf);
  const xml = async p => new DOMParser().parseFromString(await zip.file(p).async('string'), 'application/xml');
  const opfPath = (await xml('META-INF/container.xml')).querySelector('rootfile').getAttribute('full-path');
  const opf = await xml(opfPath);
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifest = {};
  opf.querySelectorAll('manifest > item').forEach(i => { manifest[i.getAttribute('id')] = i.getAttribute('href'); });
  const meta = n => (opf.getElementsByTagNameNS('*', n)[0] || {}).textContent || '';
  const resolve = href => {
    const out = [];
    for (const p of (dir + href.split('#')[0]).split('/')) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
    return decodeURIComponent(out.join('/'));
  };
  const parts = [], headings = [];
  for (const ref of opf.querySelectorAll('spine > itemref')) {
    const href = manifest[ref.getAttribute('idref')];
    const f = href && zip.file(resolve(href));
    if (f) { const x = htmlExtract(await f.async('string')); parts.push(x.text); headings.push(...x.headings); }
  }
  return { title: meta('title'), author: meta('creator'), lang: meta('language').split('-')[0], content: parts.join('\n\n'), headings };
}

function bindLibrary() {
  // language dropdowns
  $$('select[data-langs]').forEach(sel => {
    const mode = sel.dataset.langs;
    if (mode === 'any') sel.append(new Option('Any language', ''));
    if (mode === 'auto') sel.append(new Option('Auto-detect', 'auto'));
    LANGS.forEach(([c, n]) => sel.append(new Option(n, c)));
  });
  $('#addLang').value = 'auto';

  // tabs
  $$('.tabs button').forEach(b => b.onclick = () => {
    $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $$('.tabpane').forEach(p => { p.hidden = p.id !== 'tab-' + b.dataset.tab; });
    if (b.dataset.tab === 'mine') renderMine();
  });

  // my texts: delete
  $('#mineList').addEventListener('click', async e => {
    if (!e.target.matches('[data-del]')) return;
    const item = e.target.closest('.item');
    if (!confirm(`Delete “${$('h3', item).textContent}”? Words you saved from it stay in your vocabulary.`)) return;
    const id = item.dataset.id;
    await DB.del('texts', id); await DB.del('bodies', id);
    if (LS.get('reword.last', null) === id) LS.set('reword.last', null);
    renderMine();
  });

  // empty library: fetch a random Wikipedia article
  $('#mineList').addEventListener('click', async e => {
    const b = e.target.closest('#randomStart');
    if (!b) return;
    b.disabled = true; b.textContent = 'Finding an article…';
    try { await addRandomArticle(); renderMine(); }
    catch (err) { toast(`Could not fetch an article: ${err.message}. Check your connection and try again.`, 6000); b.disabled = false; b.textContent = 'Read a random Wikipedia article'; }
  });

  // search forms
  $('#tab-gutenberg form').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target), q = f.get('q').trim(), l = f.get('lang');
    const url = `https://gutendex.com/books/?${q ? 'search=' + enc(q) : ''}${l ? '&languages=' + l : ''}`;
    runSearch($('#res-gutenberg'), () => gutSearch(url), e.submitter);
  };
  $('#gutMore').onclick = async e => {
    e.target.disabled = true;
    try { renderResults($('#res-gutenberg'), await gutSearch(lib.next), true); } catch (err) { toast('Could not load more: ' + err.message); }
    e.target.disabled = false;
  };
  $('#tab-wiki input[name=q]').placeholder = 'Search, or paste a Wikipedia / Wikisource link';
  $('#tab-wiki form').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (!f.get('q').trim()) return wikiRandomGo();
    const wu = parseWikiUrl(f.get('q'));
    if (wu) {                                           // a pasted article link: open that article directly
      return runSearch($('#res-wiki'), async () => [{
        title: wu.title, meta: `${wu.host}.${wu.project}.org`, snippet: 'Article from the link you pasted',
        load: async () => { const t = await wikiLoad(wu.title, wu.project, wu.host); if (wu.host === 'simple') t.lang = 'en'; return t; },
      }], e.submitter);
    }
    runSearch($('#res-wiki'), () => wikiSearch(f.get('q').trim(), f.get('project'), f.get('lang')), e.submitter);
  };
  const wikiRandomGo = () => {
    const f = new FormData($('#tab-wiki form'));
    runSearch($('#res-wiki'), () => wikiRandom(f.get('project'), f.get('lang')), $('#wikiRandom'));
  };
  $('#wikiRandom').onclick = wikiRandomGo;
  $('#tab-poetry form').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    runSearch($('#res-poetry'), () => poemSearch(f.get('q').trim(), f.get('by')), e.submitter);
  };

  // open a remote result
  $$('#tab-gutenberg, #tab-wiki, #tab-poetry').forEach(pane => pane.addEventListener('click', async e => {
    const btn = e.target.closest('[data-go]');
    if (!btn) return;
    const item = btn.closest('.list')._items[+btn.dataset.i];
    const label = btn.textContent;
    $$('button', btn.parentElement).forEach(b => { b.disabled = true; });
    btn.textContent = 'Loading…';
    try {
      const meta = await addText(await item.load());
      location.hash = `#/${btn.dataset.go === 'read' ? 'read' : 'type'}/${enc(meta.id)}`;
    } catch (err) {
      toast(`Could not load that text: ${err.message}. ${item.meta && /gutenberg|downloads/i.test(item.meta) ? 'You can download the .txt from gutenberg.org and upload it under “Add your own”.' : ''}`, 7000);
    } finally {
      btn.textContent = label;
      $$('button', btn.parentElement).forEach(b => { b.disabled = false; });
    }
  }));

  // add your own: extract → analyse → preview/confirm → save
  let pending = {}, prep = null, startTouched = false;
  $('#addFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const ext = f.name.split('.').pop().toLowerCase();
      let text = '', info = {};
      if (ext === 'pdf') info = await pdfToText(await f.arrayBuffer(), (p, n) => toast(`Reading PDF… page ${p} of ${n}`, 60000));
      else if (ext === 'epub') info = await epubToText(await f.arrayBuffer());
      else if (ext === 'docx') info = await docxToText(await f.arrayBuffer());
      else if (['html', 'htm', 'xhtml'].includes(ext)) { const x = htmlExtract(await f.text()); info = { content: x.text, headings: x.headings, title: x.title }; }
      else info = { content: await f.text() };
      text = info.content;
      $('#toast').hidden = true;
      pending = { author: info.author || '', headings: info.headings || [], outline: info.outline || null, pdf: ext === 'pdf', bm: info.bookmarks || [0, 0] };
      $('#addText').value = text;
      $('#addTitle').value = info.title || f.name.replace(/\.[^.]+$/, '');
      $('#addLang').value = info.lang && LANGS.some(l => l[0] === info.lang) ? info.lang : 'auto';
      $('#addPreserve').checked = false;
    } catch (err) { $('#toast').hidden = true; toast('Could not read that file: ' + err.message, 6000); }
  };
  $('#addText').addEventListener('input', () => { pending.headings = []; pending.outline = null; });   // hints no longer match edited text

  const kindOpts = Object.entries(KIND_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  function ipRender() {
    const m = prep.meta, secs = m.sections, conf = m.struct.confidence;
    const pill = $('#ipConf');
    pill.textContent = { high: 'Structure: clear', medium: 'Structure: fairly clear', low: 'Structure: uncertain', none: 'No structure found' }[conf];
    pill.className = 'pill ' + conf;
    const counts = { front: 0, main: 0, back: 0, other: 0 };
    secs.forEach(s => counts[s.kind]++);
    $('#ipNote').textContent = (m.struct.dominant === 'outline' ? 'The parts below come from the PDF’s own outline (its bookmarks). '
      : pending.pdf ? (pending.bm && pending.bm[0] ? `This PDF has ${pending.bm[0]} bookmarks, but only ${pending.bm[1]} could be placed in the text, so the parts were guessed from the headings instead. ` : 'This PDF has no outline (bookmarks), so the parts were guessed from the headings. ') : '') + (conf === 'low' || conf === 'none'
      ? 'I am not sure how this document is organised, so nothing is skipped by default. Check the list, adjust anything that looks wrong, and choose where to start.'
      : `${secs.length} parts found: ${counts.main} main, ${counts.front} front matter, ${counts.back} back matter${counts.other ? ', ' + counts.other + ' other' : ''}. ` +
        'Nothing is deleted — front and back matter stay available under “Parts” while you read.' + (conf === 'medium' ? ' Please double-check the list.' : ''));
    const sel = $('#ipStart');
    sel.replaceChildren(new Option('Beginning of the document (nothing skipped)', '-1'),
      ...secs.map((s, i) => new Option(`${' '.repeat(s.level - 1)}${s.title.slice(0, 70)} — ${KIND_LABEL[s.kind]}`, String(i))));
    const cur = secs.findIndex(s => s.tok === m.struct.startTok && m.struct.startTok > 0);
    sel.value = String(cur);
    $('#ipList').innerHTML = secs.map((s, i) => `<div class="iprow kind-${s.kind}${s.uncertain ? ' unsure' : ''}" style="--lvl:${s.level - 1}">
      <select data-i="${i}" aria-label="Type of part">${kindOpts}</select>
      <span class="iptitle" dir="auto">${esc(s.title.slice(0, 90))}${s.uncertain ? ' <em title="Not sure about this one">?</em>' : ''}</span>
      <span class="muted">${Math.round(s.tok / m.words * 100)}%</span></div>`).join('');
    $$('#ipList select').forEach(sl => { sl.value = secs[+sl.dataset.i].kind; });
  }
  const ipDefaultStart = () => (prep.meta.sections.some(s => s.kind === 'main') ? firstMainTok(prep.meta.sections) : 0);
  $('#ipList').addEventListener('change', e => {
    const i = +e.target.dataset.i;
    prep.meta.sections[i].kind = e.target.value;
    e.target.closest('.iprow').className = e.target.closest('.iprow').className.replace(/kind-\w+/, 'kind-' + e.target.value);
    if (!startTouched) { prep.meta.struct.startTok = ipDefaultStart(); ipRender(); }
  });
  $('#ipStart').onchange = e => {
    startTouched = true;
    const i = +e.target.value;
    prep.meta.struct.startTok = i < 0 ? 0 : prep.meta.sections[i].tok;
  };
  $('#ipWhole').onclick = () => { startTouched = true; prep.meta.struct.startTok = 0; $('#ipStart').value = '-1'; ipSave(); };
  $('#ipCancel').onclick = () => { $('#importPreview').hidden = true; $('#addForm').hidden = false; prep = null; };
  async function ipSave() {
    try {
      const meta = await saveText(prep);
      const to = meta.struct.startTok > 0 ? ` Starting at “${(meta.sections.find(s => s.tok === meta.struct.startTok) || {}).title || 'main content'}” — everything else is under “Parts”.` : '';
      $('#importPreview').hidden = true; $('#addForm').hidden = false; $('#addForm').reset(); $('#addLang').value = 'auto';
      pending = {}; prep = null;
      toast(`Saved “${meta.title}” (${langName(meta.lang)}, ${meta.words.toLocaleString()} words).${to}`, 6000);
      $('.tabs button[data-tab="mine"]').click();
    } catch (err) { toast('Could not save: ' + err.message); }
  }
  $('#ipSave').onclick = ipSave;
  $('#addForm').onsubmit = async e => {
    e.preventDefault();
    const content = $('#addText').value;
    if (!content.trim()) return toast('Add a file or paste some text first.');
    try {
      await new Promise(r => setTimeout(r, 0));                 // let the button repaint before the (sync) analysis
      prep = prepareText({
        id: 'my-' + Date.now().toString(36), title: $('#addTitle').value.trim() || 'Untitled', author: pending.author, headings: pending.headings, outline: pending.outline,
        lang: $('#addLang').value, kind: 'text', source: 'upload', content, preserve: $('#addPreserve').checked,
      });
      startTouched = false;
      if (prep.meta.struct.confidence === 'none') return ipSave();   // no headings at all: nothing to confirm
      $('#addForm').hidden = true; $('#importPreview').hidden = false;
      ipRender();
      $('#importPreview').scrollIntoView({ block: 'start' });
    } catch (err) { toast(err.message); }
  };
}

/* ───────────────────────── vocabulary page ───────────────────────── */
async function refreshVocabCount() {
  const n = await DB.count('vocab');
  const b = $('#vocabCount'); b.textContent = n; b.hidden = !n;
}

async function renderVocab() {
  const all = await DB.all('vocab');
  refreshVocabCount();
  const langSel = $('#vLang'), keep = langSel.value;
  const langs = [...new Set(all.map(v => v.lang))].sort();
  langSel.replaceChildren(new Option('All languages', ''), ...langs.map(l => new Option(langName(l), l)));
  langSel.value = langs.includes(keep) ? keep : '';

  const q = $('#vSearch').value.trim().toLowerCase();
  let items = all.filter(v => (!langSel.value || v.lang === langSel.value) &&
    (!q || [v.term, v.note, v.context, JSON.stringify(v.defs)].join(' ').toLowerCase().includes(q)));
  items.sort($('#vSort').value === 'az' ? (a, b) => a.term.localeCompare(b.term) : (a, b) => b.added - a.added);
  $('#vInfo').textContent = all.length ? `${items.length} of ${all.length} saved` : '';

  $('#vList').innerHTML = items.length ? items.map(v => {
    const defs = (v.defs || []).map(d => `<div><em>${esc(d.pos || '')}</em>${esc(d.defs.slice(0, 2).join('; '))}</div>`).join('');
    const src = v.textId ? `from <a href="#/read/${enc(v.textId)}${v.at != null ? '?at=' + v.at : ''}">${esc(v.textTitle || 'text')}</a> · ` : '';
    return `<article class="vcard" data-id="${esc(v.id)}">
      <header><h3 dir="auto">${esc(v.term)}</h3><span class="lang">${esc(v.lang)}</span>
        <button class="icon" data-act="say" title="Pronounce">🔊</button><button class="icon" data-act="del" title="Remove">🗑</button></header>
      <div class="defs">${defs || '<span class="muted">No definition saved.</span>'}</div>
      ${v.context ? `<p class="ctx" dir="auto">${esc(v.context)}</p>` : ''}
      <textarea rows="2" placeholder="Add a note…" dir="auto">${esc(v.note || '')}</textarea>
      <footer>${src}${new Date(v.added).toLocaleDateString()}</footer></article>`;
  }).join('') : `<p class="muted empty">${all.length ? 'No matches.' : 'Select any word or phrase while speed-reading or typing, then press “Add to vocabulary”.'}</p>`;
}

function download(name, data, type) {
  const a = el('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Imported files are untrusted: keep only known fields, with the expected types. */
function cleanWord(v) {
  if (!v || !v.id || !v.term) return null;
  const str = x => (typeof x === 'string' ? x : '');
  const num = (x, d) => (Number.isFinite(x) ? x : d);
  return {
    id: String(v.id), term: String(v.term), lang: str(v.lang) || 'und', note: str(v.note), context: str(v.context),
    defs: (Array.isArray(v.defs) ? v.defs : []).filter(d => d && Array.isArray(d.defs)).map(d => ({ pos: str(d.pos), defs: d.defs.map(String) })),
    textId: str(v.textId), textTitle: str(v.textTitle), at: num(v.at, null),
    added: num(v.added, Date.now()), updated: num(v.updated, Date.now()),
  };
}

function bindVocab() {
  ['#vSearch', '#vLang', '#vSort'].forEach(s => $(s).addEventListener('input', renderVocab));
  $('#vList').addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const card = btn.closest('.vcard'), id = card.dataset.id;
    if (btn.dataset.act === 'del') {
      if (!confirm('Remove this word from your vocabulary?')) return;
      await DB.del('vocab', id); renderVocab();
    } else { const v = await DB.get('vocab', id); speak(v.term, v.lang); }
  });
  $('#vList').addEventListener('change', async e => {
    if (!e.target.matches('textarea')) return;
    const v = await DB.get('vocab', e.target.closest('.vcard').dataset.id);
    if (v) { v.note = e.target.value.trim(); v.updated = Date.now(); await DB.put('vocab', v); }
  });
  $('#vExportJson').onclick = async () => download('reword-vocabulary.json', JSON.stringify(await DB.all('vocab'), null, 2), 'application/json');
  $('#vExportCsv').onclick = async () => {
    const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
    const rows = (await DB.all('vocab')).map(v => [v.term, v.lang,
      (v.defs || []).map(d => (d.pos ? d.pos + ': ' : '') + d.defs.slice(0, 2).join('; ')).join(' | '), v.note, v.context, v.textTitle].map(q).join(','));
    download('reword-vocabulary.csv', '\uFEFF' + ['term,language,definition,note,context,source', ...rows].join('\n'), 'text/csv;charset=utf-8');
  };
  $('#vImport').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const arr = JSON.parse(await f.text());
      if (!Array.isArray(arr)) throw new Error('expected a list of words');
      let n = 0;
      for (const v of arr) { const w = cleanWord(v); if (w) { await DB.put('vocab', w); n++; } }
      toast(`Imported ${n} words.`); renderVocab();
    } catch (err) { toast('Import failed: ' + err.message); }
    e.target.value = '';
  };
}

/* ───────────────────────── parts of the text (chapters, front/back matter) ───────────────────────── */
const sessionNow = () => (current === 'read' ? R : Z);
const secAt = (secs, tok) => {                       // index of the section containing token `tok`
  let lo = 0, hi = secs.length - 1, r = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (secs[m].tok <= tok) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
};
function updateSecLabel(S, el_) {
  const secs = (S.text && S.text.sections) || [];
  if (secs.length < 2) { el_.hidden = true; return; }
  const s = secs[secAt(secs, Math.min(S.idx, S.tokens.length - 1))];
  const txt = `${KIND_LABEL[s.kind]} · ${s.title.slice(0, 80)}`;
  if (el_.textContent !== txt) el_.textContent = txt;
  el_.hidden = false;
}
let partsFilter = 'all', partsOpen = new Set(), partsOpenFor = null;
function partsParents(secs) {                      // parent of every section, worked out from the levels
  const parent = [], stack = [];
  secs.forEach((s, i) => {
    while (stack.length && secs[stack[stack.length - 1]].level >= s.level) stack.pop();
    parent[i] = stack.length ? stack[stack.length - 1] : -1; stack.push(i);
  });
  return parent;
}
function renderParts(keepScroll) {
  const S = sessionNow(), secs = S.text.sections || [], here = secAt(secs, Math.min(S.idx, S.tokens.length - 1));
  const n = S.tokens.length, conf = (S.text.struct || {}).confidence, parent = partsParents(secs);
  $('#partsNote').textContent = secs.length < 2
    ? 'No separate parts were detected in this text.'
    : conf === 'low' || conf === 'none' ? 'The structure of this text is uncertain — treat these parts as suggestions.' : `${secs.length} parts. Pick one to jump straight to it.`;
  $$('#partsFilter button').forEach(b => b.classList.toggle('on', b.dataset.f === partsFilter));
  const vis = i => {
    if (partsFilter !== 'all') return secs[i].kind === partsFilter || i === here;
    for (let p = parent[i]; p >= 0; p = parent[p]) if (!partsOpen.has(p)) return false;
    return true;
  };
  $('#partsList').innerHTML = secs.map((s, i) => !vis(i) ? '' : `<li class="prow" style="--lvl:${s.level - 1}">
    ${partsFilter === 'all' && secs[i + 1] && secs[i + 1].level > s.level
      ? `<button class="twisty${partsOpen.has(i) ? ' open' : ''}" data-toggle="${i}" aria-expanded="${partsOpen.has(i)}" aria-label="Show or hide the parts inside">›</button>` : '<span class="twisty"></span>'}
    <button class="part kind-${s.kind}${i === here ? ' now' : ''}" data-tok="${s.tok}">
      <span dir="auto">${esc(s.title.slice(0, 90))}</span><small>${KIND_LABEL[s.kind]} · ${Math.round(s.tok / n * 100)}%</small></button></li>`).join('');
  if (!keepScroll) { const cur = $('#partsList .now'); if (cur) cur.scrollIntoView({ block: 'center' }); }
}
function openParts() {
  const S = sessionNow(); if (!S.text) return;
  const secs = S.text.sections || [];
  if (partsOpenFor !== S.text) { partsOpen.clear(); partsOpenFor = S.text; }
  const parent = partsParents(secs);                          // open the path down to where you are reading
  if (secs.length) for (let p = parent[secAt(secs, Math.min(S.idx, S.tokens.length - 1))]; p >= 0; p = parent[p]) partsOpen.add(p);
  $('#parts').hidden = false; renderParts();
}
function closeParts() { $('#parts').hidden = true; }
function jumpTok(tok) {
  closeParts();
  tok = clamp(tok, 0, sessionNow().tokens.length - 1);
  if (current === 'read') {
    if (R.mode === 'read') {
      R.idx = tok; rInfo(); updateSecLabel(R, $('#rSec')); scheduleSave(R, 'read');
      rvScrollTo(tok, 0.2, true);
      $('#rText').focus({ preventScroll: true });
      return;
    }
    rPause(); rShow(tok); $('#rText').focus({ preventScroll: true });
  }
  else { zSetPos(Z.offs[tok]); $('#zInput').focus({ preventScroll: true }); }
}
function jumpSection(dir) {
  const S = sessionNow(), secs = S.text.sections || [];
  if (!secs.length) return;
  const i = secAt(secs, S.idx);
  if (dir < 0 && S.idx > secs[i].tok + 2) return jumpTok(secs[i].tok);   // first go to the start of this part
  const j = i + dir;
  if (j >= 0 && j < secs.length) jumpTok(secs[j].tok);
}
function bindParts() {
  ['r', 'z'].forEach(k => {
    $(`#${k}Parts`).onclick = () => (($('#parts').hidden) ? openParts() : closeParts());
    $(`#${k}PrevSec`).onclick = () => jumpSection(-1);
    $(`#${k}NextSec`).onclick = () => jumpSection(1);
  });
  $('#partsClose').onclick = closeParts;
  $('#partsWhole').onclick = () => jumpTok(0);
  $('#partsList').addEventListener('click', e => {
    const t = e.target.closest('[data-toggle]');
    if (t) { const i = +t.dataset.toggle; partsOpen.has(i) ? partsOpen.delete(i) : partsOpen.add(i); renderParts(true); return; }
    const b = e.target.closest('[data-tok]'); if (b) jumpTok(+b.dataset.tok);
  });
  $('#partsFilter').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { partsFilter = b.dataset.f; renderParts(); } });
}

/* ───────────────────────── settings, keyboard, init ───────────────────────── */
function bindSettings() {
  const settingsPanel = $('.settings');
  document.addEventListener('click', e => {
    if (!settingsPanel.contains(e.target)) settingsPanel.open = false;
  });
  $('#setTheme').value = settings.theme; $('#setFont').value = settings.font; $('#setSize').value = settings.size;
  $('#setPaperDark').value = settings.paperDarkness;
  const sizeLabel = () => { $('#setSizeVal').textContent = settings.size + 'px'; };
  const paperDarkLabel = () => { $('#setPaperDarkVal').textContent = settings.paperDarkness + '%'; };
  sizeLabel();
  paperDarkLabel();
  $('#setTheme').onchange = e => {
    const theme = e.target.value;
    if (theme === 'paper') {
      if (settings.theme !== 'paper') settings.paperTheme = settings.theme;
    } else settings.paperTheme = theme;
    settings.theme = theme; applySettings(); saveSettings();
  };
  $('#setFont').onchange = e => { settings.font = e.target.value; applySettings(); saveSettings(); };
  $('#setSize').oninput = e => { settings.size = +e.target.value; applySettings(); saveSettings(); sizeLabel(); };
  $('#setPaperDark').oninput = e => {
    settings.paperDarkness = +e.target.value;
    applySettings(); saveSettings(); paperDarkLabel();
  };
}

function bindGlobal() {
  document.addEventListener('mousedown', e => {
    mouseDown = true;
    if (!$('#pop').hidden && !$('#pop').contains(e.target)) closePop();
  });
  document.addEventListener('mouseup', () => { mouseDown = false; setTimeout(checkSelection, 10); });
  document.addEventListener('selectionchange', () => {   // also catches touch selection on phones
    clearTimeout(selTimer);
    selTimer = setTimeout(() => { if (!mouseDown) checkSelection(); }, 450);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closePop(); closeParts(); return; }
    if (current !== 'read') return;
    if (R.mode === 'read') return;                    // pure read: keys belong to the browser (scroll, find…)
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A|SUMMARY)$/.test(e.target.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (R.mode === 'rsvp') {
      switch (e.key) {
        case ' ': e.preventDefault(); RSVP.playing ? rsvpPause() : rsvpPlay(); break;
        case 'ArrowLeft': e.preventDefault(); rsvpPause(); R.idx = clamp(R.idx - 10, 0, R.tokens.length - 1); rsvpRender(); break;
        case 'ArrowRight': e.preventDefault(); rsvpPause(); R.idx = clamp(R.idx + 10, 0, R.tokens.length - 1); rsvpRender(); break;
        case 'ArrowUp': e.preventDefault(); setWpm(settings.wpm + 25); rsvpRender(); break;
        case 'ArrowDown': e.preventDefault(); setWpm(settings.wpm - 25); rsvpRender(); break;
      }
      return;
    }
    switch (e.key) {
      case ' ': e.preventDefault(); R.playing ? rPause() : rPlay(); break;
      case 'ArrowLeft': e.preventDefault(); rShow(R.idx - 10); break;
      case 'ArrowRight': e.preventDefault(); rShow(R.idx + 10); break;
      case 'ArrowUp': e.preventDefault(); setWpm(settings.wpm + 25); break;
      case 'ArrowDown': e.preventDefault(); setWpm(settings.wpm - 25); break;
      case 'd': case 'D':
        if (R.cur) { e.preventDefault(); openDefine({ term: core(R.tokens[R.idx].t), rect: R.cur.getBoundingClientRect(), i0: R.idx, i1: R.idx }); }
        break;
    }
  });
  window.addEventListener('beforeunload', () => { if (current === 'read') scheduleSave(R, 'read', true); if (current === 'type') scheduleSave(Z, 'zen', true); });
  window.addEventListener('popstate', e => rSetFullscreen(!!(e.state && e.state.rewordReaderFullscreen)));
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', () => { if (current === 'type' && mobileLayout.matches) route(); });
}

const NEED = ['normalizeText', 'tokenize', 'detectLang', 'stripGutenberg', 'core', 'esc', 'isRTL', 'pauseFactor', 'makeNorm', 'fmtTime', 'analyzeStructure'];
const absent = NEED.filter(n => { try { return typeof eval(n) === 'undefined'; } catch { return true; } });
if (absent.length) console.error('Missing helper functions:', absent.join(', '), '— util.js / structure.js are not loaded or are outdated');
/* start-up: one broken piece (e.g. an out-of-date index.html) must never take the whole site down */
const missing = [];
for (const [name, fn] of [['settings', bindSettings], ['library', bindLibrary], ['reader', bindReader], ['typing', bindZen], ['vocabulary', bindVocab], ['parts', bindParts], ['keys', bindGlobal]]) {
  try { fn(); } catch (e) { missing.push(name); console.error('init failed:', name, e); }
}
try { applySettings(); refreshVocabCount(); } catch (e) { console.error(e); }
seedLibrary();
route();
if (absent.length) toast('util.js or structure.js did not load properly (missing: ' + absent.join(', ') + '). Re-copy both files next to index.html and hard-refresh (Ctrl+Shift+R).', 20000);
else if (missing.length) toast('Some parts failed to start (' + missing.join(', ') + '). Make sure index.html, style.css, util.js, structure.js and app.js are all the latest versions, then hard-refresh (Ctrl+Shift+R).', 15000);
