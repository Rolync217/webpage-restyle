// In-page information-architecture extractor.
// `extractIA` is passed to page.evaluate(), so it must be fully self-contained:
// no imports, no closures over module scope.
//
// It reads the DOM (not the pixels) and returns, in DOM order:
//   meta, sections, headings (with their parent path = heading tree),
//   nav, ctas, links, forms + fields, images, text blocks.
// Text uses textContent (not innerText; <br> read as a space) so CSS changes such as text-transform
// or layout never look like copy changes.

export function extractIA(opts) {
  const selfHosts = new Set((opts && opts.selfHosts) || []);
  const pageUrl = new URL(location.href);
  if (pageUrl.host) selfHosts.add(pageUrl.host);
  const pageDir = pageUrl.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');

  const norm = (s) => (s || '')
    .normalize('NFC')
    .replace(/[​-‍﻿]/g, '')
    .replace(/[   ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // A <br> is a line break a reader sees as a space: "professionals<br>are" reads
  // "professionals are", not "professionalsare".
  const textOf = (el) => {
    if (!el.querySelector || !el.querySelector('br')) return el.textContent;
    const c = el.cloneNode(true);
    c.querySelectorAll('br').forEach((b) => b.replaceWith(' '));
    return c.textContent;
  };

  const SKIP = 'script,style,noscript,template,svg defs';
  const skipped = (el) => !!el.closest(SKIP);

  const isHidden = (el) => {
    if (el.closest('[hidden],[aria-hidden="true"]')) return true;
    if (typeof el.checkVisibility === 'function') {
      // opacity 0 counts as hidden: a faded-out heading is as unreadable as a removed one.
      return !el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true, opacityProperty: true });
    }
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return true;
    }
    return false;
  };

  const normHref = (raw) => {
    if (raw == null) return '';
    const r = raw.trim();
    if (!r || r === '#') return r;
    if (/^(mailto|tel|sms|javascript):/i.test(r)) return r.replace(/^[a-z]+:/i, (m) => m.toLowerCase());
    let u;
    try { u = new URL(r, pageUrl.href); } catch { return r; }
    // A link to a spot on this same page is just its #hash, whatever the page's own URL is.
    const here = pageUrl.href.replace(/#.*$/, '');
    if (u.hash && u.href.replace(/#.*$/, '') === here) return u.hash;
    let out;
    if (u.protocol === 'file:') {
      // A link to "/blog" on a page opened from disk resolves to the drive root. On Windows that
      // root carries the drive letter (/D:/blog); drop it so the same page gives the same list on any OS.
      out = (u.href.startsWith(pageDir) ? '/' + u.href.slice(pageDir.length)
        : u.pathname.replace(/^\/[A-Za-z]:(?=\/|$)/, '') + u.search + u.hash);
    } else if (selfHosts.has(u.host)) {
      out = u.pathname + u.search + u.hash;
    } else {
      out = u.protocol + '//' + u.host.toLowerCase() + u.pathname + u.search + u.hash;
    }
    out = out.replace(/\/index\.html?(?=$|[?#])/i, '/');
    if (out.length > 1) out = out.replace(/\/(?=$|[?#])/, '');
    if (out === '') out = '/';
    return out;
  };

  const accText = (el) => {
    let t = norm(textOf(el));
    if (!t) t = norm(el.getAttribute('aria-label'));
    if (!t) {
      const img = el.querySelector('img[alt]');
      if (img) t = norm(img.getAttribute('alt'));
    }
    if (!t) t = norm(el.getAttribute('title'));
    if (!t && el.tagName === 'INPUT') t = norm(el.value);
    return t;
  };

  const all = (sel) => [...document.querySelectorAll(sel)].filter((el) => !skipped(el));

  // ---------- sections (outermost landmark blocks) ----------
  const SECTION_SEL = 'header,footer,section,article,aside,main > div,[role="region"],[role="banner"],[role="contentinfo"]';
  const sectionEls = all(SECTION_SEL).filter((el) => {
    const p = el.parentElement && el.parentElement.closest(SECTION_SEL);
    return !p;
  });
  // Key: the id if it has one (survives a heading rename), else its first heading, else a label.
  const sectionKeyOf = (el, i) => {
    if (el.id) return '#' + el.id;
    const h = el.querySelector('h1,h2,h3,h4,h5,h6');
    if (h && norm(textOf(h))) return norm(textOf(h));
    const label = norm(el.getAttribute('aria-label'));
    if (label) return label;
    const tag = el.tagName.toLowerCase();
    if (tag === 'header' || el.getAttribute('role') === 'banner') return '(header)';
    if (tag === 'footer' || el.getAttribute('role') === 'contentinfo') return '(footer)';
    return `(${tag} ${i + 1})`;
  };
  const sections = sectionEls.map((el, i) => {
    const h = el.querySelector('h1,h2,h3,h4,h5,h6');
    return { key: sectionKeyOf(el, i), tag: el.tagName.toLowerCase(), id: el.id || '', heading: h ? norm(textOf(h)) : '' };
  });
  const sectionOf = (el) => {
    const i = sectionEls.findIndex((s) => s.contains(el));
    return i < 0 ? '' : sections[i].key;
  };

  // ---------- headings (tree via parent path) ----------
  const stack = [];
  const headings = all('h1,h2,h3,h4,h5,h6').map((el) => {
    const level = Number(el.tagName[1]);
    const text = norm(textOf(el));
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].text : '';
    stack.push({ level, text });
    return { level, text, parent, section: sectionOf(el), hidden: isHidden(el) };
  }).filter((h) => h.text);

  // ---------- nav ----------
  const inNav = (el) => !!el.closest('nav,[role="navigation"]');
  const dedupe = (items, keyFn) => {
    const m = new Map();
    for (const it of items) {
      const k = keyFn(it);
      if (!m.has(k)) m.set(k, it);
      else if (!it.hidden) m.get(k).hidden = false;
    }
    return [...m.values()];
  };
  const nav = dedupe(all('nav a[href],[role="navigation"] a[href]').map((el) => ({
    text: accText(el), href: normHref(el.getAttribute('href')), hidden: isHidden(el),
  })), (x) => x.href + '|' + x.text);

  // ---------- CTAs ----------
  const CTA_SEL = 'button,[role="button"],input[type="submit"],input[type="button"],a[data-cta],a[class*="btn"],a[class*="button"],a[class*="cta"],a[class*="Button"],a[class*="Btn"],a[class*="CTA"]';
  const ctaEls = new Set(all(CTA_SEL));
  const ctas = dedupe([...ctaEls].filter((el) => !inNav(el)).map((el) => ({
    text: accText(el),
    href: el.tagName === 'A' ? normHref(el.getAttribute('href')) : '',
    tag: el.tagName.toLowerCase(),
    section: sectionOf(el),
    hidden: isHidden(el),
  })).filter((c) => c.text), (x) => x.href + '|' + x.text);

  // ---------- links (outside nav, not already counted as a CTA) ----------
  const links = dedupe(all('a[href]').filter((el) => !inNav(el) && !ctaEls.has(el)).map((el) => ({
    text: accText(el), href: normHref(el.getAttribute('href')), section: sectionOf(el), hidden: isHidden(el),
  })), (x) => x.href + '|' + x.text);

  // ---------- forms + fields ----------
  const labelOf = (f) => {
    let t = '';
    if (f.id) {
      const l = document.querySelector(`label[for="${CSS.escape(f.id)}"]`);
      if (l) t = norm(textOf(l));
    }
    if (!t) { const l = f.closest('label'); if (l) t = norm(textOf(l)); }
    if (!t) t = norm(f.getAttribute('aria-label'));
    if (!t) t = norm(f.getAttribute('placeholder'));
    return t;
  };
  const forms = all('form').map((form, i) => {
    const key = norm(form.getAttribute('name')) || norm(form.id) ||
      (form.getAttribute('action') ? normHref(form.getAttribute('action')) : '') || `form ${i + 1}`;
    const fields = [...form.querySelectorAll('input,select,textarea')]
      .filter((f) => !['submit', 'button', 'reset', 'image'].includes((f.getAttribute('type') || '').toLowerCase()))
      .map((f) => ({
        name: norm(f.getAttribute('name')) || norm(f.id) || labelOf(f),
        type: f.tagName === 'INPUT' ? (f.getAttribute('type') || 'text').toLowerCase() : f.tagName.toLowerCase(),
        label: labelOf(f),
        required: f.hasAttribute('required'),
      }));
    return {
      key,
      action: form.getAttribute('action') ? normHref(form.getAttribute('action')) : '',
      method: (form.getAttribute('method') || 'get').toLowerCase(),
      fields,
      hidden: isHidden(form),
    };
  });

  // ---------- images ----------
  const imgKey = (src) => {
    if (!src) return '';
    let u;
    try { u = new URL(src, pageUrl.href); } catch { return src; }
    const inner = u.searchParams.get('url'); // Next.js /_next/image?url=...
    if (inner) { try { u = new URL(inner, pageUrl.href); } catch { /* keep */ } }
    const base = decodeURIComponent(u.pathname.split('/').pop() || u.pathname);
    return base.toLowerCase();
  };
  const images = dedupe(all('img').map((el) => ({
    src: imgKey(el.getAttribute('src') || el.currentSrc || ''),
    alt: el.hasAttribute('alt') ? norm(el.getAttribute('alt')) : null,
    section: sectionOf(el),
    hidden: isHidden(el),
  })).filter((x) => x.src), (x) => x.src + '|' + x.alt);

  // ---------- text blocks ----------
  const BLOCK = new Set(['P', 'LI', 'BLOCKQUOTE', 'FIGCAPTION', 'DT', 'DD', 'TD', 'TH', 'LABEL', 'ADDRESS', 'SUMMARY', 'SMALL', 'LEGEND', 'CAPTION']);
  const NOT_TEXT = 'h1,h2,h3,h4,h5,h6,a,button,[role="button"],nav,[role="navigation"],select,option,textarea';
  const HAS_BLOCK_CHILD = 'p,li,div,section,article,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,table,form,header,footer,aside,figure';
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && norm(n.textContent));
  const textEls = all('body *').filter((el) => {
    if (el.closest(NOT_TEXT)) return false;
    if (BLOCK.has(el.tagName)) return true;
    if (el.tagName === 'DIV' || el.tagName === 'SPAN') {
      return ownText(el) && !el.querySelector(HAS_BLOCK_CHILD) &&
        !(el.parentElement && el.parentElement.closest('p,li,blockquote,figcaption,dt,dd,td,th,label,address,summary,small,legend,caption'));
    }
    return false;
  });
  const taken = new Set();
  const text = [];
  for (const el of textEls) {
    let p = el.parentElement; let nested = false;
    while (p) { if (taken.has(p)) { nested = true; break; } p = p.parentElement; }
    if (nested) continue;
    // Text that lives only in links/buttons is already covered by links/ctas.
    const clone = el.cloneNode(true);
    clone.querySelectorAll('a,button,[role="button"]').forEach((n) => n.remove());
    if (!norm(clone.textContent)) continue;
    const t = norm(textOf(el));
    if (!t) continue;
    taken.add(el);
    text.push({ text: t, section: sectionOf(el), hidden: isHidden(el) });
  }
  const textDeduped = dedupe(text, (x) => x.text);

  // ---------- meta ----------
  const meta = [];
  const addMeta = (key, value) => { if (value != null && norm(value)) meta.push({ key, value: norm(value) }); };
  addMeta('title', document.title);
  addMeta('lang', document.documentElement.getAttribute('lang'));
  for (const m of document.querySelectorAll('meta[name],meta[property]')) {
    const k = (m.getAttribute('name') || m.getAttribute('property')).toLowerCase();
    if (k === 'description' || k.startsWith('og:') || k.startsWith('twitter:') || k === 'robots') {
      addMeta(k, k.endsWith(':url') || k.endsWith(':image') ? normHref(m.getAttribute('content')) : m.getAttribute('content'));
    }
  }
  const canon = document.querySelector('link[rel="canonical"]');
  if (canon) addMeta('canonical', normHref(canon.getAttribute('href')));
  meta.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  return { meta, sections, headings, nav, ctas, links, forms, images, text: textDeduped };
}
