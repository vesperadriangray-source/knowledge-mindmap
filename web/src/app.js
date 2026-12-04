// The map editor that runs inside 知识导图.app (a WKWebView). The Swift side owns the file;
// this page owns the editing. Swift calls window.KM.*; this page reports every change with
// postMessage({type:'changed', text}) so the document always holds the latest source text.
import { marked } from 'marked';
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import * as R from './render.mjs';
import lightPlus from '@shikijs/themes/light-plus';
import darkPlus from '@shikijs/themes/dark-plus';
import typescript from '@shikijs/langs/typescript';
import javascript from '@shikijs/langs/javascript';
import tsx from '@shikijs/langs/tsx';
import jsx from '@shikijs/langs/jsx';
import python from '@shikijs/langs/python';
import shellscript from '@shikijs/langs/shellscript';
import json from '@shikijs/langs/json';
import sql from '@shikijs/langs/sql';
import html from '@shikijs/langs/html';
import css from '@shikijs/langs/css';
import java from '@shikijs/langs/java';
import c from '@shikijs/langs/c';
import cpp from '@shikijs/langs/cpp';
import golang from '@shikijs/langs/go';
import rust from '@shikijs/langs/rust';
import yaml from '@shikijs/langs/yaml';
import swift from '@shikijs/langs/swift';
import xml from '@shikijs/langs/xml';
import diff from '@shikijs/langs/diff';
import kotlin from '@shikijs/langs/kotlin';

const $ = id => document.getElementById(id);
const post = m => { try { window.webkit.messageHandlers.km.postMessage(m); } catch (e) { /* plain browser: nothing to tell */ } };
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MAX_DEPTH = 6; // heading levels # … ######

const hlReady = createHighlighterCore({ themes: [lightPlus, darkPlus], engine: createJavaScriptRegexEngine(),
  langs: [typescript, javascript, tsx, jsx, python, shellscript, json, sql, html, css, java, c, cpp, golang, rust, yaml, swift, xml, diff, kotlin] });

// ---------- document state ----------
let renderer = null, doc = null, byId = {}, rootId = null, ids = new Set();
let sel = null, open = new Set(), editable = false, lastPosted = null;
const cache = new Map(); // node id -> { key, html, warnings }
const undoStack = [], redoStack = [];
let fieldEdit = { at: 0, id: null };

const node = id => byId[id];
const cur = () => byId[sel] || byId[rootId];
const labels = () => ({ root: doc.config['label.root'], step: doc.config['label.step'], sub: doc.config['label.sub'],
  cand: doc.config['label.cand'], part: doc.config['label.part'], wrap: doc.config['label.wrap'] });

function setDoc(d, first) {
  doc = d; byId = d.byId; rootId = d.nodes[0].id; ids = new Set(d.nodes.map(n => n.id));
  for (const id of [...open]) if (!byId[id]) open.delete(id);
  if (!byId[sel]) sel = rootId;
  if (first) { open = new Set(); expandOpen(1); }
  $('ftype').innerHTML = R.NODE_TYPES.map(t => `<option value="${t}">${esc(labels()[t])}</option>`).join('');
}

// Rebuild file order, depth and parent links from the children lists after a structure change
function reflow() {
  const order = [];
  (function walk(n, depth, parent) {
    if (n.depth !== depth) { n.depth = depth; n.head = R.headingLine(n); }
    if (parent) n.parent = parent; else delete n.parent;
    order.push(n);
    n.children.forEach(c => walk(byId[c], depth + 1, n.id));
  })(byId[rootId], 1, null);
  // a heading needs a blank line above it to read well in the source
  order.forEach((n, i) => { if (i < order.length - 1 && n.md.length && n.md[n.md.length - 1].trim()) n.md.push(''); });
  doc.nodes = order; ids = new Set(order.map(n => n.id));
}

function text() { return R.serialize(doc); }
// Report the new source text to the document, then redraw
function changed(opts = {}) {
  const t = text();
  if (t !== lastPosted) { lastPosted = t; post({ type: 'changed', text: t }); }
  renderMap();
  if (!opts.keepSide) showSide();
  updateStatus();
}

