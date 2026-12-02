// Pure, deterministic IA diff. No browser, no clock, no randomness.
// Input: two IA objects from ia-extract.mjs (+ optional approvals).
// Output: { items, summary, mustFix, approved, pass }.

export const KINDS = ['meta', 'section', 'nav', 'heading', 'cta', 'link', 'form', 'field', 'image', 'text'];

const words = (s) => new Set((s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
export function jaccard(a, b) {
  const A = words(a); const B = words(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

const linkKey = (x) => `${x.text} -> ${x.href || '(no href)'}`;

// Turn an IA object into flat items: { kind, key, sig, label, section, hidden, data, index }
export function flatten(ia) {
  const out = [];
  const push = (kind, arr, keyFn, sigFn, labelFn) => {
    const seen = new Map();
    (arr || []).forEach((data, i) => {
      let key = keyFn(data);
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n > 1) key = `${key} #${n}`;
      out.push({
        kind, key, sig: sigFn ? sigFn(data) : '', label: labelFn ? labelFn(data) : key,
        section: data.section || '', hidden: !!data.hidden, data, index: i,
      });
    });
  };
  push('meta', ia.meta, (m) => m.key, (m) => m.value, (m) => `${m.key}: ${m.value}`);
  push('section', ia.sections, (s) => s.key, null,
    (s) => `${s.tag} ${s.key.startsWith('#') ? s.key : '"' + s.key + '"'}${s.heading && s.heading !== s.key ? ` ("${s.heading}")` : ''}`);
  push('nav', ia.nav, linkKey, null, linkKey);
  push('heading', ia.headings, (h) => `h${h.level} ${h.text}`, null, (h) => `h${h.level} "${h.text}"`);
  push('cta', ia.ctas, linkKey, null, (c) => `${c.tag} "${c.text}"${c.href ? ' -> ' + c.href : ''}`);
  push('link', ia.links, linkKey, null, linkKey);
  push('form', ia.forms, (f) => f.key, (f) => `${f.method} ${f.action}`, (f) => `form "${f.key}" (${f.method} ${f.action || 'no action'})`);
  const fields = [];
  for (const f of ia.forms || []) for (const fl of f.fields || []) fields.push({ ...fl, form: f.key, hidden: f.hidden });
  push('field', fields, (x) => `${x.form}/${x.name}`, (x) => `${x.type}|${x.label}|${x.required ? 'required' : 'optional'}`,
    (x) => `field "${x.name}" in form "${x.form}" (${x.type}${x.required ? ', required' : ''}, label "${x.label}")`);
  push('image', ia.images, (im) => `${im.src} [alt=${im.alt == null ? '(none)' : im.alt}]`, null,
    (im) => `img ${im.src} alt="${im.alt == null ? '(none)' : im.alt}"`);
  push('text', ia.text, (t) => t.text, null, (t) => `"${t.text.length > 90 ? t.text.slice(0, 87) + '...' : t.text}"`);
  return out;
}

// Score how likely an unmatched original item and an unmatched rebuilt item are "the same thing, edited".
// Returns -1 for "never pair". posBonus is 0.5 when they sit at the same position among the leftovers.
function pairScore(kind, o, r, posBonus) {
  const od = o.data; const rd = r.data;
  switch (kind) {
    case 'meta': return -1; // meta matches on key only (handled as exact key + sig)
    case 'section': {
      if (od.id && od.id === rd.id) return 2;
      const s = jaccard(od.key, rd.key) + (od.tag === rd.tag ? 0.2 : 0) + posBonus;
      return s >= 0.5 ? s : -1;
    }
    case 'heading': {
      if (od.text === rd.text) return 2; // level changed
      if (od.level !== rd.level) return -1;
      const s = jaccard(od.text, rd.text) + (od.parent && od.parent === rd.parent ? 0.2 : 0) + posBonus;
      return s >= 0.5 ? s : -1;
    }
    case 'nav': case 'cta': case 'link': {
      const realHref = (h) => h && h !== '#' && !/^javascript:/i.test(h);
      if (realHref(od.href) && od.href === rd.href) return 1 + jaccard(od.text, rd.text);
      if (od.text && od.text === rd.text) return 0.9;
      return -1;
    }
    case 'form': return (od.action && od.action === rd.action) ? 1 : (posBonus ? 0.5 : -1);
    case 'field': {
      if (od.form !== rd.form) return -1;
      if (od.label && od.label === rd.label) return 1;
      return (od.type === rd.type && posBonus) ? 0.5 : -1;
    }
    case 'image': {
      if (od.src === rd.src) return 1;
      if (od.alt && od.alt === rd.alt) return 0.8;
      return -1;
    }
    case 'text': {
      const s = jaccard(od.text, rd.text);
      return s >= 0.5 ? s + (od.section && od.section === rd.section ? 0.05 : 0) : -1;
    }
    default: return -1;
  }
}

function describeChange(kind, o, r) {
  const notes = [];
  if (o.key !== r.key) notes.push(`${o.label}  ->  ${r.label}`);
  if (o.sig !== r.sig) notes.push(kind === 'meta' ? `value "${o.data.value}" -> "${r.data.value}"` : `${o.sig} -> ${r.sig}`);
  if (!o.hidden && r.hidden) notes.push('now hidden (display:none / hidden / aria-hidden)');
  return notes.join('; ');
}

// Longest common subsequence of matched section pairs -> sections not in it were moved.
function lcsMoved(pairs) {
  // pairs: [{oi, ri}] sorted by oi
  const n = pairs.length;
  const dp = Array.from({ length: n + 1 }, () => Array(n + 1).fill(0));
  const byR = [...pairs].sort((a, b) => a.ri - b.ri);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= n; j++) {
    dp[i][j] = pairs[i - 1] === byR[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  }
  const keep = new Set();
  let i = n; let j = n;
  while (i > 0 && j > 0) {
    if (pairs[i - 1] === byR[j - 1]) { keep.add(pairs[i - 1]); i--; j--; } else if (dp[i - 1][j] >= dp[i][j - 1]) i--; else j--;
  }
  return pairs.filter((p) => !keep.has(p));
}

export function diffIA(original, rebuilt, approvals = []) {
  const O = flatten(original); const R = flatten(rebuilt);
  const results = [];

  for (const kind of KINDS) {
    const o = O.filter((x) => x.kind === kind);
    const r = R.filter((x) => x.kind === kind);
    const rByKey = new Map(r.map((x) => [x.key, x]));
    const usedR = new Set();
    const matched = []; // {o, r, status, note}
    const leftO = [];
    for (const x of o) {
      const y = rByKey.get(x.key);
      if (y && !usedR.has(y)) {
        usedR.add(y);
        const changed = x.sig !== y.sig || (!x.hidden && y.hidden);
        matched.push({ o: x, r: y, status: changed ? 'changed' : 'present', note: changed ? describeChange(kind, x, y) : '' });
      } else leftO.push(x);
    }
    const leftR = r.filter((y) => !usedR.has(y));

    // Pair leftovers greedily by score (deterministic tie-breaks by index).
    const cands = [];
    leftO.forEach((x, i) => leftR.forEach((y, j) => {
      const s = pairScore(kind, x, y, i === j ? 0.5 : 0);
      if (s >= 0) cands.push({ s, x, y });
    }));
    cands.sort((a, b) => b.s - a.s || a.x.index - b.x.index || a.y.index - b.y.index);
    const pairedO = new Set(); const pairedR = new Set();
    for (const c of cands) {
      if (pairedO.has(c.x) || pairedR.has(c.y)) continue;
      pairedO.add(c.x); pairedR.add(c.y);
      // A section whose name is just its heading follows the heading: count the change once, on the heading.
      const headingRename = kind === 'section' && original.headings?.some((h) => h.text === c.x.data.key) &&
        rebuilt.headings?.some((h) => h.text === c.y.data.key);
      matched.push({ o: c.x, r: c.y, status: headingRename ? 'present' : 'changed', note: headingRename ? '' : describeChange(kind, c.x, c.y) });
    }

    // Sections: order check.
    if (kind === 'section') {
      const pairs = matched.map((m) => ({ m, oi: m.o.index, ri: m.r.index })).sort((a, b) => a.oi - b.oi);
      for (const p of lcsMoved(pairs)) {
        if (p.m.status === 'present') { p.m.status = 'moved'; p.m.note = `was position ${p.oi + 1}, now ${p.ri + 1}`; }
      }
    }

    for (const m of matched) results.push({ kind, status: m.status, id: `${kind}:${m.o.key}`, original: m.o, now: m.r, note: m.note });
    for (const x of leftO.filter((x) => !pairedO.has(x))) {
      // A CTA that survived only as a plain link is a change, not a loss.
      if (kind === 'cta') {
        const asLink = R.find((y) => y.kind === 'link' && y.key === x.key);
        if (asLink) { results.push({ kind, status: 'changed', id: `${kind}:${x.key}`, original: x, now: asLink, note: 'still a link, but no longer a button/CTA' }); continue; }
      }
      // A plain link that became a button keeps its information: count it as present.
      if (kind === 'link') {
        const asCta = R.find((y) => y.kind === 'cta' && y.key === x.key);
        if (asCta) { results.push({ kind, status: 'present', id: `${kind}:${x.key}`, original: x, now: asCta, note: 'now styled as a button' }); continue; }
      }
      results.push({ kind, status: 'missing', id: `${kind}:${x.key}`, original: x, now: null, note: '' });
    }
    for (const y of leftR.filter((y) => !pairedR.has(y))) {
      results.push({ kind, status: 'added', id: `${kind}:${y.key}`, original: null, now: y, note: '' });
    }
  }

  // Stable order: kind order, then original position (added items after, by rebuilt position).
  const kindIdx = (k) => KINDS.indexOf(k);
  results.sort((a, b) => kindIdx(a.kind) - kindIdx(b.kind) ||
    (a.original ? 0 : 1) - (b.original ? 0 : 1) ||
    (a.original ? a.original.index - b.original.index : a.now.index - b.now.index));

  // Where did a missing/changed item live? Section + the nearest earlier original item of the same kind that still exists.
  const where = (res) => {
    const o = res.original;
    const parts = [];
    if (o.section) parts.push(`section "${o.section}"`);
    if (o.kind === 'heading' && o.data.parent) parts.push(`under heading "${o.data.parent}"`);
    const prev = results.filter((x) => x.kind === o.kind && x.original && x.original.index < o.index && x.status === 'present')
      .sort((a, b) => b.original.index - a.original.index)[0];
    parts.push(prev ? `after ${prev.original.label}` : `first ${o.kind} on the page`);
    return parts.join(', ');
  };

  const approvedFor = (res) => approvals.find((a) => a.id === res.id && (a.allow === 'any' || a.allow === res.status));
  const mustFix = []; const approved = [];
  for (const res of results) {
    if (!['changed', 'missing', 'moved'].includes(res.status)) continue;
    const ap = approvedFor(res);
    if (ap) { res.approved = true; res.reason = ap.reason || ''; approved.push(res); continue; }
    res.where = where(res);
    mustFix.push(res);
  }

  const summary = {};
  for (const k of KINDS) {
    const rs = results.filter((x) => x.kind === k);
    summary[k] = {
      existed: rs.filter((x) => x.original).length,
      present: rs.filter((x) => x.status === 'present').length,
      changed: rs.filter((x) => x.status === 'changed').length,
      moved: rs.filter((x) => x.status === 'moved').length,
      missing: rs.filter((x) => x.status === 'missing').length,
      added: rs.filter((x) => x.status === 'added').length,
      approved: rs.filter((x) => x.approved).length,
    };
  }
  return { items: results, summary, mustFix, approved, pass: mustFix.length === 0 };
}

// ---------- rendering ----------

const strip = (it) => (it ? { ...it.data } : null);

export function instructions(diff) {
  return {
    status: diff.pass ? 'pass' : 'fail',
    mustFixCount: diff.mustFix.length,
    approvedCount: diff.approved.length,
    mustFix: diff.mustFix.map((m) => ({
      id: m.id,
      kind: m.kind,
      problem: m.status,
      action: m.status === 'missing' ? 'restore'
        : m.status === 'moved' ? 'put back in original order'
          : 'revert to original (or get the user to approve the change)',
      original: strip(m.original),
      now: strip(m.now),
      where: m.where,
      detail: m.note || '',
      approveWith: { id: m.id, allow: m.status, reason: '<the user choice that approved this>' },
    })),
  };
}

export function renderReport(diff, { originalName = 'original', rebuiltName = 'rebuilt' } = {}) {
  const L = [];
  const pad = (s, n) => String(s).padEnd(n);
  const padl = (s, n) => String(s).padStart(n);
  L.push(`IA DIFF   original: ${originalName}   rebuilt: ${rebuiltName}`);
  L.push('');
  const cols = ['existed', 'present', 'changed', 'moved', 'missing', 'added', 'approved'];
  L.push(pad('', 10) + cols.map((c) => padl(c, 9)).join(''));
  const tot = Object.fromEntries(cols.map((c) => [c, 0]));
  for (const k of KINDS) {
    const s = diff.summary[k];
    cols.forEach((c) => { tot[c] += s[c]; });
    L.push(pad(k, 10) + cols.map((c) => padl(s[c], 9)).join(''));
  }
  L.push(pad('TOTAL', 10) + cols.map((c) => padl(tot[c], 9)).join(''));
  L.push('');

  const section = (title, list, fmt) => {
    if (!list.length) return;
    L.push(title);
    for (const x of list) L.push('  ' + fmt(x));
    L.push('');
  };
  section('MUST FIX (missing / changed / moved without approval)', diff.mustFix, (m) =>
    `[${m.status.toUpperCase()}] ${pad(m.kind, 8)} ${m.original.label}` +
    (m.note ? `\n             ${m.note}` : '') + `\n             where: ${m.where}`);
  section('APPROVED CHANGES', diff.approved, (m) =>
    `[${m.status.toUpperCase()}] ${pad(m.kind, 8)} ${m.original.label}${m.note ? '  (' + m.note + ')' : ''}${m.reason ? '  -- ' + m.reason : ''}`);
  section('ADDED (allowed, listed for review)', diff.items.filter((x) => x.status === 'added'), (x) => `[ADDED]   ${pad(x.kind, 8)} ${x.now.label}`);

  L.push(diff.pass
    ? `RESULT: PASS. Every piece of the original information is still there${diff.approved.length ? ` (${diff.approved.length} approved change(s))` : ''}.`
    : `RESULT: FAIL. ${diff.mustFix.length} item(s) from the original page are missing or changed without approval.`);
  L.push('');
  L.push('=== IA-DIFF INSTRUCTIONS (machine-readable) ===');
  L.push(JSON.stringify(instructions(diff), null, 2));
  L.push('=== END IA-DIFF INSTRUCTIONS ===');
  return L.join('\n') + '\n';
}
