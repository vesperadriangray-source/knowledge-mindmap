// Shared by build.mjs (Node) and the in-page editor (browser bundle): parse the heading-tree source,
// render one node's Markdown to HTML, and write the source back out. No file system access here.

export const DEFAULT_CONFIG = {
  title: '', subtitle: '知识导图', own_label: '自己写的', levels: '', theme: '浅色简约',
  'label.root': '总览', 'label.step': '步骤', 'label.sub': '子项', 'label.cand': '候选做法',
  'label.part': '部件', 'label.wrap': '串起来',
  'mark.star': '★ 常见起点', 'mark.x': '✗ 一般不用',
  'tier.use': '本轮用到', 'tier.main': '', 'tier.name': '只列名字',
};
const ALIAS = { decision: 'step', tool: 'part', flow: 'wrap' };
const TYPES = new Set(['root', 'step', 'sub', 'cand', 'part', 'wrap']);
export const HEADING = /^(#{1,6}) (.+?)\s*\{([^}]*)\}\s*$/;

// ---------- parse the heading tree ----------
// Every source line lands in exactly one place (front matter, preamble, a heading, or a node body),
// so serialize() gives back the same text when nothing was edited.
export function parseSource(source) {
  const config = { ...DEFAULT_CONFIG };
  let text = source, fmRaw = '';
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (fm) {
    for (const line of fm[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) config[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    fmRaw = fm[0];
    text = text.slice(fm[0].length);
  }
  const nodes = [], stack = [], preamble = [], warnings = [];
  let fence = false, cur = null;
  for (const line of text.split('\n')) {
    if (/^```/.test(line)) fence = !fence;
    const m = !fence && line.match(HEADING);
    if (m) {
      const depth = m[1].length;
      const attrList = m[3].split(';').map(s => s.trim()).filter(Boolean).map(s => {
        const i = s.indexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
      });
      const attrs = Object.fromEntries(attrList);
      const type = ALIAS[attrs.type] || attrs.type;
      if (!TYPES.has(type)) throw new Error(`unknown type "${attrs.type}" in: ${line}`);
      if (!attrs.id) throw new Error('missing id in: ' + line);
      if (attrs.tier && !['use', 'main', 'name'].includes(attrs.tier)) throw new Error('tier must be use, main or name: ' + line);
      cur = { id: attrs.id, title: m[2].trim(), type, mark: attrs.mark || '', kind: attrs.kind || '', tier: attrs.tier || '',
              desc: attrs.desc || '', md: [], children: [], depth, head: line, attrList };
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      if (stack.length) { cur.parent = stack[stack.length - 1].id; stack[stack.length - 1].children.push(cur.id); }
      else if (nodes.length) throw new Error('more than one root heading: ' + line);
      stack.push(cur); nodes.push(cur);
      continue;
    }
    (cur ? cur.md : preamble).push(line);
  }
  if (!nodes.length) throw new Error('no nodes found: headings need a {type=...; id=...} block');
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw new Error('duplicate ids');
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]));

  // Structure check: children of one node should be one kind (all sub-items, all candidates, or all parts)
  for (const n of nodes) {
    const kinds = [...new Set(n.children.map(c => byId[c].type))];
    if (n.type !== 'root' && kinds.length > 1) warnings.push(`MIXED children under "${n.title}": ${kinds.join(', ')}`);
  }
  return { config, fmRaw, preamble, nodes, byId, warnings };
}

// ---------- write the source back ----------
// Only an edited node gets a regenerated heading line; untouched headings keep their original spelling.
export const headingLine = n => `${'#'.repeat(n.depth)} ${n.title} {${n.attrList.map(([k, v]) => `${k}=${v}`).join('; ')}}`;
// Set one attribute in place (keeping the original order), drop it when empty, and keep the node fields in step
export function setAttr(n, k, v) {
  const i = n.attrList.findIndex(a => a[0] === k);
  if (v) { if (i < 0) n.attrList.push([k, v]); else n.attrList[i] = [k, v]; }
  else if (i >= 0) n.attrList.splice(i, 1);
  if (['type', 'mark', 'kind', 'tier', 'desc'].includes(k)) n[k] = v || '';
  n.head = headingLine(n);
}
export const serialize = doc => doc.fmRaw + [...doc.preamble, ...doc.nodes.flatMap(n => [n.head, ...n.md])].join('\n');
export const NODE_TYPES = ['root', 'step', 'sub', 'cand', 'part', 'wrap'];

// Titles and one-line summaries live inside the heading line, so they cannot hold line breaks or braces,
// and a summary cannot hold an ASCII semicolon (it separates attributes)
export const cleanTitle = s => s.replace(/[\r\n]+/g, ' ').replace(/[{}]/g, '').trim();
export const cleanDesc = s => cleanTitle(s).replace(/;/g, '；');

// A node body must not contain another attributed heading, or it would split into a new node
export function bodyProblems(lines) {
  let fence = false;
  const bad = [];
  for (const l of lines) {
    if (/^```/.test(l)) fence = !fence;
    else if (!fence && HEADING.test(l)) bad.push(l);
  }
  return bad;
}

// ---------- markdown helpers ----------
// CommonMark will not close ** right after CJK punctuation such as ）, so convert bold outside code first
const boldFix = t => {
  let inFence = false;
  return t.split('\n').map(l => {
    if (/^```/.test(l)) { inFence = !inFence; return l; }
    if (inFence) return l;
    const codes = [];
    const masked = l.replace(/`[^`]*`/g, c => `\u0000${codes.push(c) - 1}\u0000`);
    return masked.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>').replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
  }).join('\n');
};
export const escHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const groupLabel = (name, config) => name === 'own' ? config.own_label
  : /(提供|给出|自带|定义|规定)$/.test(name) ? name : name + ' 提供';

// hl: a shiki highlighter with light-plus and dark-plus loaded; marked: the marked module.
// toHtml(lines, ids) returns { html, warnings, errors }; errors are links to nodes that do not exist.
export function createRenderer({ hl, marked, config }) {
  const langs = new Set(hl.getLoadedLanguages());

  // Highlight with VS Code Light+ (Dark+ in dark mode), and mark where each listed name comes from (a library / given source vs our own)
  function codeBlock(lang, code, srcSpec, warnings) {
    const groups = [], who = Object.create(null);
    for (const part of (srcSpec || '').split('|').filter(Boolean)) {
      const i = part.indexOf(':');
      const name = part.slice(0, i).trim(), list = part.slice(i + 1).split(',').map(s => s.trim()).filter(Boolean);
      const own = name === 'own', label = groupLabel(name, config);
      groups.push({ label, own, list });
      for (const id of list) who[id] = { own, label };
    }
    if (lang && lang !== 'text' && !langs.has(lang)) warnings.push(`UNKNOWN language "${lang}": shown without highlighting`);
    const useLang = langs.has(lang) ? lang : 'text';
    let html = hl.codeToHtml(code, { lang: useLang, themes: { light: 'light-plus', dark: 'dark-plus' } });
    html = html.replace(/<span style="([^"]*)">([^<]*)<\/span>/g, (all, style, t) => {
      // 名字可以带一对引号，比如 JSON 的键 "engines"
      const m = t.match(/^(\s*)(&quot;|"|'|&#39;)?([^\s:"'&]+)\2(:?)(\s*)$/);
      if (!m || !who[m[3]]) return all;
      const w = who[m[3]], q = m[2] || '';
      const lead = m[1] ? `<span style="${style}">${m[1]}</span>` : '';
      return `${lead}<span class="src ${w.own ? 'src-own' : 'src-lib'}" title="${escHtml(w.label)}" style="${style}">${q}${m[3]}${q}${m[4]}</span>${m[5]}`;
    });
    if (useLang !== 'text') for (const id of Object.keys(who))
      if (!new RegExp(`class="src [^"]*"[^>]*>(&quot;|"|'|&#39;)?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(html)) warnings.push(`UNMARKED name ${id} | block starts: ${code.split('\n')[0]}`);
    const legend = groups.length ? '<div class="srcleg">' + groups.map(g =>
      `<span class="lg ${g.own ? 'own' : 'lib'}">${escHtml(g.label)}</span>` + g.list.map(x => `<code>${escHtml(x)}</code>`).join(''))
      .join('<span class="sp"></span>') + '</div>' : '';
    return `<div class="codewrap">${html}${legend}</div>`;
  }
  function extractCode(t, warnings) {
    const outLines = [], blocks = [];
    let buf = null, info = '';
    for (const l of t.split('\n')) {
      if (buf === null && /^```/.test(l)) {
        info = l.slice(3).trim();
        if (info === 'mermaid') { outLines.push(l); buf = undefined; continue; }
        buf = []; continue;
      }
      if (buf === undefined) { outLines.push(l); if (/^```/.test(l)) buf = null; continue; }
      if (buf !== null && /^```/.test(l)) {
        const [lang, ...rest] = info.split(' ');
        const spec = (rest.join(' ').match(/src=(.*)$/) || [])[1];
        blocks.push(codeBlock(lang, buf.join('\n'), spec, warnings));
        outLines.push('', `@@CODE${blocks.length - 1}@@`, ''); buf = null; continue;
      }
      if (buf !== null) buf.push(l); else outLines.push(l);
    }
    return { text: outLines.join('\n'), blocks };
  }
  function toHtml(lines, ids) {
    const warnings = [], errors = [];
    const { text: t, blocks } = extractCode(lines.join('\n').trim(), warnings);
    let h = marked.parse(boldFix(t));
    h = h.replace(/<p>@@CODE(\d+)@@<\/p>/g, (_, i) => blocks[+i]);
    h = h.replace(/<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g, '<pre class="mermaid">$1</pre>');
    h = h.replace(/<a href="(https?:[^"]+)"/g, '<a target="_blank" rel="noopener" href="$1"');
    for (const [, id] of h.matchAll(/href="#node:([^"]+)"/g)) if (!ids.has(id)) errors.push('link to unknown node: ' + id);
    return { html: h, warnings, errors };
  }
  return { toHtml };
}

// The page data: what the map and the side panel need for every node, plus display settings
const THEMES = { '浅色简约': 'light', '简约': 'light', light: 'light', '正常': 'normal', normal: 'normal' };
export function pageData(doc, renderNode) {
  const { config, nodes } = doc;
  // display mode: 浅色简约 (default, muted colours) or 正常 (the original vivid colours)
  const theme = THEMES[config.theme];
  if (!theme) throw new Error('theme must be 浅色简约 or 正常: ' + config.theme);
  const nodeData = nodes.map(n => ({ id: n.id, title: n.title, type: n.type, mark: n.mark, kind: n.kind, tier: n.tier, desc: n.desc,
    parent: n.parent || null, children: n.children, html: renderNode(n) }));
  const labels = Object.fromEntries(['root', 'step', 'sub', 'cand', 'part', 'wrap'].map(t => [t, config['label.' + t]]));
  return { nodes: nodeData, cfg: { rootId: nodes[0].id, theme, labels, ownLabel: config.own_label,
    markStar: config['mark.star'], markX: config['mark.x'],
    tiers: { use: config['tier.use'], main: config['tier.main'], name: config['tier.name'] } } };
}
// Script-tag-safe JSON: no "</script>" or "<!--" can appear inside
export const json = o => JSON.stringify(o).replace(/</g, '\\u003c');