// ---------- undo: whole-text snapshots, cheap at this size ----------
const snapshot = () => ({ text: text(), sel });
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 300) undoStack.shift(); redoStack.length = 0; fieldEdit.at = 0; }
// typing in a field counts as one step until the pause is longer than 1.5 s or another node is picked
function beginFieldEdit() {
  const now = Date.now();
  if (now - fieldEdit.at > 1500 || fieldEdit.id !== sel) { undoStack.push(snapshot()); redoStack.length = 0; }
  fieldEdit = { at: now, id: sel };
}
function restore(s) { setDoc(R.parseSource(s.text)); sel = byId[s.sel] ? s.sel : rootId; reveal(cur(), false); changed(); }
function undo() { if (!editable || !undoStack.length) return msg('没有可以撤销的操作'); redoStack.push(snapshot()); restore(undoStack.pop()); msg('已撤销'); }
function redo() { if (!editable || !redoStack.length) return msg('没有可以重做的操作'); undoStack.push(snapshot()); restore(redoStack.pop()); msg('已重做'); }

// ---------- rendering node bodies ----------
function rendered(n) {
  const key = n.md.join('\n');
  let c = cache.get(n.id);
  if (!c || c.key !== key) { const r = renderer.toHtml(n.md, ids); c = { key, html: r.html, warnings: r.warnings }; cache.set(n.id, c); }
  return c;
}
const badLinks = html => [...html.matchAll(/href="#node:([^"]+)"/g)].map(m => m[1]).filter(id => !ids.has(id));
function allWarnings() {
  const out = [];
  for (const n of doc.nodes) {
    const kinds = [...new Set(n.children.map(c => byId[c].type))];
    if (n.type !== 'root' && kinds.length > 1) out.push({ id: n.id, text: `同一层混放了不同类型：${kinds.map(k => labels()[k]).join('、')}` });
    const c = rendered(n);
    for (const w of c.warnings) out.push({ id: n.id, text: w });
    for (const id of badLinks(c.html)) out.push({ id: n.id, text: `链接指向不存在的节点：${id}` });
  }
  return out;
}

// ---------- the map ----------
const canvas = $('canvas'), stage = $('stage'), svg = $('edges');
const H = { root: 44, step: 48, wrap: 48, sub: 44, cand: 44, part: 40 };
const GAPX = 70, GAPY = 8, GROUP = 14;
const SANS = '-apple-system,"PingFang SC","Noto Sans SC",system-ui,sans-serif', MONO = 'ui-monospace,Menlo,monospace';
const mctx = document.createElement('canvas').getContext('2d');
const tw = (t, f) => { mctx.font = f; return mctx.measureText(t).width; };
const tfont = n => n.type === 'root' ? '700 16px ' + SANS : (n.type === 'step' || n.type === 'wrap') ? '600 15px ' + SANS
  : n.type === 'sub' ? '600 14px ' + SANS : n.type === 'part' ? (n.kind ? '12.5px ' + MONO : '13px ' + SANS) : '14px ' + SANS;
const markText = m => m === '★' ? doc.config['mark.star'] : m === '✗' ? doc.config['mark.x'] : '';
function size(n) {
  let w = tw(n.title, tfont(n)) + 40;
  if (n.mark) w += tw(markText(n.mark), '11px ' + SANS) + 20;
  if (n.kind) w += tw(n.kind, '11px ' + SANS) + 18;
  if (n.desc) w = Math.max(w, Math.min(tw(n.desc, '11px ' + SANS) + 30, 520));
  return { w: Math.ceil(Math.max(w, 70)), h: H[n.type] || 40 };
}
const dark = matchMedia('(prefers-color-scheme: dark)');
const ECOL = () => dark.matches ? { root: '#6b7480', step: '#5b7290', wrap: '#7a6f9c', sub: '#46525f', cand: '#86704f', part: '#41464d' }
  : { root: '#8a94a0', step: '#a9b8c8', wrap: '#b4a9cc', sub: '#c9d3dd', cand: '#d9c3a5', part: '#d5d9de' };
