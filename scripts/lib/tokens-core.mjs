// Pure helpers for the design-token check. The page side (collectStyles) runs in the browser.

// '#abc' | '#aabbcc' | '#aabbccdd' | 'rgb(1,2,3)' | 'rgba(1,2,3,.5)' -> { hex: '#aabbcc', a: 1 }
export function parseColor(c) {
  const s = String(c).trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const a = h.length === 8 ? Math.round((parseInt(h.slice(6), 16) / 255) * 100) / 100 : 1;
    return { hex: '#' + h.slice(0, 6), a };
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    const to2 = (n) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0');
    let a = m[4] == null ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]));
    a = Math.round(a * 100) / 100;
    return { hex: '#' + to2(m[1]) + to2(m[2]) + to2(m[3]), a };
  }
  return null;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function colorDistance(h1, h2) {
  const a = rgb(h1); const b = rgb(h2);
  return Math.max(...a.map((v, i) => Math.abs(v - b[i])));
}

export const normFont = (f) => String(f).trim().replace(/^["']|["']$/g, '').toLowerCase();

// collected: { fonts: { 'georgia': { first: n, any: n, available: bool } }, colors: { '#aabbcc': n } }
// wanted:    { fonts: ['Georgia'], colors: ['#635bff'] }
export function checkTokens(collected, wanted, { tolerance = 2 } = {}) {
  const fonts = (wanted.fonts || []).map((f) => {
    const k = normFont(f);
    const c = collected.fonts[k] || { first: 0, any: 0, available: false };
    const ok = c.first > 0 && c.available;
    const problem = ok ? '' : c.first === 0
      ? (c.any > 0 ? 'only listed as a fallback, never the first choice' : 'not used by any text element')
      : 'used in CSS but the font file is not loaded (text renders in a fallback font)';
    return { font: f, firstChoiceElements: c.first, listedElements: c.any, loaded: !!c.available, ok, problem };
  });
  const colors = (wanted.colors || []).map((w) => {
    const p = parseColor(w);
    if (!p) return { color: w, ok: false, elements: 0, problem: 'could not read this colour value' };
    let elements = 0; let closest = null;
    for (const [hex, n] of Object.entries(collected.colors)) {
      const d = colorDistance(hex, p.hex);
      if (d <= tolerance) elements += n;
      if (!closest || d < closest.d) closest = { hex, d };
    }
    const ok = elements > 0;
    return {
      color: w, hex: p.hex, elements, ok,
      problem: ok ? '' : `no element uses it${closest ? ` (closest on the page: ${closest.hex})` : ''}`,
    };
  });
  return { fonts, colors, pass: fonts.every((f) => f.ok) && colors.every((c) => c.ok) };
}

// Runs in the page. Self-contained.
export function collectStyles() {
  const canvas = document.createElement('canvas').getContext('2d');
  const toHex = (c) => {
    if (!c || c === 'transparent') return null;
    canvas.fillStyle = '#000000';
    canvas.fillStyle = c;
    const v = canvas.fillStyle; // '#rrggbb' or 'rgba(r, g, b, a)'
    if (v.startsWith('#')) return v.toLowerCase();
    const m = v.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (!m) return null;
    if (m[4] != null && Number(m[4]) === 0) return null;
    return '#' + [m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('');
  };
  const families = (ff) => ff.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean);
  const generic = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont']);

  // Is a font really rendering? Compare text width against two generic fallbacks.
  const probe = document.createElement('span');
  probe.textContent = 'mmmmmmmmmwwwwwwwlliI1@#QW';
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;font-size:72px;white-space:nowrap;';
  document.body.appendChild(probe);
  const width = (ff) => { probe.style.fontFamily = ff; return probe.getBoundingClientRect().width; };
  const base = { monospace: width('monospace'), serif: width('serif'), 'sans-serif': width('sans-serif') };
  const availableCache = {};
  const available = (f) => {
    if (generic.has(f)) return true;
    if (f in availableCache) return availableCache[f];
    let ok = false;
    for (const g of Object.keys(base)) if (width(`"${f}", ${g}`) !== base[g]) ok = true;
    if (!ok && document.fonts) { // a web font that matches a fallback's metrics: ask the font set
      for (const face of document.fonts) if (face.family.replace(/^["']|["']$/g, '').toLowerCase() === f && face.status === 'loaded') ok = true;
    }
    availableCache[f] = ok;
    return ok;
  };

  const fonts = {}; const colors = {};
  const addColor = (c) => { const h = toHex(c); if (h) colors[h] = (colors[h] || 0) + 1; };
  for (const el of document.querySelectorAll('body, body *')) {
    if (el === probe || el.closest('script,style,noscript,template')) continue;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText) {
      const fam = families(s.fontFamily);
      fam.forEach((f, i) => {
        fonts[f] = fonts[f] || { first: 0, any: 0, available: false };
        fonts[f].any++;
        if (i === 0) fonts[f].first++;
      });
      addColor(s.color);
    }
    addColor(s.backgroundColor);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none') addColor(s[`border${side}Color`]);
    }
    if (el instanceof SVGElement) { addColor(s.fill); addColor(s.stroke); }
    for (const prop of [s.backgroundImage, s.boxShadow, s.textShadow]) {
      if (!prop || prop === 'none') continue;
      for (const m of prop.match(/(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b|color\([^)]*\)|oklch\([^)]*\)|lab\([^)]*\))/gi) || []) addColor(m);
    }
  }
  for (const f of Object.keys(fonts)) fonts[f].available = available(f);
  probe.remove();
  return { fonts, colors };
}
