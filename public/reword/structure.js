'use strict';
/* Document structure analysis (pure functions, no DOM; unit-testable in Node).
 *
 * analyzeStructure(text, { headings, lang }) → { sections, startOffset, confidence, dominant }
 *   text      cleaned text where blank lines separate paragraphs (single line breaks still present)
 *   headings  optional hints from the file format: [{ text, level }]  (PDF font sizes, HTML <h1>…, Word styles)
 *   sections  [{ id, title, kind: 'front'|'main'|'back'|'other', level, start, uncertain? }]  (start = character offset)
 * Nothing is ever removed: sections only describe ranges of the same text.
 */
(function (root) {
  const NUMW = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
    ett: 1, två: 2, tre: 3, fyra: 4, fem: 5, sex: 6, sju: 7, åtta: 8, nio: 9, tio: 10, första: 1, andra: 2, tredje: 3, fjärde: 4, femte: 5,
    uno: 1, dos: 2, tres: 3, un: 1, deux: 2, trois: 3, eins: 1, zwei: 2, drei: 3,
  };
  const ROMAN_OK = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
  const romanToInt = s => {
    const v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    s = s.toUpperCase(); let n = 0;
    for (let i = 0; i < s.length; i++) { const a = v[s[i]], b = v[s[i + 1]] || 0; n += a < b ? -a : a; }
    return n;
  };
  const toNum = s => {
    s = s.toLowerCase();
    if (/^\d+$/.test(s)) return +s;
    if (NUMW[s] != null) return NUMW[s];
    if (/^[ivxlcdm]+$/.test(s) && ROMAN_OK.test(s)) return romanToInt(s);
    return null;
  };
  const cnDigits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const cnToInt = s => {
    if (/^[0-9０-９]+$/.test(s)) return +s.replace(/[０-９]/g, c => c.charCodeAt(0) - 0xFF10);
    let n = 0, cur = 0;
    for (const ch of s) {
      if (ch in cnDigits) cur = cnDigits[ch];
      else if (ch === '十') { n += (cur || 1) * 10; cur = 0; }
      else if (ch === '百') { n += (cur || 1) * 100; cur = 0; }
    }
    return n + cur || null;
  };

  const FAM_OF = {
    chapter: 'chapter', chap: 'chapter', kapitel: 'chapter', 'capítulo': 'chapter', capitulo: 'chapter', chapitre: 'chapter', capitolo: 'chapter', hoofdstuk: 'chapter', 'глава': 'chapter',
    part: 'part', parte: 'part', partie: 'part', teil: 'part', del: 'part', 'часть': 'part',
    book: 'book', libro: 'book', livre: 'book', buch: 'book', bok: 'book',
    volume: 'volume', vol: 'volume',
    unit: 'unit', module: 'unit', enhet: 'unit',
    lesson: 'lesson', 'lección': 'lesson', leccion: 'lesson', 'leçon': 'lesson', lecon: 'lesson', lektion: 'lesson', 'урок': 'lesson',
    section: 'section', 'sección': 'section', seccion: 'section', abschnitt: 'section', avsnitt: 'section', 'раздел': 'section',
    act: 'act', scene: 'scene', canto: 'canto', stave: 'stave', episode: 'episode', week: 'week', day: 'day', topic: 'topic', story: 'story', letter: 'letter',
  };
  const RANK = { volume: 0, book: 0, part: 0, act: 0, unit: 1, chapter: 1, canto: 1, stave: 1, episode: 1, story: 1, letter: 1, week: 1, day: 1, lesson: 2, section: 2, scene: 2, topic: 2 };
  const KW_RE = new RegExp('^(' + Object.keys(FAM_OF).join('|') + ')\\.?\\s+(\\d{1,4}|[ivxlcdm]{1,8}|' + Object.keys(NUMW).join('|') + ')(?![\\p{L}\\p{N}])(.*)$', 'iu');
  const AR_RE = /^(الفصل|الباب|الجزء|القسم|الوحدة|الدرس|الكتاب)\s+(\S+)(.*)$/u;
  const AR_FAM = { 'الفصل': 'chapter', 'الباب': 'chapter', 'الجزء': 'part', 'القسم': 'section', 'الوحدة': 'unit', 'الدرس': 'lesson', 'الكتاب': 'book' };
  const CJK_RE = /^第\s*([0-9０-９一二三四五六七八九十百千零〇两]+)\s*(章|节|節|回|卷|部|篇|课|課|单元|單元)(.*)$/u;
  const CJK_FAM = { '章': 'chapter', '回': 'chapter', '卷': 'part', '部': 'part', '篇': 'part', '节': 'section', '節': 'section', '课': 'lesson', '課': 'lesson', '单元': 'unit', '單元': 'unit' };

  // Named sections: what each heading means.
  const NAMED = {};
  const reg = (kind, list) => list.forEach(n => { NAMED[n] = kind; });
  reg('toc', ['contents', 'table of contents', 'list of figures', 'list of tables', 'list of illustrations', 'innehåll', 'innehållsförteckning', 'sommaire',
    'table des matières', 'inhalt', 'inhaltsverzeichnis', 'المحتويات', 'الفهرس', 'índice general']);
  reg('front', ['preface', 'foreword', 'dedication', 'epigraph', 'title page', 'copyright', 'copyright page', 'praise for', 'also by', 'about this book',
    'note to the reader', 'a note on the text', 'list of abbreviations', 'abbreviations', 'förord', 'tillägnan', 'préface', 'avant-propos', 'vorwort',
    'الإهداء', 'تقديم']);
  reg('back', ['appendix', 'appendices', 'glossary', 'bibliography', 'references', 'works cited', 'reference list', 'index', 'endnotes', 'notes', 'footnotes',
    'further reading', 'about the author', 'about the authors', 'colophon', 'credits', 'answers', 'answer key', 'solutions', 'sources', 'afterword',
    'bilaga', 'bilagor', 'ordlista', 'litteraturförteckning', 'referenser', 'källor', 'register', 'efterord', 'noter', 'om författaren',
    'annexe', 'annexes', 'glossaire', 'bibliographie', 'postface', 'anhang', 'glossar', 'literaturverzeichnis', 'nachwort', 'quellen',
    'apéndice', 'glosario', 'bibliografía', 'المراجع', 'المصادر', 'قائمة المراجع', 'ملحق', 'الملاحق', 'الحواشي', 'عن المؤلف', 'المسرد']);
  reg('pos', ['acknowledgments', 'acknowledgements', 'acknowledgment', 'acknowledgement', 'author\'s note', 'author’s note', 'tack', 'danksagung',
    'remerciements', 'agradecimientos', 'شكر وتقدير', 'شكر']);
  reg('main', ['introduction', 'prologue', 'epilogue', 'conclusion', 'conclusions', 'abstract', 'summary', 'overview', 'inledning', 'prolog', 'epilog',
    'avslutning', 'sammanfattning', 'einleitung', 'introducción', 'introduccion', 'مقدمة', 'المقدمة', 'خاتمة', 'الخاتمة']);
  const PREFIXABLE = ['appendix', 'bilaga', 'annexe', 'anhang', 'apéndice', 'ملحق'];
  const FURN_RE = /^page headers, footers/i;

  const clean = s => s.replace(/\s+/g, ' ').trim();
  const hKey = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const nameKey = s => s.toLowerCase().replace(/^#+\s*/, '').replace(/^(\d+(\.\d+)*|[ivxlc]+)[.)]?\s+/i, '')
    .replace(/[:.—–-]+$/, '').replace(/\s+/g, ' ').trim();
  function namedKind(h) {
    if (FURN_RE.test(h)) return 'furn';
    const k = nameKey(h);
    if (NAMED[k]) return NAMED[k];
    for (const p of PREFIXABLE) if (k.startsWith(p + ' ') && k.length <= p.length + 40) return 'back';
    return null;
  }

  function kwMatch(h) {
    if (h.length > 140) return null;
    let fam, tok, rest, val = null, m;
    if ((m = KW_RE.exec(h))) {
      fam = FAM_OF[m[1].toLowerCase()]; tok = m[2]; rest = m[3];
      val = toNum(tok); if (val == null) return null;
    } else if ((m = AR_RE.exec(h))) {
      fam = AR_FAM[m[1]]; tok = m[2]; rest = m[3];
      val = parseInt(tok.replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x0660), 10); if (isNaN(val)) val = null;
    } else if ((m = CJK_RE.exec(h))) {
      fam = CJK_FAM[m[2]]; val = cnToInt(m[1]); rest = m[3];
    } else return null;
    const r = rest.replace(/^[\s.:\-–—)]+/, '');
    if (/^\p{Ll}/u.test(r)) return null;                    // "Chapter 3 describes…" is a sentence, not a heading
    const keys = val != null ? [fam + ':' + val].concat(fam === 'chapter' ? ['n:' + val] : []) : [hKey(h)];
    return { type: 'kw', score: 10, fam, value: val, rest: r, title: clean(h), keys };
  }
  const mdMatch = h => {
    const m = /^(#{1,6})\s+(.+)$/.exec(h);
    return m ? { type: 'md', score: 10, level: m[1].length, title: clean(m[2]), keys: [hKey(m[2])] } : null;
  };
  const seqRatio = vals => {
    const v = vals.filter(x => x != null);
    if (v.length < 2) return 0;
    let ok = 0;
    for (let i = 1; i < v.length; i++) if (v[i] === v[i - 1] + 1) ok++;
    return ok / (v.length - 1);
  };

  function analyzeBase(text, opts) {
    opts = opts || {};
    const len = text.length;
    const hints = new Map();
    for (const h of opts.headings || []) { const k = hKey(h.text); if (k) hints.set(k, h.level || 1); }

    /* 1 ── blocks (paragraphs) with offsets */
    const blocks = [];
    const addBlock = (a, b) => {
      const raw = text.slice(a, b), t = raw.trim();
      if (!t) return;
      const lead = raw.length - raw.trimStart().length;
      blocks.push({ start: a + lead, end: a + lead + t.length, text: t, lines: t.split('\n').map(l => l.trim()).filter(Boolean) });
    };
    const re = /\n[ \t]*\n/g;
    let last = 0, m;
    while ((m = re.exec(text))) { addBlock(last, m.index); last = m.index + m[0].length; }
    addBlock(last, len);

    /* 2 ── heading candidates */
    function testHeading(h, single, bi) {
      let r = mdMatch(h);
      if (r) return r;
      const hk = hKey(h);
      if ((r = kwMatch(h))) return r;
      if (hints.has(hk)) return { type: 'hint', score: 8, level: hints.get(hk), title: clean(h), keys: [hk] };
      if (h.length <= 70) {
        const nk = namedKind(h);
        if (nk) return { type: 'named', named: nk, score: 9, level: 1, title: clean(h), keys: [hk] };
      }
      if (!single) return null;
      let mm;
      if ((mm = /^(\d{1,3}(?:\.\d{1,3}){0,3})[.)]?\s+(\S.{0,88})$/.exec(h)) && !/[.,;:!?]$/.test(h) && /^[\p{Lu}\p{Lo}\d"“'‘(]/u.test(mm[2]) && h.split(' ').length <= 13) {
        return { type: 'num', score: 6, level: mm[1].split('.').length, value: +mm[1].split('.')[0], dotted: mm[1].includes('.'), title: clean(h), keys: ['n:' + mm[1]] };
      }
      if ((mm = /^([IVXLCDM]{1,7})[.)]\s+(\S.{0,78})$/.exec(h)) && ROMAN_OK.test(mm[1]) && !/[.,;:!?]$/.test(h) && /^[\p{Lu}\p{Lo}"“'‘(]/u.test(mm[2])) {
        const v = romanToInt(mm[1]);
        return { type: 'roman', score: 5, level: 1, value: v, title: clean(h), keys: ['n:' + v] };
      }
      if ((mm = /^(?:(\d{1,3})|([IVXLCDM]{1,7}))\.?$/.exec(h)) && (mm[1] || ROMAN_OK.test(mm[2]))) {
        const v = mm[1] ? +mm[1] : romanToInt(mm[2]);
        return { type: 'bare', score: 5, level: 1, value: v, title: clean(h), keys: ['n:' + v] };
      }
      const letters = h.match(/\p{L}/gu) || [], upper = h.match(/\p{Lu}/gu) || [];
      if (letters.length >= 3 && upper.length / letters.length >= 0.8 && h.length <= 70 && h.split(' ').length <= 10 && !/[.,;]$/.test(h)) {
        return { type: 'caps', score: 4, level: 2, title: clean(h), keys: [hk] };
      }
      if (h.split(' ').length <= 8 && h.length >= 3 && !/[.,;:!?"”]$/.test(h) && /^\p{Lu}/u.test(h)) {
        const prev = blocks[bi - 1], next = blocks[bi + 1];
        if (prev && next && prev.text.length > 120 && next.text.length > 120) return { type: 'title', score: 2, level: 2, title: clean(h), keys: [hk] };
      }
      return null;
    }

    let cands = [];
    blocks.forEach((b, bi) => {
      const joined = clean(b.lines.join(' '));
      let r = null, glued = false;
      const kws = b.lines.length >= 2 && b.lines.length <= 40 && b.lines.every(l => l.length <= 90) ? b.lines.map(l => kwMatch(l)) : [];
      const allKw = kws.length && kws.every(Boolean);
      if (allKw && (b.lines.length >= 3 || new Set(kws.map(k => k.fam)).size > 1)) {
        // several heading lines in one block: either a contents-style list (≥3, dropped later unless real) or "PART ONE / Chapter 1"
        let pos = 0;
        b.lines.forEach((l, k) => {
          const at = b.text.indexOf(l, pos);
          pos = at + l.length;
          cands.push(Object.assign(kws[k], { bi, start: b.start + at, end: b.start + at + l.length, glued: false, listy: b.lines.length >= 3 }));
        });
        return;
      }
      if (b.lines.length <= 3 && joined.length <= 140) r = testHeading(joined, b.lines.length === 1, bi);
      if (!r && b.lines.length > 1 && b.lines[0].length <= 80) { r = kwMatch(b.lines[0]) || mdMatch(b.lines[0]); glued = !!r; }
      if (!r) return;
      r.bi = bi; r.start = b.start; r.glued = glued;
      r.end = glued ? b.start + b.lines[0].length : b.end;
      cands.push(r);
    });

    /* title on the next line: "CHAPTER 1" ⏎ "The Beginning" */
    const byBi = new Map(cands.map(c => [c.bi, c]));
    for (const c of cands) {
      if (c.glued || !((c.type === 'kw' && !c.rest) || c.type === 'bare')) continue;
      const nb = blocks[c.bi + 1], nc = byBi.get(c.bi + 1);
      if (nb && nb.lines.length === 1 && nb.text.length <= 80 && !/[.!?]$/.test(nb.text) && (!nc || nc.score < 5 || (nc.type === 'hint' && c.type === 'kw'))) {
        c.title = c.title + ' — ' + clean(nb.text); c.end = nb.end;
        if (nc) nc.drop = true;
      }
    }
    cands = cands.filter(c => !c.drop);

    /* a contents list anywhere in the text — the book's own, or a novel's "Table of contents" inside a collection:
       the entries in it are not parts of the book (a list ends at its last line with a page number) */
    {
      const isLeader = l => LEADER.test(l) || (/\p{L}.*\s(?:\d{1,4}|[ivxlc]{1,6})$/iu.test(l) && !kwMatch(l));
      const tocLine = b => {                                   // index of a "Contents" line among the first three lines of a short block
        if (b.lines.length > 60) return -1;
        for (let k = 0; k < Math.min(3, b.lines.length); k++) {
          if (b.lines.slice(0, k).some(l => l.length > 60)) return -1;
          if (b.lines[k].length <= 40 && namedKind(clean(b.lines[k])) === 'toc') return k;
        }
        return -1;
      };
      const isTocHead = b => tocLine(b) >= 0;
      const listLike = b => b.lines.length <= 80 && b.lines.every(l => l.length <= 110 && (isLeader(l) || (l.length <= 75 && l.split(/\s+/).length <= 10 && !/[,;]$/.test(l))));
      const ranges = [];
      let first = true;
      blocks.forEach((b, bi) => {
        if (!isTocHead(b)) return;
        const tk = tocLine(b);
        let L = b.lines.slice(tk + 1).some(isLeader) ? bi : -1;
        for (let j = bi + 1; j < blocks.length && j < bi + 400 && !isTocHead(blocks[j]) && listLike(blocks[j]); j++) if (blocks[j].lines.some(isLeader)) L = j;
        const head = first; first = false;
        if (L >= 0) ranges.push([head ? b.start + b.text.indexOf(b.lines[tk]) + b.lines[tk].length : b.start - 1, blocks[L].end]);   // a later list: its heading goes too
      });
      if (ranges.length) cands = cands.filter(c => !ranges.some(([a, z]) => c.start > a && c.start < z));
    }

    /* weak candidates only when there is little else; numeral-only types need a sequence */
    const strong = cands.filter(c => c.score >= 5).length;
    cands = cands.filter(c => c.score >= 5 || (c.type === 'caps' && strong < 3) || (c.type === 'title' && strong === 0));
    const dropType = (pred, minCount, minSeq) => {
      const grp = cands.filter(pred);
      if (grp.length && (grp.length < minCount || seqRatio(grp.map(c => c.value)) < minSeq)) cands = cands.filter(c => !pred(c));
    };
    dropType(c => c.type === 'bare', 3, 0.6);
    dropType(c => c.type === 'roman', 3, 0.6);
    dropType(c => c.type === 'num' && !c.dotted, 2, 0.5);
    if (cands.filter(c => c.type === 'title').length < 3) cands = cands.filter(c => c.type !== 'title');

    /* a label that keeps coming back ("Solutions", "Notes" … on every page or chapter) is not a part of the book */
    const named = new Map();
    cands.forEach(c => { if (c.type === 'named' && c.named !== 'toc' && c.named !== 'main') named.set(c.keys[0], (named.get(c.keys[0]) || 0) + 1); });
    cands = cands.filter(c => !(c.type === 'named' && c.named !== 'toc' && c.named !== 'main' && named.get(c.keys[0]) >= 4));

    /* 3 ── table of contents entries are not real sections */
    const dropped = new Set(), synth = [];
    const gapNext = i => (cands[i + 1] ? cands[i + 1].start - cands[i].end : Infinity);
    const tocIdx = cands.findIndex(c => c.named === 'toc' && c.start < len * 0.3);
    if (tocIdx >= 0) {
      const seen = new Set();
      let rep = -1;
      for (let j = tocIdx + 1; j < cands.length && j < tocIdx + 500; j++) {
        if (cands[j].keys.some(k => seen.has(k))) { rep = j; break; }
        cands[j].keys.forEach(k => seen.add(k));
      }
      for (let k = tocIdx + 1; k < cands.length && k < tocIdx + 500; k++) {
        if (rep >= 0 && k >= rep) break;
        if (gapNext(k) < 200) dropped.add(k); else break;
      }
    } else {
      for (let i = 0; i < cands.length && cands[i].start < len * 0.25;) {
        let e = i;
        while (e < cands.length - 1 && gapNext(e) < 200) e++;
        if (e - i + 1 >= 4) {
          const later = new Set(); cands.slice(e + 1).forEach(c => c.keys.forEach(k => later.add(k)));
          const hit = cands.slice(i, e + 1).filter(c => c.keys.some(k => later.has(k))).length;
          if (hit / (e - i + 1) >= 0.6) {
            for (let k = i; k <= e; k++) dropped.add(k);
            synth.push({ title: 'Table of contents', named: 'toc', start: cands[i].start, type: 'named', level: 1, synthetic: true });
          }
        }
        i = e + 1;
      }
    }
    cands = cands.filter((c, i) => !dropped.has(i) && !c.listy).concat(synth).sort((a, b) => a.start - b.start);

    /* 4 ── no structure found: the whole text is one main section */
    if (!cands.length) {
      return { sections: [{ id: 's0', title: 'Full text', kind: 'main', level: 1, start: 0 }], startOffset: 0, confidence: 'none', dominant: '' };
    }

    /* 5 ── dominant heading family, confidence */
    const grpOf = c => (c.type === 'named' ? null : c.type === 'kw' ? 'kw:' + c.fam : c.type);
    const counts = {};
    cands.forEach(c => { const g = grpOf(c); if (g) counts[g] = (counts[g] || 0) + 1; });
    const PRI = { kw: 5, hint: 4, md: 4, num: 3, roman: 2, bare: 2, caps: 1, title: 0 };
    const D = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || PRI[b.split(':')[0]] - PRI[a.split(':')[0]])[0] || null;
    let confidence = 'low';
    if (D) {
      const members = cands.filter(c => grpOf(c) === D), dn = members.length, dtype = D.split(':')[0];
      const numeric = ['kw', 'num', 'roman', 'bare'].includes(dtype);
      const seq = numeric ? seqRatio(members.map(c => c.value)) : 1;
      if (dn >= 3 && ['kw', 'hint', 'md', 'num'].includes(dtype) && seq >= 0.7) confidence = 'high';
      else if (dn >= 3 && dtype !== 'title') confidence = 'medium';
    }

    /* 6 ── classify: front / main / back / other */
    const firstUnnamed = cands.findIndex(c => c.type !== 'named');
    const mainStartPos = firstUnnamed >= 0 ? cands[firstUnnamed].start : len;
    let backSeen = false;
    const rankSet = [...new Set(cands.filter(c => c.type === 'kw').map(c => RANK[c.fam] != null ? RANK[c.fam] : 1))].sort((a, b) => a - b);
    const hasKw = rankSet.length > 0;
    const secs = cands.map(c => {
      let kind = 'main', uncertain = false, level = c.level || 1;
      if (c.type === 'named') {
        const n = c.named;
        if (n === 'furn') kind = 'other';
        else if (n === 'toc') kind = 'front';
        else if (n === 'front') { kind = c.start > len * 0.3 ? 'main' : 'front'; uncertain = kind === 'main'; }
        else if (n === 'pos') kind = c.start < mainStartPos ? 'front' : 'back';
        else if (n === 'back') {
          if (c.start < len * 0.5) { kind = 'main'; uncertain = true; } else { kind = 'back'; backSeen = true; }
        } else kind = 'main';
      } else if (backSeen) {
        kind = (c.type === 'kw' && grpOf(c) === D) ? 'main' : 'back';
        if (kind === 'main') backSeen = false;
      }
      if (c.type === 'kw') { const r = RANK[c.fam] != null ? RANK[c.fam] : 1; level = rankSet.indexOf(r) + 1; }
      else if (c.type === 'num') level = c.level + (hasKw ? 1 : 0);
      else if (hasKw && c.type !== 'named') level = Math.max(level, 2);
      return { title: c.title, kind, level: Math.min(level, 3), start: c.start, uncertain };
    });

    /* text before the first heading */
    if (secs[0].start > 0) {
      const lead = text.slice(0, secs[0].start);
      const markers = /©|copyright|all rights reserved|isbn|published by|printed in|first (published|edition)|translated by|project gutenberg|cover design|library of congress/i.test(lead);
      const firstMain = secs.find(s => s.kind === 'main');
      let kind = 'main', title = 'Opening', uncertain = false;
      if (markers || (lead.trim().length < 1500 && firstMain && confidence !== 'low')) { kind = 'front'; title = 'Title page & front matter'; }
      else if (lead.trim().length < 1500) uncertain = true;
      secs.unshift({ title, kind, level: 1, start: 0, uncertain });
    }
    secs.forEach((s, i) => { s.id = 's' + i; });

    const firstMain = secs.find(s => s.kind === 'main');
    const startOffset = confidence === 'low' || !firstMain ? 0 : firstMain.start;   // uncertain: never skip anything
    return { sections: secs, startOffset, confidence, dominant: D || '' };
  }


  /* ── printed contents list → outline ─────────────────────────────────────────────
   * Reads a contents page ("Title ........ 415"), works out the nesting from its layout
   * (a line without a page number that is followed by numbered lines is a group heading),
   * and finds every title in the body, in order. Returns null unless it is convincing. */
  const LEADER = /^(.*?\S)\s*(?:[.·•…]\s*){3,}\s*(\d{1,4}|[ivxlcdm]{1,7})\s*$/i;
  const TABLINE = /^(.*\S)\s+(?:page\s+)?(\d{1,4})$/i;                 // "1.2 Truth Tables 14"
  const TABROMAN = /^(.*\S)\s+page\s+([ivxlc]{1,7})$/i;                // "Preface page ix"
  const RUNHEAD = /^(?:(?:\d{1,4}|[ivxlc]{1,7})\s+)?(?:table of )?contents(?:\s+(?:\d{1,4}|[ivxlc]{1,7}))?$/i;   // "viii Contents" page header
  function tocOutline(text) {
    const len = text.length, blocks = [], bre = /\n[ \t]*\n/g;
    let last = 0, m;
    const add = (a, b) => {
      const raw = text.slice(a, b), t = raw.trim();
      if (!t) return;
      blocks.push({ start: a + raw.length - raw.trimStart().length, text: t, lines: t.split('\n').map(l => l.trim()).filter(Boolean) });
    };
    while ((m = bre.exec(text))) { add(last, m.index); last = m.index + m[0].length; }
    add(last, len);

    const ti = blocks.findIndex(b => b.start < len * 0.3 && namedKind(clean(b.lines[0])) === 'toc' && b.lines[0].length <= 40);
    if (ti < 0) return null;

    /* 1 ── read the list: with dot leaders ("Title ..... 415") or with plain page numbers ("1.2 Truth Tables 14") */
    const lineOf = (l, mode) => {
      if (mode === 'dots') return LEADER.exec(l);
      return TABLINE.exec(l) || TABROMAN.exec(l);
    };
    const levelOf = (title, group) => {
      const n = /^(\d{1,3}(?:\.\d{1,3}){0,3})[.)]?\s+\S/.exec(title);
      return n ? Math.min(3, n[1].split('.').length) : group ? 2 : 1;
    };
    const readList = mode => {
      const items = [];
      let lastToc = ti, pendingGroup = null, total = 0, hit = 0;
      for (let bi = ti; bi < blocks.length && bi < ti + 80; bi++) {
        let lines = blocks[bi].lines;
        if (bi === ti) lines = lines.slice(1);
        const lead = lines.map(l => lineOf(l, mode));
        if (!lead.some(Boolean)) {
          // dots only: a lone short line right before a numbered block is that block's group heading
          const nxt = blocks[bi + 1];
          if (mode === 'dots' && bi > ti && lines.length === 1 && lines[0].length <= 90 && nxt && nxt.lines.some(l => LEADER.test(l))) {
            pendingGroup = { title: clean(lines[0]), level: 1, group: true }; items.push(pendingGroup); lastToc = bi; continue;
          }
          if (bi > ti) break;
          continue;
        }
        let group = pendingGroup; pendingGroup = null;
        let bad = false;
        lines.forEach((l, k) => {
          if (lead[k]) {
            const title = clean(lead[k][1]);
            items.push({ title, level: levelOf(title, group), leaf: true }); total++; hit++;
          } else if (RUNHEAD.test(l) || /^\d{1,4}$/.test(l)) { /* a page header in the middle of the list */ }
          else if (mode === 'dots' && l.length <= 90) { group = { title: clean(l), level: 1, group: true }; items.push(group); }
          else { total++; if (l.length > 100) bad = true; }
        });
        lastToc = bi;
        if (bad) break;
      }
      return { items, lastToc, ok: total > 0 && hit / total >= 0.7 };
    };
    let list = readList('dots');
    if (list.items.filter(i => i.leaf).length < 4) { list = readList('tab'); if (!list.ok || list.items.length < 8) return null; }
    const items = list.items, lastToc = list.lastToc;
    const leaves = items.filter(i => i.leaf);
    if (leaves.length < 4) return null;

    /* 2 ── find every entry in the body, in order */
    const key = t => hKey(t);
    const find = (item, from, to) => {
      const k = key(item.title);
      if (!k) return -1;
      for (let j = from; j < to; j++) {
        const b = blocks[j], bk = key(b.lines.length <= 2 ? b.lines.join(' ') : b.lines[0]);
        if (!bk) continue;
        if (bk === k || (b.text.length <= item.title.length + 50 && ((' ' + bk).endsWith(' ' + k) || (bk + ' ').startsWith(k + ' ')))) return j;
      }
      return -1;
    };
    const splitNum = k => { const m = /^(\d{1,3}) (.+)$/.exec(k); return m ? { n: m[1], rest: m[2] } : null; };
    const findAlt = (item, from) => {                    // "CHAPTER 1" in one block, "Sentential Logic" in the next
      const sn = splitNum(key(item.title));
      if (!sn || item.level !== 1) return -1;
      for (let j = Math.max(from, 1); j < blocks.length; j++) {
        if (key(blocks[j].text) !== sn.rest || blocks[j].text.length > item.title.length + 10) continue;
        if (new RegExp('^(?:[\\p{L}]+ )?' + sn.n + '$', 'u').test(key(blocks[j - 1].text))) return j - 1;
      }
      return -1;
    };
    let ptr = lastToc + 1;
    for (const it of leaves) { let j = find(it, ptr, blocks.length); if (j < 0) j = findAlt(it, ptr); if (j >= 0) { it.bi = j; ptr = j + 1; } }
    const matched = leaves.filter(i => i.bi != null);
    if (matched.length < 4 || matched.length / leaves.length < 0.6) return null;
    // a group heading is looked for only between the previous entry and its first entry
    let prevBi = lastToc;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.leaf) { if (it.bi != null) prevBi = it.bi; continue; }
      const child = items.slice(k + 1).find(x => x.leaf && x.bi != null);
      if (!child) continue;
      const j = find(it, prevBi + 1, child.bi);
      it.bi = j >= 0 ? j : child.bi;
    }
    /* 3 ── keep the ones that were found, in reading order */
    const out = []; let at = -1;
    for (const it of items) {
      if (it.bi == null || it.bi < at) continue;
      out.push({ title: it.title, level: it.level, start: blocks[it.bi].start, group: !!it.group });
      at = it.bi;
    }
    return { items: out, ratio: matched.length / leaves.length };
  }

  /* put the contents-list outline on top of whatever the heading detector found */
  function withOutline(text, base) {
    let o = null;
    try { o = tocOutline(text); } catch (e) { o = null; }
    if (!o) return base;
    const first = o.items[0].start;
    const keep = [], subs = [];
    const plain = base.confidence === 'none' && base.sections.length === 1;
    for (const s of plain ? [] : base.sections) {
      if (o.items.some(it => Math.abs(it.start - s.start) < 50)) continue;       // the same heading, already in the outline
      if (s.start < first) keep.push(Object.assign({}, s, { kind: 'front', level: 1, uncertain: false }));   // everything before the first contents entry is front matter
      else if (s.kind === 'main') { if (!s.uncertain) subs.push(s); }              // chapters inside an entry (an unsure label like "Solutions" is dropped)
      else keep.push(s);                                                          // back matter
    }
    const parentOf = at => { let k = -1; o.items.forEach((it, i) => { if (it.start <= at) k = i; }); return k; };
    {                                                                             // "Part II" … "PART II. The Country of the Saints" in one entry: the first is a line of a contents list
      const keyOf = x => { const m = kwMatch(x.title); return m && m.value != null && RANK[m.fam] === 0 ? parentOf(x.start) + '|' + m.fam + ':' + m.value : null; };
      const lastOf = new Map();
      subs.forEach((x, i) => { const k = keyOf(x); if (k) lastOf.set(k, i); });
      for (let i = subs.length - 1; i >= 0; i--) { const k = keyOf(subs[i]); if (k && lastOf.get(k) !== i) subs.splice(i, 1); }
    }
    const lowest = new Map();                                                     // shallowest heading level inside each entry
    subs.forEach(s => { const k = parentOf(s.start); lowest.set(k, Math.min(lowest.has(k) ? lowest.get(k) : 9, s.level || 1)); });
    const secs = keep.map(s => Object.assign({}, s));
    const kindOf = it => {                                                        // "Appendix 2", "Index" → back matter; "Preface" → front matter
      const nk = it.level === 1 && !it.group ? namedKind(it.title.replace(/\s+page\s+\S+$/i, '')) : null;
      if (nk === 'back') return it.start > text.length * 0.5 ? 'back' : 'main';
      if (nk === 'front' || nk === 'toc') return it.start < text.length * 0.3 ? 'front' : 'main';
      if (nk === 'pos') return it.start < text.length * 0.3 ? 'front' : 'back';
      return 'main';
    };
    o.items.forEach(it => secs.push({ title: it.title, kind: kindOf(it), level: it.level, start: it.start, uncertain: false }));
    subs.forEach(s => secs.push((() => { const k = parentOf(s.start); return Object.assign({}, s, { level: Math.min(3, (k < 0 ? 0 : o.items[k].level) + (s.level || 1) - lowest.get(k) + 1) }); })()));
    secs.sort((a, b) => a.start - b.start);
    if (secs[0].start > 0) secs.unshift({ title: 'Title page & front matter', kind: 'front', level: 1, start: 0, uncertain: false });
    secs.forEach((s, i) => { s.id = 's' + i; });
    const high = o.ratio >= 0.8, fm = secs.find(s => s.kind === 'main');
    return { sections: secs, startOffset: high && fm ? fm.start : 0, confidence: high ? 'high' : 'medium', dominant: 'contents' };
  }

  /* ── the document's own outline (PDF bookmarks) ──────────────────────────────────
   * outline: [{ title, depth, start, snippet, exact }] — start is a character offset into `text`,
   * snippet the first characters found there (used to double-check the offset).
   * Returns null when it is not usable, and the heading detector takes over. */
  const OUT_FRONT = /^(?:cover|front cover|half ?title|frontispiece|front matter|preface|foreword|dedication|epigraph|copyright|title page|about this book|how to use this book|to the reader|note to the reader|förord|vorwort|préface|prefacio)(?![\p{L}])/iu;
  const OUT_BACK = /^(?:back cover|back matter|index|glossary|glossar|glossaire|bibliograph|references|endnotes|about the authors?|further reading|answers to|solutions to|ordlista|register)(?![\p{L}])/iu;
  function outlineKind(title) {
    const t = clean(title).replace(/^(?:\d+(?:\.\d+)*|[ivxlc]+)[.)]?\s+/i, '');
    const nk = namedKind(title);
    if (nk) return nk;
    if (t.length <= 60) { if (OUT_FRONT.test(t)) return 'front'; if (OUT_BACK.test(t)) return 'back'; }
    return null;
  }
  function fromOutline(text, outline) {
    if (!Array.isArray(outline) || outline.length < 3) return null;
    const len = text.length;
    let items = [];
    outline.forEach((o, i) => {
      if (!o || !clean(o.title || '')) return;
      let s = o.start;
      if (o.snippet) {
        if (!(s >= 0 && text.startsWith(o.snippet, s))) { const j = text.indexOf(o.snippet, Math.max(0, (s | 0) - 300)); if (j < 0) return; s = j; }
      } else if (!(s >= 0 && s < len)) return;
      items.push({ title: clean(o.title), depth: Math.max(0, o.depth | 0), start: s, exact: !!o.exact, i });
    });
    items.sort((a, b) => a.start - b.start || a.i - b.i);                      // reading order; entries on the same spot keep their outline order
    if (new Set(items.map(it => it.start)).size < 3) return null;
    const roots = items.filter(it => it.depth === 0);
    if (roots.length === 1 && items.length >= 4 && items[0] === roots[0]) {    // one entry wrapping everything (the book's title): drop that level
      items = items.slice(1); items.forEach(it => { it.depth--; });
    }

    /* what is each entry: front / main / back matter */
    const kinds = items.map(it => outlineKind(it.title));
    const fm = kinds.findIndex(k => k == null || k === 'main');
    const mainAt = fm >= 0 ? items[fm].start : len;
    const secs = [], stack = [];
    items.forEach((it, i) => {
      while (stack.length && items[stack[stack.length - 1]].depth >= it.depth) stack.pop();
      const par = stack.length ? secs[stack[stack.length - 1]] : null;
      stack.push(i);
      const nk = kinds[i];
      let kind = 'main';
      if (nk === 'toc' || nk === 'front') kind = it.start < len * 0.3 ? 'front' : 'main';
      else if (nk === 'back') kind = it.start > len * 0.5 ? 'back' : 'main';
      else if (nk === 'pos') kind = it.start < mainAt ? 'front' : 'back';
      else if (par && par.kind !== 'main' && par.kind !== 'other') kind = par.kind;     // inside the appendices or the preface
      secs.push({ title: it.title, kind, level: Math.min(3, it.depth + 1), start: it.start, uncertain: false });
    });
    return finishOutline(text, secs, items);
  }
  function finishOutline(text, secs, items) {
    const len = text.length;
    if (secs[0].start > 0) {                                                    // text before the first entry
      const big = text.slice(0, secs[0].start).trim().length > len * 0.25;
      secs.unshift({ title: 'Title page & front matter', kind: big ? 'main' : 'front', level: 1, start: 0, uncertain: big });
    }
    const fi = text.lastIndexOf('\n\nPage headers, footers');                  // running headers, kept at the very end by the PDF reader
    if (fi > secs[secs.length - 1].start) secs.push({ title: 'Page headers, footers & page numbers', kind: 'other', level: 1, start: fi + 2, uncertain: false });
    secs.forEach((s, i) => { s.id = 's' + i; });
    const high = items.filter(it => it.exact).length / items.length >= 0.5;    // most titles were found right where the bookmark points
    const firstMain = secs.find(s => s.kind === 'main' && !s.uncertain);
    return { sections: secs, startOffset: high && firstMain ? firstMain.start : 0, confidence: high ? 'high' : 'medium', dominant: 'outline' };
  }

  function analyzeStructure(text, opts) {
    opts = opts || {};
    if (opts.outline) {                                                         // the file's own outline wins; the guessing below is only for files without one
      let r = null;
      try { r = fromOutline(text, opts.outline); } catch (e) { r = null; }
      if (r) return r;
    }
    return withOutline(text, analyzeBase(text, opts));
  }

  const api = { analyzeStructure, tocOutline, fromOutline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  // also publish as globals whenever running in a page (some editors' preview panes define `module` too)
  if (typeof window !== 'undefined' || typeof module === 'undefined') Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