const PAL = ['#6f9480', '#7590ad', '#8f84b0', '#b8916a', '#6a9196', '#868b92', '#a07f9e', '#8494c0', '#ad7f8b', '#7a9a78'];
const kcol = k => { let h = 0; for (const ch of k) h = (h * 31 + ch.codePointAt(0)) >>> 0; return PAL[h % PAL.length]; };
const markHtml = m => m === '★' ? `<span class="mk star">${esc(markText(m))}</span>` : m === '✗' ? `<span class="mk x">${esc(markText(m))}</span>` : '';
const curve = (x1, y1, x2, y2) => `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

let flat = [], ycur = 0, tx = 24, ty = 24, zoom = 1;
const boxEl = {};
const kids = n => open.has(n.id) ? n.children.map(i => byId[i]) : [];
function place(n, d) {
  const s = size(n); n.w = s.w; n.h = s.h; n.lv = d;
  const ks = kids(n);
  if (!ks.length) { n.y = ycur; ycur += n.h + GAPY; }
  else { ks.forEach((c, i) => { if (i && d <= 1) ycur += GROUP; place(c, d + 1); }); n.y = (ks[0].y + ks[ks.length - 1].y + ks[ks.length - 1].h) / 2 - n.h / 2; }
  n.ks = ks; flat.push(n);
}
function layout() {
  ycur = 0; flat = []; place(byId[rootId], 0);
  const mw = {}; flat.forEach(n => mw[n.lv] = Math.max(mw[n.lv] || 0, n.w));
  const cx = { 0: 0 }; for (let d = 1; d <= MAX_DEPTH; d++) cx[d] = cx[d - 1] + (mw[d - 1] || 0) + GAPX;
  flat.forEach(n => n.x = cx[n.lv]);
}
function apply(anim) { stage.classList.toggle('anim', !!anim); stage.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`; }
const warnIds = () => new Set(allWarnings().map(w => w.id));
function renderMap() {
  if (!doc) return;
  layout();
  stage.querySelectorAll('.box,.dot').forEach(e => e.remove());
  for (const k in boxEl) delete boxEl[k];
  const col = ECOL(), bad = warnIds();
  let paths = '', mx = 0, my = 0;
  for (const n of flat) {
    const d = document.createElement('div');
    d.className = `box ${n.type}` + (n.type === 'part' && n.kind ? ' code' : '') + (n.tier ? ' t-' + n.tier : '') + (sel === n.id ? ' sel' : '');
    d.style.cssText = `left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px`;
    d.innerHTML = `<div class="row">${n.kind ? `<span class="k" style="background:${kcol(n.kind)}">${esc(n.kind)}</span>` : ''}<span class="t">${esc(n.title)}</span>${markHtml(n.mark)}${bad.has(n.id) ? '<span class="warnmark" title="这个节点有提醒，见底部状态栏">●</span>' : ''}</div>`
      + (n.desc ? `<div class="d">${esc(n.desc)}</div>` : '');
    d.title = n.desc || '';
    d.dataset.id = n.id;
    stage.appendChild(d); boxEl[n.id] = d;
    mx = Math.max(mx, n.x + n.w + 40); my = Math.max(my, n.y + n.h);
    if (n.children.length) {
      const on = open.has(n.id), c = col[n.type], dot = document.createElement('div');
      dot.className = 'dot' + (on ? '' : ' closed'); dot.dataset.toggle = n.id; dot.title = on ? '收起' : '展开';
      dot.style.cssText = `left:${n.x + n.w + 8}px;top:${n.y + n.h / 2 - 6}px;color:${c};border-color:${c}`;
      if (!on) dot.innerHTML = `<span class="cnt">${n.children.length}</span>`;
      stage.appendChild(dot);
    }
    for (const k of n.ks) paths += `<path fill="none" stroke="${col[n.type]}" stroke-width="${n.type === 'root' ? 2.4 : 1.6}" d="${curve(n.x + n.w + 14, n.y + n.h / 2, k.x, k.y + k.h / 2)}"/>`;
  }
  svg.setAttribute('width', mx); svg.setAttribute('height', my + 20); svg.innerHTML = paths;
  stage.style.width = mx + 'px'; stage.style.height = (my + 20) + 'px';
  updateToolbar();
}
function keepAnchor(n, fn) { const ox = n.x, oy = n.y; fn(); renderMap(); if (n.x != null) { tx += (ox - n.x) * zoom; ty += (oy - n.y) * zoom; apply(); } }
function toggle(n) { keepAnchor(n, () => open.has(n.id) ? open.delete(n.id) : open.add(n.id)); }
function expandOpen(lv) { (function w(n, d) { if (d < lv && n.children.length) { open.add(n.id); n.children.forEach(c => w(byId[c], d + 1)); } })(byId[rootId], 0); }
function expandTo(lv) { open.clear(); expandOpen(lv); renderMap(); fit(); }
function zoomAt(px, py, z) { z = Math.max(.25, Math.min(2.5, z)); tx = px - (px - tx) * z / zoom; ty = py - (py - ty) * z / zoom; zoom = z; apply(); }
function zoomBy(f) { zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, zoom * f); }
function fit() {
  const w = parseFloat(stage.style.width) || 1, h = parseFloat(stage.style.height) || 1, cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (cw < 100 || ch < 100) { requestAnimationFrame(fit); return; } // the window is not laid out yet
  zoom = Math.max(.25, Math.min(1, (cw - 60) / w, (ch - 40) / h)); tx = 24; ty = Math.max(16, (ch - h * zoom) / 2); apply(true);
}
// open every ancestor, then bring the box into view if it is outside
function reveal(n, center = true) {
  for (let p = byId[n.parent]; p; p = byId[p.parent]) open.add(p.id);
  renderMap();
  const cw = canvas.clientWidth, ch = canvas.clientHeight, x = n.x * zoom + tx, y = n.y * zoom + ty;
  if (center || x < 10 || y < 10 || x + n.w * zoom > cw - 10 || y + n.h * zoom > ch - 10) {
    tx = Math.max(20, Math.min(cw * .3, cw - n.w * zoom - 20)) - n.x * zoom; ty = ch / 2 - (n.y + n.h / 2) * zoom; apply(true);
  }
}
function select(id, opts = {}) {
  if (!byId[id]) return;
  sel = id;
  document.querySelectorAll('.box.sel').forEach(e => e.classList.remove('sel'));
  if (boxEl[id]) boxEl[id].classList.add('sel');
  if (opts.reveal) reveal(byId[id], false);
  showSide(); updateToolbar();
}
function go(id) { if (!byId[id]) return; sel = id; reveal(byId[id]); showSide(); }

// ---------- side panel ----------
let mermaidReady = false;
function runMermaid() {
  if (!window.mermaid) return;
  if (!mermaidReady) {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark.matches ? 'dark' : 'base', suppressErrorRendering: true,
      themeVariables: { fontFamily: 'PingFang SC, sans-serif', fontSize: '14px' }, flowchart: { htmlLabels: true } });
    mermaidReady = true;
  }
  const els = [...$('prev').querySelectorAll('pre.mermaid:not([data-processed])')];
  if (els.length) mermaid.run({ nodes: els }).catch(e => setFieldWarn(['图画不出来：' + String(e && e.message || e).split('\n')[0]], true));
}
const bodyText = md => { const a = md.slice(); while (a.length && !a[0].trim()) a.shift(); while (a.length && !a[a.length - 1].trim()) a.pop(); return a.join('\n'); };
const pathOf = n => { const p = []; for (let c = byId[n.parent]; c; c = byId[c.parent]) p.unshift(c); return p; };
function setFieldWarn(list, append) { const e = $('fwarn'); e.textContent = (append && e.textContent ? e.textContent + '\n' : '') + list.join('\n'); }
let shownId = null;
function showSide() {
  if (!doc) return;
  const n = cur(), switched = shownId !== n.id; shownId = n.id;
  $('stitle').textContent = n.title;
  $('spath').innerHTML = (pathOf(n).map(p => `<a data-go="${p.id}">${esc(p.title)}</a>`).join(' › ') || '&nbsp;') + ` · ${esc(labels()[n.type])}`;
  // never overwrite a field while the user is typing in it
  const act = document.activeElement;
  const setv = (id, v) => { if (act !== $(id) || switched) $(id).value = v; };
  setv('ftitle', n.title); setv('fdesc', n.desc); setv('fkind', n.kind);
  $('kindrow').style.display = n.type === 'part' || n.kind ? '' : 'none';
  if (act !== $('fbody') || switched) { $('fbody').value = bodyText(n.md); if (switched) { $('fbody').scrollTop = 0; } }
  const c = rendered(n);
  if (switched || act !== $('fbody')) setFieldWarn([...c.warnings, ...badLinks(c.html).map(id => '链接指向不存在的节点：' + id)]);
  $('prev').innerHTML = c.html || '<p class="empty">这一项还没有讲解。点上面的“编辑”开始写。</p>';
  $('skids').innerHTML = n.children.length ? '下一层：' + n.children.map(i => `<a data-go="${i}">${esc(byId[i].title)}</a>`).join('') : '';
  if (switched) $('sbody').scrollTop = 0;
  ['ftitle', 'fdesc', 'fkind', 'fbody'].forEach(id => $(id).disabled = !editable);
  runMermaid();
}
function setMode(edit) { document.body.classList.toggle('editmode', edit); $('medit').classList.toggle('on', edit); $('mread').classList.toggle('on', !edit); store.set('km-editmode', edit ? '1' : '0'); }

// field edits
$('ftitle').addEventListener('input', () => {
  const n = cur(), v = R.cleanTitle($('ftitle').value);
  if (!v) return msg('标题不能是空的');
  if (v === n.title) return;
  beginFieldEdit(); n.title = v; n.head = R.headingLine(n); changed({ keepSide: true }); $('stitle').textContent = v;
});
$('fdesc').addEventListener('input', () => {
  const n = cur(), v = R.cleanDesc($('fdesc').value);
  if (v === n.desc) return;
  beginFieldEdit(); R.setAttr(n, 'desc', v); changed({ keepSide: true });
});
$('fkind').addEventListener('input', () => {
  const n = cur(), v = R.cleanDesc($('fkind').value);
  if (v === n.kind) return;
  beginFieldEdit(); R.setAttr(n, 'kind', v); changed({ keepSide: true });
});
let prevTimer = null;
$('fbody').addEventListener('input', () => {
  const n = cur(), body = $('fbody').value;
  if (body === bodyText(n.md)) return;
  const lines = body.split('\n'), bad = R.bodyProblems(lines);
  if (bad.length) return setFieldWarn(['讲解里不能有带 {type=…} 属性的标题（它会变成一个新节点），这一段先没有生效：', ...bad]);
  beginFieldEdit();
  n.md = body.trim() ? ['', ...lines, ''] : [''];
  const t = text(); lastPosted = t; post({ type: 'changed', text: t });
  clearTimeout(prevTimer); prevTimer = setTimeout(() => { renderMap(); showSide(); updateStatus(); }, 200);
});
for (const id of ['ftitle', 'fdesc', 'fkind']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); canvas.focus(); } });
$('mread').onclick = () => setMode(false);
$('medit').onclick = () => { setMode(true); $('fbody').focus(); };

// ---------- structure edits ----------
const CHILD_TYPE = { root: 'step', step: 'sub', sub: 'cand', cand: 'part', part: 'part', wrap: 'sub' };
function newId() { let i = doc.nodes.length + 1; while (byId['n' + i]) i++; return 'n' + i; }
function newNode(type) {
  const id = newId(), n = { id, title: '新节点', type, mark: '', kind: '', tier: '', desc: '', md: [''], children: [], depth: 0, attrList: [['type', type], ['id', id]] };
  n.head = R.headingLine(n); byId[id] = n; return n;
}
const height = n => n.children.length ? 1 + Math.max(...n.children.map(c => height(byId[c]))) : 0;
function addChild() {
  if (!editable) return;
  const p = cur();
  if (p.depth >= MAX_DEPTH) return msg('最多六层：标题只能用 # 到 ######');
  pushUndo();
  const last = p.children.length ? byId[p.children[p.children.length - 1]].type : CHILD_TYPE[p.type];
  const n = newNode(last); p.children.push(n.id); open.add(p.id); reflow();
  sel = n.id; changed(); startRename(n.id, true);
}
function addSibling() {
  if (!editable) return;
  const s = cur();
  if (s.id === rootId) return addChild();
  pushUndo();
  const p = byId[s.parent], n = newNode(s.type);
  p.children.splice(p.children.indexOf(s.id) + 1, 0, n.id); reflow();
  sel = n.id; changed(); startRename(n.id, true);
}
function removeNode() {
  if (!editable) return;
  const s = cur();
  if (s.id === rootId) return msg('根节点不能删除');
  pushUndo();
  const p = byId[s.parent], i = p.children.indexOf(s.id);
  p.children.splice(i, 1);
  (function drop(n) { n.children.forEach(c => drop(byId[c])); delete byId[n.id]; cache.delete(n.id); open.delete(n.id); })(s);
  reflow(); sel = p.children[i] || p.children[i - 1] || p.id; changed();
  msg(`已删除“${s.title}”${s.children.length ? '和它下面的节点' : ''}，⌘Z 可以撤销`);
}
const inside = (a, b) => { for (let x = b; x; x = byId[x.parent]) if (x.id === a.id) return true; return false; }; // b is a or under a
// where: 'before' | 'after' | 'inside'
function canMove(n, t, where) {
  if (n.id === rootId || inside(n, t)) return false;
  const p = where === 'inside' ? t : byId[t.parent];
  return !!p && p.depth + 1 + height(n) <= MAX_DEPTH;
}
function moveNode(id, targetId, where) {
  const n = byId[id], t = byId[targetId];
  if (!canMove(n, t, where)) return false;
  pushUndo();
  const old = byId[n.parent]; old.children.splice(old.children.indexOf(n.id), 1);
  const p = where === 'inside' ? t : byId[t.parent];
  if (where === 'inside') p.children.push(n.id);
  else p.children.splice(p.children.indexOf(t.id) + (where === 'after' ? 1 : 0), 0, n.id);
  open.add(p.id); reflow(); sel = n.id; changed();
  return true;
}
function shift(dir) {
  const s = cur(), p = byId[s.parent];
  if (!editable || !p) return;
  const i = p.children.indexOf(s.id), j = i + dir;
  if (j < 0 || j >= p.children.length) return;
  pushUndo(); p.children.splice(i, 1); p.children.splice(j, 0, s.id); reflow(); changed();
}
function setType(t) { const n = cur(); if (!editable || n.type === t) return; pushUndo(); R.setAttr(n, 'type', t); changed(); }
function setMark(m) { const n = cur(); if (!editable) return; pushUndo(); R.setAttr(n, 'mark', n.mark === m ? '' : m); changed(); }

// rename in place
let renaming = null;
function startRename(id, fresh) {
  if (!editable) return;
  const n = byId[id]; if (!n || n.x == null) return;
  endRename(false);
  if (!boxEl[id]) reveal(n, false);
  const inp = document.createElement('input');
  inp.id = 'rename'; inp.value = n.title; inp.spellcheck = false;
  inp.style.cssText = `left:${n.x}px;top:${n.y}px;width:${Math.max(n.w, 160)}px;height:${n.h}px;font:${tfont(n)}`;
  stage.appendChild(inp); renaming = { id, fresh, inp };
  inp.focus(); inp.select();
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); endRename(true); canvas.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); endRename(false); canvas.focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); endRename(true); canvas.focus(); addChild(); }
    e.stopPropagation();
  });
  inp.addEventListener('blur', () => endRename(true));
}
function endRename(commit) {
  if (!renaming) return;
  const { id, fresh, inp } = renaming; renaming = null;
  const n = byId[id], v = R.cleanTitle(inp.value);
  inp.remove();
  if (commit && n && v && v !== n.title) { if (!fresh) pushUndo(); n.title = v; n.head = R.headingLine(n); changed(); }
}

// ---------- pointer: pan the canvas, click/drag boxes ----------
let drag = null, panning = null, justDragged = false;
const ghost = $('ghost'), dropmark = $('dropmark');
function stagePoint(e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - tx) / zoom, y: (e.clientY - r.top - ty) / zoom }; }
function hit(e) {
  const { x, y } = stagePoint(e);
  for (const n of flat) {
    if (x >= n.x && x <= n.x + n.w && y >= n.y - GAPY / 2 && y <= n.y + n.h + GAPY / 2) {
      const f = (y - n.y) / n.h;
      return { n, where: n.id === rootId ? 'inside' : f < .3 ? 'before' : f > .7 ? 'after' : 'inside' };
    }
  }
  return null;
}
function showDrop(t) {
  if (!t) { dropmark.style.display = 'none'; return; }
  const n = t.n;
  if (t.where === 'inside') { dropmark.className = 'box'; dropmark.style.cssText = `display:block;left:${n.x - 5}px;top:${n.y - 5}px;width:${n.w + 10}px;height:${n.h + 10}px`; }
  else { dropmark.className = 'line'; dropmark.style.cssText = `display:block;left:${n.x}px;top:${(t.where === 'before' ? n.y - GAPY / 2 : n.y + n.h + GAPY / 2) - 1}px;width:${n.w}px`; }
}
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.target.id === 'rename') return;
  canvas.focus({ preventScroll: true });
  const dot = e.target.closest('.dot');
  if (dot) { e.preventDefault(); toggle(byId[dot.dataset.toggle]); return; }
  const box = e.target.closest('.box');
  if (box) { drag = { id: box.dataset.id, x: e.clientX, y: e.clientY, on: false, target: null }; return; }
  panning = { x: e.clientX, y: e.clientY, tx, ty, moved: false };
});
addEventListener('pointermove', e => {
  if (drag) {
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5 || !editable || drag.id === rootId) return;
      drag.on = true; ghost.textContent = byId[drag.id].title; ghost.style.display = 'block';
      if (boxEl[drag.id]) boxEl[drag.id].classList.add('dragging');
    }
    ghost.style.left = (e.clientX + 12) + 'px'; ghost.style.top = (e.clientY + 8) + 'px';
    const t = hit(e), n = byId[drag.id];
    drag.target = t && canMove(n, t.n, t.where) ? t : null;
    showDrop(drag.target);
    return;
  }
  if (panning) {
    const dx = e.clientX - panning.x, dy = e.clientY - panning.y;
    if (!panning.moved && Math.hypot(dx, dy) < 4) return;
    panning.moved = true; canvas.classList.add('grabbing');
    tx = panning.tx + dx; ty = panning.ty + dy; apply();
  }
});
addEventListener('pointerup', () => {
  if (drag) {
    const d = drag; drag = null; ghost.style.display = 'none'; showDrop(null);
    if (d.on) {
      if (boxEl[d.id]) boxEl[d.id].classList.remove('dragging');
      if (d.target && moveNode(d.id, d.target.n.id, d.target.where)) msg(`已移动“${byId[d.id].title}”，⌘Z 可以撤销`);
      justDragged = true; setTimeout(() => justDragged = false, 0);
    } else select(d.id);
  }
  if (panning) { panning = null; canvas.classList.remove('grabbing'); }
});
canvas.addEventListener('dblclick', e => { const box = e.target.closest('.box'); if (box) startRename(box.dataset.id, false); });
canvas.addEventListener('wheel', e => {
  e.preventDefault(); const k = e.deltaMode === 1 ? 16 : 1;
  if (e.ctrlKey || e.metaKey) { const r = canvas.getBoundingClientRect(), d = Math.max(-50, Math.min(50, e.deltaY * k)); zoomAt(e.clientX - r.left, e.clientY - r.top, zoom * Math.exp(-d * .008)); }
  else { tx -= e.deltaX * k; ty -= e.deltaY * k; apply(); }
}, { passive: false });
document.addEventListener('click', e => {
  const a = e.target.closest('a'); if (!a) return;
  if (a.dataset.go) { e.preventDefault(); go(a.dataset.go); return; }
  const h = a.getAttribute('href') || '';
  if (h.startsWith('#node:')) { e.preventDefault(); go(h.slice(6)); }
});

// ---------- keyboard on the map ----------
const typing = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
document.addEventListener('keydown', e => {
  if (!doc) return;
  const mod = e.metaKey || e.ctrlKey;
  if (typing(document.activeElement)) { if (e.key === 'Escape') { document.activeElement.blur(); canvas.focus(); } return; }
  const n = cur(), sib = byId[n.parent] ? byId[n.parent].children : [n.id], i = sib.indexOf(n.id);
  let done = true;
  if (mod && e.key.toLowerCase() === 'z') e.shiftKey ? redo() : undo();
  else if (mod && e.key === 'ArrowUp') shift(-1);
  else if (mod && e.key === 'ArrowDown') shift(1);
  else if (mod) done = false; // ⌘S, ⌘O … go to the menu
  else if (e.key === 'Tab') addChild();
  else if (e.key === 'Enter') addSibling();
  else if (e.key === 'Backspace' || e.key === 'Delete') removeNode();
  else if (e.key === 'F2') startRename(n.id, false);
  else if (e.key === ' ') { if (n.children.length) toggle(n); }
  else if (e.key === 'ArrowLeft') { if (n.parent) select(n.parent, { reveal: true }); }
  else if (e.key === 'ArrowRight') { if (n.children.length) { open.add(n.id); renderMap(); select(n.children[0], { reveal: true }); } }
  else if (e.key === 'ArrowUp') { if (i > 0) select(sib[i - 1], { reveal: true }); }
  else if (e.key === 'ArrowDown') { if (i < sib.length - 1) select(sib[i + 1], { reveal: true }); }
  else done = false;
  if (done) e.preventDefault();
});

// ---------- toolbar, status bar, side panel width ----------
function updateToolbar() {
  if (!doc) return;
  const n = cur();
  $('ftype').value = n.type; $('ftype').disabled = !editable || n.id === rootId;
  $('mstar').classList.toggle('on', n.mark === '★'); $('mx').classList.toggle('on', n.mark === '✗');
  for (const id of ['addchild', 'addsib', 'mstar', 'mx']) $(id).disabled = !editable;
  $('del').disabled = !editable || n.id === rootId;
}
$('addchild').onclick = addChild; $('addsib').onclick = addSibling; $('del').onclick = removeNode;
$('ftype').onchange = () => { setType($('ftype').value); canvas.focus(); };
$('mstar').onclick = () => setMark('★'); $('mx').onclick = () => setMark('✗');
document.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => expandTo(+b.dataset.lv));
$('zi').onclick = () => zoomBy(1.2); $('zo').onclick = () => zoomBy(1 / 1.2); $('fitb').onclick = fit;
$('exportb').onclick = () => post({ type: 'export' });
let msgTimer = null;
function msg(t) { $('msg').textContent = t; clearTimeout(msgTimer); msgTimer = setTimeout(() => $('msg').textContent = '', 5000); }
function updateStatus() {
  if (!doc) return;
  const w = allWarnings();
  $('count').textContent = `${doc.nodes.length} 个节点`;
  $('warnbtn').textContent = w.length ? `${w.length} 条提醒` : '';
  $('warnlist').innerHTML = w.map(x => `<div data-go="${x.id}"><b>${esc(byId[x.id].title)}</b>${esc(x.text)}</div>`).join('');
  if (!w.length) $('warnlist').classList.remove('on');
}
$('warnbtn').onclick = () => $('warnlist').classList.toggle('on');
$('warnlist').onclick = e => { const d = e.target.closest('[data-go]'); if (d) { go(d.dataset.go); $('warnlist').classList.remove('on'); } };
(function () {
  const g = $('grip'), root = document.documentElement;
  const w0 = +store.get('km-dw'); if (w0 >= 260) root.style.setProperty('--dw', Math.min(w0, innerWidth * .6) + 'px');
  g.addEventListener('pointerdown', e => {
    e.preventDefault(); g.classList.add('on'); document.body.classList.add('resizing');
    const mv = ev => { const w = Math.max(280, Math.min(innerWidth * .7, innerWidth - ev.clientX)); root.style.setProperty('--dw', w + 'px'); store.set('km-dw', w); };
    const up = () => { g.classList.remove('on'); document.body.classList.remove('resizing'); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
})();
dark.addEventListener('change', () => { mermaidReady = false; renderMap(); shownId = null; showSide(); });
setMode(store.get('km-editmode') === '1');

// ---------- export: everything the read-only page template needs ----------
function exportParts() {
  const data = R.pageData(doc, n => rendered(n).html);
  const cfg = doc.config, title = cfg.title || byId[rootId].title;
  const names = (cfg.levels || '').split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const levelButtons = (names.length ? names : ['第一层', '第二层', '第三层'])
    .map((name, i) => `<button data-lv="${i + 1}">${esc(name)}</button>`).join('') + '<button data-lv="99">全部</button>';
  return { title, subtitle: cfg.subtitle, themeClass: 'theme-' + data.cfg.theme, levelButtons, data: R.json(data.nodes), config: R.json(data.cfg) };
}

// ---------- API for the Swift side ----------
window.KM = {
  // load a source text; keepView keeps the selection and open branches (used when the file changed on disk)
  async load(source, keepView) {
    let d;
    try { d = R.parseSource(source); }
    catch (e) {
      editable = false; doc = null;
      $('err').innerHTML = `<p>这个文件打不开成导图：它不是知识导图的源文本，或者格式有错。文件内容没有被改动。</p><pre>${esc(e.message)}</pre>
        <p>源文本的每个节点是一行带属性的标题，比如：</p><pre># 主题 {type=root; id=root}\n## 第一步 {type=step; id=s1; desc=一句话概括}</pre>`;
      $('err').classList.add('on'); post({ type: 'loadError', message: e.message }); return;
    }
    $('err').classList.remove('on');
    renderer = R.createRenderer({ hl: await hlReady, marked, config: d.config });
    cache.clear();
    const first = !keepView || !doc;
    editable = true; lastPosted = source;
    undoStack.length = 0; redoStack.length = 0;
    setDoc(d, first);
    if (first) { sel = rootId; renderMap(); fit(); } else renderMap();
    shownId = null; showSide(); updateStatus();
    post({ type: 'loaded' });
  },
  text: () => doc ? text() : null,
  msg,
  undo, redo,
  zoom: dir => dir === 0 ? fit() : zoomBy(dir > 0 ? 1.2 : 1 / 1.2),
  expandTo,
  exportParts: () => { try { return JSON.stringify(exportParts()); } catch (e) { return JSON.stringify({ error: e.message }); } },
};
post({ type: 'ready' });
