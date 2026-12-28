'use strict';

/* ================= state ================= */
const state = {
  entries: [],
  nextId: 1,
  recording: true,
  preserveLog: false,
  hideDataUrls: false,
  filterText: '',
  typeFilter: 'all',
  sortKey: 'start',
  sortDir: 1,
  selectedId: null,
  detailTab: 'headers',
  bodyView: { payloadPretty: true, responsePretty: true },
  copyFormat: 'full',
  copyFields: new Set(['url', 'method', 'status', 'traceId', 'query', 'payload', 'response']),
  demo: false,
};

const TYPE_CHIPS = [
  ['all', '全部'], ['fetch', 'Fetch/XHR'], ['doc', 'Doc'], ['css', 'CSS'],
  ['js', 'JS'], ['font', 'Font'], ['img', 'Img'], ['media', 'Media'], ['other', '其他'],
];

const TYPE_GLYPH = {
  fetch: ['{}', 'tg-fetch'], doc: ['<>', 'tg-doc'], css: ['#', 'tg-css'],
  js: ['JS', 'tg-js'], img: ['▣', 'tg-img'], font: ['F', 'tg-font'],
  media: ['▶', 'tg-media'], manifest: ['M', 'tg-other'], other: ['·', 'tg-other'],
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= helpers ================= */
function mapType(har) {
  const t = har._resourceType || '';
  if (t === 'xhr' || t === 'fetch') return 'fetch';
  if (t === 'document') return 'doc';
  if (t === 'stylesheet') return 'css';
  if (t === 'script') return 'js';
  if (t === 'image') return 'img';
  if (t === 'font') return 'font';
  if (t === 'media') return 'media';
  if (t === 'manifest') return 'manifest';
  const mime = har.response?.content?.mimeType || '';
  if (/json/.test(mime)) return 'fetch';
  if (/html/.test(mime)) return 'doc';
  if (/css/.test(mime)) return 'css';
  if (/javascript/.test(mime)) return 'js';
  if (/^image\//.test(mime)) return 'img';
  if (/font/.test(mime)) return 'font';
  return 'other';
}

function fmtSize(n) {
  if (n == null || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function fmtMs(n) {
  if (n == null) return '—';
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(2)} s`;
}
function entrySize(e) {
  const ts = e.har.response?._transferSize;
  if (typeof ts === 'number' && ts > 0) return ts;
  const cs = e.har.response?.content?.size;
  return typeof cs === 'number' && cs >= 0 ? cs : null;
}
function statusClass(s) {
  if (s === 0) return 's-err';
  if (s < 300) return 's-ok';
  if (s < 400) return 's-redirect';
  return 's-err';
}
function statusPillClass(s) {
  if (s === 0 || s >= 400) return 'sp-err';
  if (s >= 300) return 'sp-warn';
  if (s >= 200) return 'sp-ok';
  return 'sp-info';
}
function nameOf(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    return { name: last + (u.search ? u.search.slice(0, 40) : ''), path: u.hostname + u.pathname };
  } catch {
    return { name: url.slice(0, 80), path: '' };
  }
}
function initiatorLabel(har) {
  const ini = har._initiator;
  if (!ini) return '其他';
  if (ini.type === 'parser' && ini.url) return nameOf(ini.url).name;
  if (ini.type === 'script') {
    const f = ini.stack?.callFrames?.find((f) => f.url);
    return f ? nameOf(f.url).name : 'script';
  }
  if (ini.type === 'preload') return 'preload';
  return ini.type || '其他';
}

function addEntry(har) {
  if (!state.recording) return;
  const url = har.request?.url || '';
  const { name, path } = nameOf(url);
  const e = {
    id: state.nextId++,
    har,
    url, name, path,
    method: har.request?.method || 'GET',
    status: har.response?.status ?? 0,
    type: mapType(har),
    start: new Date(har.startedDateTime).getTime(),
    time: har.time || 0,
    body: undefined,
    bodyEncoding: null,
    bodyError: null,
  };
  state.entries.push(e);
  markDirty();
}

function ensureBody(e) {
  if (e.body !== undefined) return Promise.resolve(e);
  return new Promise((resolve) => {
    try {
      e.har.getContent((content, encoding) => {
        e.body = content ?? null;
        e.bodyEncoding = encoding || null;
        if (content == null) e.bodyError = '此请求没有可读取的响应体（重定向、预检或已被浏览器回收）';
        resolve(e);
      });
    } catch (err) {
      e.body = null;
      e.bodyError = '响应体读取失败：' + err.message;
      resolve(e);
    }
  });
}

/* ================= filter & sort ================= */
function parseFilter(text) {
  const inc = [], exc = [], methods = [], statuses = [];
  for (const tok of text.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('-') && tok.length > 1) exc.push(tok.slice(1));
    else if (tok.startsWith('method:')) methods.push(tok.slice(7));
    else if (tok.startsWith('status:')) statuses.push(tok.slice(7));
    else inc.push(tok);
  }
  return { inc, exc, methods, statuses };
}
function matchStatus(pattern, status) {
  const s = String(status);
  if (/^[0-9]xx$/.test(pattern)) return s[0] === pattern[0];
  return s === pattern;
}
function visibleEntries() {
  const f = parseFilter(state.filterText);
  let list = state.entries.filter((e) => {
    if (state.typeFilter !== 'all' && e.type !== state.typeFilter) return false;
    if (state.hideDataUrls && e.url.startsWith('data:')) return false;
    const hay = (e.url + ' ' + e.method + ' ' + e.status).toLowerCase();
    if (f.methods.length && !f.methods.includes(e.method.toLowerCase())) return false;
    if (f.statuses.length && !f.statuses.some((p) => matchStatus(p, e.status))) return false;
    if (f.inc.some((t) => !hay.includes(t))) return false;
    if (f.exc.some((t) => hay.includes(t))) return false;
    return true;
  });
  const k = state.sortKey, d = state.sortDir;
  list = list.slice().sort((a, b) => {
    let va, vb;
    if (k === 'name') { va = a.name.toLowerCase(); vb = b.name.toLowerCase(); }
    else if (k === 'status') { va = a.status; vb = b.status; }
    else if (k === 'size') { va = entrySize(a) ?? -1; vb = entrySize(b) ?? -1; }
    else if (k === 'time') { va = a.time; vb = b.time; }
    else if (k === 'type') { va = a.type; vb = b.type; }
    else { va = a.start; vb = b.start; }
    if (va < vb) return -d;
    if (va > vb) return d;
    return a.id - b.id;
  });
  return list;
}

/* ================= render: list ================= */
let dirty = false;
function markDirty() {
  if (dirty) return;
  dirty = true;
  requestAnimationFrame(() => { dirty = false; renderList(); renderOverview(); renderStatus(); });
}

const COLS = [
  ['name', '名称', 'th-name'], ['method', '方法', 'th-method'], ['status', '状态', 'th-status'],
  ['type', '类型', 'th-type'], ['size', '大小', 'th-size'], ['time', '时间', 'th-time'],
];

function renderHead() {
  const head = $('tableHead');
  head.innerHTML = '';
  for (const [key, label, cls] of COLS) {
    const div = document.createElement('div');
    div.className = 'th ' + cls;
    div.innerHTML = esc(label) + (state.sortKey === key ? `<span class="arrow">${state.sortDir === 1 ? '▲' : '▼'}</span>` : '');
    div.onclick = () => {
      if (state.sortKey === key) state.sortDir = -state.sortDir;
      else { state.sortKey = key; state.sortDir = 1; }
      renderHead(); markDirty();
    };
    head.appendChild(div);
  }
  const wf = document.createElement('div');
  wf.className = 'th th-wf';
  wf.textContent = '瀑布';
  head.appendChild(wf);
}

function sessionSpan() {
  if (!state.entries.length) return { min: 0, max: 1 };
  let min = Infinity, max = -Infinity;
  for (const e of state.entries) {
    min = Math.min(min, e.start);
    max = Math.max(max, e.start + e.time);
  }
  return { min, max: Math.max(max, min + 1) };
}

function waterfallHTML(e, span, trackW) {
  const t = e.har.timings || {};
  const phases = [
    ['wf-block', Math.max(0, t.blocked || 0)],
    ['wf-dns', Math.max(0, t.dns || 0)],
    ['wf-connect', Math.max(0, (t.connect || 0) - Math.max(0, t.ssl || 0))],
    ['wf-ssl', Math.max(0, t.ssl || 0)],
    ['wf-send', Math.max(0, t.send || 0)],
    ['wf-wait', Math.max(0, t.wait || 0)],
    ['wf-recv', Math.max(0, t.receive || 0)],
  ].filter(([, v]) => v > 0);
  const totalPhases = phases.reduce((s, [, v]) => s + v, 0) || 1;
  const dur = Math.max(e.time, 1);
  const left = ((e.start - span.min) / (span.max - span.min)) * 100;
  const width = Math.max((dur / (span.max - span.min)) * 100, 0.8);
  const segs = phases.map(([cls, v]) =>
    `<div class="wf-seg ${cls}" style="width:${(v / totalPhases * 100).toFixed(1)}%"></div>`).join('');
  return `<div class="wf-bar" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%">${segs}</div>`;
}

function renderList() {
  const rows = $('rows');
  const list = visibleEntries();
  const span = sessionSpan();
  const frag = document.createDocumentFragment();
  for (const e of list) {
    const row = document.createElement('div');
    row.className = 'row' + (e.id === state.selectedId ? ' selected' : '') + (e.status === 0 || e.status >= 400 ? ' error' : '');
    row.dataset.id = e.id;
    const [glyph, gcls] = TYPE_GLYPH[e.type] || TYPE_GLYPH.other;
    row.innerHTML =
      `<span class="cell c-name"><span class="type-glyph ${gcls}">${esc(glyph)}</span><span title="${esc(e.url)}">${esc(e.name)}</span></span>` +
      `<span class="cell c-method m-${esc(e.method)}">${esc(e.method)}</span>` +
      `<span class="cell c-status ${statusClass(e.status)}">${e.status || '失败'}</span>` +
      `<span class="cell c-type">${esc(e.type)}</span>` +
      `<span class="cell c-size">${fmtSize(entrySize(e))}</span>` +
      `<span class="cell c-time">${fmtMs(e.time)}</span>` +
      `<span class="cell c-wf">${waterfallHTML(e, span)}</span>` +
      `<button class="row-copy" title="一键复制完整网络信息 (JSON)">` +
      `<svg viewBox="0 0 16 16" width="11" height="11"><rect x="5" y="5" width="8" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v6A1.5 1.5 0 0 0 4 10.5h.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>` +
      `</button>`;
    row.onclick = () => selectEntry(e.id);
    row.querySelector('.row-copy').onclick = async (ev) => {
      ev.stopPropagation();
      await copyFormat(e, 'full');
    };
    frag.appendChild(row);
  }
  rows.innerHTML = '';
  rows.appendChild(frag);

  const empty = $('emptyState');
  if (list.length === 0) {
    empty.style.display = 'flex';
    if (state.entries.length > 0) {
      empty.querySelector('.empty-title').textContent = '没有匹配的请求';
      empty.querySelector('.empty-sub').textContent = '试试调整过滤条件或类型筛选';
    } else {
      empty.querySelector('.empty-title').textContent = state.recording ? '正在录制网络活动…' : '录制已暂停';
      empty.querySelector('.empty-sub').textContent = state.recording ? '刷新页面或触发请求后，这里会实时出现记录' : '点击左上角红点恢复录制';
    }
  } else {
    empty.style.display = 'none';
  }
}

/* ================= render: overview ================= */
function renderOverview() {
  const cv = $('overview');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!state.entries.length) return;
  const span = sessionSpan();
  const range = span.max - span.min;
  const colors = { fetch: '#ffd166', doc: '#4da3ff', css: '#ff6ac1', js: '#ffb454', img: '#3ddc97', font: '#7c5cff', media: '#39c5cf', other: '#566080' };
  state.entries.forEach((e, i) => {
    const x = ((e.start - span.min) / range) * (w - 4) + 2;
    const bw = Math.max((e.time / range) * (w - 4), 2);
    const y = 4 + (i % 8) * 5;
    ctx.fillStyle = e.status === 0 || e.status >= 400 ? '#ff5d73' : (colors[e.type] || '#566080');
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x, y, bw, 3);
  });
  ctx.globalAlpha = 1;
}

/* ================= render: status ================= */
function renderStatus() {
  const list = visibleEntries();
  const totalBytes = state.entries.reduce((s, e) => s + (entrySize(e) || 0), 0);
  const span = sessionSpan();
  const dur = state.entries.length ? span.max - span.min : 0;
  $('statLeft').textContent =
    `${list.length} / ${state.entries.length} 个请求 · 已传输 ${fmtSize(totalBytes)} · 时间跨度 ${fmtMs(dur)}`;
  const sel = state.entries.find((e) => e.id === state.selectedId);
  $('statRight').textContent = sel
    ? `${sel.method} ${sel.name} · ${fmtSize(entrySize(sel))} · ${fmtMs(sel.time)}`
    : (state.recording ? '录制中' : '已暂停');
}

/* ================= detail ================= */
const DETAIL_TABS = [
  ['headers', '标头'], ['payload', '载荷'], ['preview', '预览'], ['response', '响应'],
  ['initiator', '启动器'], ['timing', '计时'], ['cookies', 'Cookie'], ['copy', '⧉ 复制'],
];

function selectEntry(id) {
  state.selectedId = id;
  renderList();
  renderDetail();
  renderStatus();
}

function currentEntry() {
  return state.entries.find((e) => e.id === state.selectedId) || null;
}

function renderDetail() {
  const e = currentEntry();
  const ph = $('detailPlaceholder'), dc = $('detailContent');
  if (!e) { ph.style.display = 'flex'; dc.hidden = true; return; }
  ph.style.display = 'none'; dc.hidden = false;

  dc.innerHTML =
    `<div class="detail-head">` +
    `<span class="status-pill ${statusPillClass(e.status)}">${e.status || 'FAILED'}</span>` +
    `<span class="url" title="${esc(e.url)}">${esc(e.url)}</span>` +
    `<button class="quick-copy" data-qc="curl">复制 cURL</button>` +
    `<button class="quick-copy" data-qc="full">⧉ 一键复制</button>` +
    `</div>` +
    `<div class="detail-tabs">` +
    DETAIL_TABS.map(([k, label]) =>
      `<button class="dtab${k === 'copy' ? ' copy-tab' : ''}${state.detailTab === k ? ' active' : ''}" data-tab="${k}">${esc(label)}</button>`).join('') +
    `</div>` +
    `<div class="detail-body" id="detailBody"></div>`;

  dc.querySelectorAll('.dtab').forEach((b) => {
    b.onclick = () => { state.detailTab = b.dataset.tab; renderDetail(); };
  });
  dc.querySelectorAll('.quick-copy').forEach((b) => {
    b.onclick = () => copyFormat(e, b.dataset.qc, b);
  });
  renderDetailBody(e);
}

function kvTable(pairs) {
  if (!pairs.length) return '<div class="empty-note">（无）</div>';
  return `<div class="kv">` + pairs.map(([k, v, warn]) =>
    `<div class="k">${esc(k)}</div><div class="v${warn ? ' warn-v' : ''}">${esc(v)}</div>`).join('') + `</div>`;
}

function headerPairs(list) {
  return (list || []).filter((h) => !h.name.startsWith(':')).map((h) => [h.name, h.value]);
}

function renderDetailBody(e) {
  const body = $('detailBody');
  const tab = state.detailTab;
  if (tab === 'headers') body.innerHTML = tabHeaders(e);
  else if (tab === 'payload') tabPayload(e, body);
  else if (tab === 'preview') tabPreview(e, body);
  else if (tab === 'response') tabResponse(e, body);
  else if (tab === 'initiator') body.innerHTML = tabInitiator(e);
  else if (tab === 'timing') body.innerHTML = tabTiming(e);
  else if (tab === 'cookies') body.innerHTML = tabCookies(e);
  else if (tab === 'copy') tabCopy(e, body);
}

function tabHeaders(e) {
  const h = e.har;
  const general = [
    ['请求 URL', e.url],
    ['请求方法', e.method],
    ['状态代码', `${e.status} ${h.response?.statusText || ''}`.trim(), e.status >= 400 || e.status === 0],
    ['远程地址', h.serverIPAddress || '—'],
    ['资源类型', e.type],
    ['开始时间', new Date(e.start).toLocaleString()],
  ];
  return `<div class="h-section"><div class="h-title">常规</div>${kvTable(general)}</div>` +
    `<div class="h-section"><div class="h-title">响应标头 (${(h.response?.headers || []).length})</div>${kvTable(headerPairs(h.response?.headers))}</div>` +
    `<div class="h-section"><div class="h-title">请求标头 (${(h.request?.headers || []).length})</div>${kvTable(headerPairs(h.request?.headers))}</div>`;
}

function prettyIfJSON(text, mime) {
  if (text == null) return null;
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return null; }
}

function requestPayloadText(e) {
  const pd = e.har.request?.postData;
  if (!pd) return null;
  if (pd.text != null) return pd.text;
  if (pd.params?.length) return pd.params.map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(p.value || '')}`).join('&');
  return null;
}

function tabPayload(e, body) {
  const qs = e.har.request?.queryString || [];
  const pd = e.har.request?.postData;
  const raw = requestPayloadText(e);
  if (!qs.length && raw == null) {
    body.innerHTML = '<div class="empty-note">此请求没有查询参数或请求体</div>';
    return;
  }
  let html = '';
  if (qs.length) {
    html += `<div class="h-section"><div class="h-title">查询字符串参数</div>` +
      `<table class="ptable"><tr><th>参数</th><th>值</th></tr>` +
      qs.map((q) => `<tr><td>${esc(q.name)}</td><td>${esc(decodeURIComponent(q.value || ''))}</td></tr>`).join('') +
      `</table></div>`;
  }
  if (raw != null) {
    const pretty = prettyIfJSON(raw);
    const showPretty = state.bodyView.payloadPretty && pretty != null;
    html += `<div class="h-section"><div class="h-title">请求体 ${pd?.mimeType ? `· ${esc(pd.mimeType)}` : ''}</div>` +
      `<div class="body-toolbar">` +
      (pretty != null
        ? `<button class="mini-btn ${state.bodyView.payloadPretty ? 'on' : ''}" data-bv="payload-pretty">格式化</button>` +
          `<button class="mini-btn ${!state.bodyView.payloadPretty ? 'on' : ''}" data-bv="payload-raw">原始</button>`
        : '') +
      `<button class="mini-btn" data-copy-payload>⧉ 复制请求体</button>` +
      `</div>` +
      `<div class="code-block">${esc(showPretty ? pretty : raw)}</div></div>`;
  }
  body.innerHTML = html;
  body.querySelectorAll('[data-bv]').forEach((b) => {
    b.onclick = () => { state.bodyView.payloadPretty = b.dataset.bv === 'payload-pretty'; tabPayload(e, body); };
  });
  const cp = body.querySelector('[data-copy-payload]');
  if (cp) cp.onclick = () => copyText(raw, '已复制请求体', cp);
}

function tabPreview(e, body) {
  body.innerHTML = '<div class="empty-note">正在读取响应体…</div>';
  ensureBody(e).then(() => {
    if (currentEntry()?.id !== e.id || state.detailTab !== 'preview') return;
    const mime = e.har.response?.content?.mimeType || '';
    if (e.body == null) { body.innerHTML = `<div class="empty-note">${esc(e.bodyError || '无响应体')}</div>`; return; }
    if (/^image\//.test(mime)) {
      const src = e.bodyEncoding === 'base64' ? `data:${mime};base64,${e.body}` : `data:${mime};utf8,${encodeURIComponent(e.body)}`;
      body.innerHTML = '<div class="preview-img-wrap"></div>';
      const img = document.createElement('img');
      img.alt = 'preview';
      img.src = src;
      body.firstElementChild.appendChild(img);
      return;
    }
    let parsed;
    try { parsed = JSON.parse(e.body); } catch { parsed = undefined; }
    if (parsed !== undefined) {
      body.innerHTML = '';
      body.appendChild(jsonTree(parsed, '', 0));
    } else {
      body.innerHTML = `<div class="code-block">${esc(e.body.slice(0, 200000))}</div>`;
    }
  });
}

function jsonTree(val, key, depth) {
  const wrap = document.createElement('div');
  wrap.className = 'jt';
  const keyHTML = key !== '' ? `<span class="jt-key">${esc(key)}</span>: ` : '';
  if (val !== null && typeof val === 'object') {
    const isArr = Array.isArray(val);
    const entries = isArr ? val.map((v, i) => [i, v]) : Object.entries(val);
    const open = isArr ? '[' : '{', close = isArr ? ']' : '}';
    const row = document.createElement('div');
    row.className = 'jt-row';
    const collapsed = depth >= 2 && entries.length > 0;
    row.innerHTML = `<span class="jt-toggle">${entries.length ? (collapsed ? '▸' : '▾') : ''}</span>` +
      keyHTML + `${open} <span class="jt-meta">${entries.length} 项</span>`;
    const kids = document.createElement('div');
    kids.className = 'jt-children' + (collapsed ? ' collapsed' : '');
    for (const [k, v] of entries.slice(0, 500)) kids.appendChild(jsonTree(v, String(k), depth + 1));
    const closeRow = document.createElement('div');
    closeRow.className = 'jt-row';
    closeRow.style.paddingLeft = '16px';
    closeRow.textContent = close;
    if (collapsed) closeRow.style.display = 'none';
    const toggle = () => {
      const c = kids.classList.toggle('collapsed');
      row.querySelector('.jt-toggle').textContent = c ? '▸' : '▾';
      closeRow.style.display = c ? 'none' : '';
      meta.style.display = c ? '' : 'none';
    };
    const meta = row.querySelector('.jt-meta');
    meta.style.display = collapsed ? '' : 'none';
    row.querySelector('.jt-toggle').onclick = toggle;
    meta.onclick = toggle;
    wrap.appendChild(row); wrap.appendChild(kids); wrap.appendChild(closeRow);
  } else {
    const row = document.createElement('div');
    row.className = 'jt-row';
    let vHTML;
    if (typeof val === 'string') vHTML = `<span class="jt-str">"${esc(val)}"</span>`;
    else if (typeof val === 'number') vHTML = `<span class="jt-num">${val}</span>`;
    else if (typeof val === 'boolean') vHTML = `<span class="jt-bool">${val}</span>`;
    else vHTML = `<span class="jt-null">null</span>`;
    row.innerHTML = keyHTML + vHTML;
    wrap.appendChild(row);
  }
  return wrap;
}

function tabResponse(e, body) {
  body.innerHTML = '<div class="empty-note">正在读取响应体…</div>';
  ensureBody(e).then(() => {
    if (currentEntry()?.id !== e.id || state.detailTab !== 'response') return;
    if (e.body == null) { body.innerHTML = `<div class="empty-note">${esc(e.bodyError || '无响应体')}</div>`; return; }
    const pretty = prettyIfJSON(e.body);
    const showPretty = state.bodyView.responsePretty && pretty != null;
    const text = showPretty ? pretty : e.body;
    body.innerHTML =
      `<div class="body-toolbar">` +
      (pretty != null
        ? `<button class="mini-btn ${state.bodyView.responsePretty ? 'on' : ''}" data-bv="resp-pretty">格式化</button>` +
          `<button class="mini-btn ${!state.bodyView.responsePretty ? 'on' : ''}" data-bv="resp-raw">原始</button>`
        : '') +
      `<button class="mini-btn" data-copy-resp>⧉ 复制响应体</button>` +
      `<span class="body-note">${esc(e.har.response?.content?.mimeType || '')} · ${fmtSize(e.body.length)}</span>` +
      `</div>` +
      `<div class="code-block">${esc(text.slice(0, 300000))}</div>`;
    body.querySelectorAll('[data-bv]').forEach((b) => {
      b.onclick = () => { state.bodyView.responsePretty = b.dataset.bv === 'resp-pretty'; tabResponse(e, body); };
    });
    body.querySelector('[data-copy-resp]').onclick = (ev) => copyText(e.body, '已复制响应体', ev.currentTarget);
  });
}

function tabInitiator(e) {
  const ini = e.har._initiator;
  if (!ini) return '<div class="empty-note">没有启动器信息</div>';
  let html = `<div class="h-section"><div class="h-title">请求启动器 · ${esc(ini.type || '未知')}</div>`;
  if (ini.url) html += `<div class="ini-frame"><span class="loc">${esc(ini.url)}</span>${ini.lineNumber != null ? ':' + (ini.lineNumber + 1) : ''}</div>`;
  const frames = ini.stack?.callFrames || [];
  if (frames.length) {
    html += '<div class="h-title" style="margin-top:10px">调用堆栈</div>';
    html += frames.map((f) =>
      `<div class="ini-frame"><span class="fn">${esc(f.functionName || '(anonymous)')}</span> @ <span class="loc">${esc(f.url || '')}</span>:${(f.lineNumber ?? 0) + 1}:${(f.columnNumber ?? 0) + 1}</div>`).join('');
  }
  return html + '</div>';
}

function tabTiming(e) {
  const t = e.har.timings || {};
  const ssl = Math.max(0, t.ssl || 0);
  const phases = [
    ['已停止 / 排队', Math.max(0, t.blocked || 0), '#566080'],
    ['DNS 查询', Math.max(0, t.dns || 0), '#39c5cf'],
    ['初始连接', Math.max(0, (t.connect || 0) - ssl), '#ffb454'],
    ['SSL', ssl, '#7c5cff'],
    ['已发送请求', Math.max(0, t.send || 0), '#4da3ff'],
    ['正在等待 (TTFB)', Math.max(0, t.wait || 0), '#3ddc97'],
    ['下载内容', Math.max(0, t.receive || 0), '#2b7fe0'],
  ];
  const total = Math.max(e.time, phases.reduce((s, [, v]) => s + v, 0), 1);
  let cursor = 0;
  let html = '<div class="h-section"><div class="h-title">请求耗时分解</div>';
  for (const [label, v, color] of phases) {
    if (v <= 0) continue;
    const left = (cursor / total) * 100;
    const width = Math.max((v / total) * 100, 0.5);
    html += `<div class="tm-row"><span class="tm-label">${label}</span>` +
      `<span class="tm-track"><span class="tm-bar" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%;background:${color}"></span></span>` +
      `<span class="tm-val">${fmtMs(v)}</span></div>`;
    cursor += v;
  }
  html += `<div class="tm-row tm-total"><span class="tm-label">总计</span><span class="tm-track"></span><span class="tm-val">${fmtMs(e.time)}</span></div></div>`;
  return html;
}

function cookieTable(cookies, title) {
  if (!cookies?.length) return `<div class="h-section"><div class="h-title">${title}</div><div class="empty-note">（无 Cookie）</div></div>`;
  return `<div class="h-section"><div class="h-title">${title} (${cookies.length})</div>` +
    `<table class="ptable"><tr><th>名称</th><th>值</th><th>域</th><th>路径</th><th>过期</th><th>HttpOnly</th><th>Secure</th></tr>` +
    cookies.map((c) =>
      `<tr><td>${esc(c.name)}</td><td>${esc(c.value)}</td><td>${esc(c.domain || '')}</td><td>${esc(c.path || '')}</td>` +
      `<td>${c.expires ? esc(new Date(c.expires).toLocaleString()) : '会话'}</td><td>${c.httpOnly ? '✓' : ''}</td><td>${c.secure ? '✓' : ''}</td></tr>`).join('') +
    `</table></div>`;
}
function tabCookies(e) {
  return cookieTable(e.har.request?.cookies, '请求 Cookie') + cookieTable(e.har.response?.cookies, '响应 Cookie');
}

/* ================= copy engine ================= */
const COPY_FORMATS = [
  ['full', '完整网络信息 (JSON)', '按下方勾选的字段输出，缺失自动跳过'],
  ['traceId', 'X-Trace-Id', '响应标头里的链路 ID，给后端查日志'],
  ['payload', 'POST Payload', '请求体，JSON 自动格式化'],
  ['response', '响应体', 'JSON 自动格式化'],
  ['curl', 'cURL 命令', '终端直接重放这个请求'],
  ['markdown', 'Markdown 报告', '贴语雀 / 钉钉 / PR 描述的可读格式'],
  ['url', '请求 URL', '完整含查询参数'],
];

function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function buildCurl(e) {
  const h = e.har;
  const parts = [`curl ${shq(e.url)}`];
  if (e.method !== 'GET') parts.push(`  -X ${shq(e.method)}`);
  for (const hd of h.request?.headers || []) {
    if (hd.name.startsWith(':')) continue;
    parts.push(`  -H ${shq(hd.name + ': ' + hd.value)}`);
  }
  const hasCookieHeader = (h.request?.headers || []).some((x) => x.name.toLowerCase() === 'cookie');
  if (!hasCookieHeader && h.request?.cookies?.length) {
    parts.push(`  -b ${shq(h.request.cookies.map((c) => c.name + '=' + c.value).join('; '))}`);
  }
  const body = requestPayloadText(e);
  if (body != null) parts.push(`  --data-raw ${shq(body)}`);
  parts.push('  --compressed');
  return parts.join(' \\\n');
}

function findTraceId(h) {
  const names = ['x-trace-id', 'x-traceid', 'trace-id', 'traceid'];
  for (const hd of h.response?.headers || []) {
    if (names.includes(hd.name.toLowerCase())) return hd.value;
  }
  return null;
}

const COPY_FIELDS = [
  ['url', '请求 URL'],
  ['method', '方法'],
  ['status', '状态码'],
  ['traceId', 'X-Trace-Id'],
  ['query', 'URL 参数'],
  ['payload', 'POST Payload'],
  ['response', '响应体'],
  ['reqHeaders', '请求标头'],
  ['respHeaders', '响应标头'],
  ['cookies', 'Cookie'],
  ['timing', '耗时'],
  ['initiator', '启动器'],
];
const DEFAULT_COPY_FIELDS = ['url', 'method', 'status', 'traceId', 'query', 'payload', 'response'];
const FIELDS_STORAGE_KEY = 'nc-copy-fields';

function loadCopyFields() {
  try {
    const arr = JSON.parse(localStorage.getItem(FIELDS_STORAGE_KEY));
    if (Array.isArray(arr)) {
      const valid = arr.filter((k) => COPY_FIELDS.some(([f]) => f === k));
      if (valid.length || arr.length === 0) return new Set(valid);
    }
  } catch { /* fall through */ }
  return new Set(DEFAULT_COPY_FIELDS);
}
function saveCopyFields() {
  try { localStorage.setItem(FIELDS_STORAGE_KEY, JSON.stringify([...state.copyFields])); } catch { /* ignore */ }
}

const headersObj = (list) => Object.fromEntries((list || []).filter((x) => !x.name.startsWith(':')).map((x) => [x.name, x.value]));
const fieldEmpty = (v) => v == null || v === '' || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);

async function fieldValues(e) {
  await ensureBody(e);
  const h = e.har;
  let payload = requestPayloadText(e);
  if (payload != null) { try { payload = JSON.parse(payload); } catch { /* keep text */ } }
  let respBody = e.body;
  if (respBody != null && e.bodyEncoding !== 'base64') {
    try { respBody = JSON.parse(respBody); } catch { /* keep text */ }
  }
  const query = Object.fromEntries((h.request?.queryString || []).map((q) => [q.name, q.value]));
  const cookies = {};
  if (h.request?.cookies?.length) cookies.request = h.request.cookies;
  if (h.response?.cookies?.length) cookies.response = h.response.cookies;
  return {
    url: e.url,
    method: e.method,
    status: e.status,
    traceId: findTraceId(h),
    query: Object.keys(query).length ? query : null,
    payload: payload ?? null,
    response: respBody ?? null,
    reqHeaders: h.request?.headers?.length ? headersObj(h.request.headers) : null,
    respHeaders: h.response?.headers?.length ? headersObj(h.response.headers) : null,
    cookies: Object.keys(cookies).length ? cookies : null,
    timing: e.time > 0 ? { timeMs: Math.round(e.time), ...(h.timings || {}) } : null,
    initiator: h._initiator || null,
  };
}

async function buildFull(e) {
  const vals = await fieldValues(e);
  const out = {};
  for (const [k] of COPY_FIELDS) {
    if (state.copyFields.has(k) && !fieldEmpty(vals[k])) out[k] = vals[k];
  }
  return out;
}

async function buildMarkdown(e) {
  const vals = await fieldValues(e);
  const bodyStr = (v) => typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  const lines = [`## ${e.method} ${nameOf(e.url).name}`, ''];
  const tableKeys = ['url', 'method', 'status', 'traceId'];
  const tableRows = tableKeys.filter((k) => state.copyFields.has(k) && !fieldEmpty(vals[k]));
  if (tableRows.length) {
    lines.push('| 项 | 值 |', '| --- | --- |');
    for (const k of tableRows) {
      const label = COPY_FIELDS.find(([f]) => f === k)[1];
      const v = k === 'url' ? `\`${vals[k]}\`` : String(vals[k]);
      lines.push(`| ${label} | ${v} |`);
    }
    lines.push('');
  }
  for (const [k, label] of COPY_FIELDS) {
    if (tableKeys.includes(k) || !state.copyFields.has(k) || fieldEmpty(vals[k])) continue;
    lines.push(`### ${label}`, '```json', bodyStr(vals[k]), '```', '');
  }
  return lines.join('\n').trimEnd();
}

async function generateFormat(e, fmt) {
  switch (fmt) {
    case 'full': return JSON.stringify(await buildFull(e), null, 2);
    case 'markdown': return buildMarkdown(e);
    case 'curl': return buildCurl(e);
    case 'traceId': {
      const id = findTraceId(e.har);
      if (!id) throw new Error('响应标头中没有 X-Trace-Id');
      return id;
    }
    case 'payload': {
      const raw = requestPayloadText(e);
      if (raw == null) throw new Error('此请求没有 POST 载荷');
      return prettyIfJSON(raw) ?? raw;
    }
    case 'response': {
      await ensureBody(e);
      if (e.body == null) throw new Error(e.bodyError || '无响应体');
      return prettyIfJSON(e.body) ?? e.body;
    }
    case 'url': return e.url;
    default: return '';
  }
}

async function copyText(text, msg, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  toast(ok ? (msg || '已复制到剪贴板') + ' ✓' : '复制失败，请检查剪贴板权限', !ok);
  if (ok && btn) {
    const old = btn.textContent;
    btn.textContent = '已复制 ✓';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = old; btn.classList.remove('copied'); }, 1200);
  }
  return ok;
}

async function copyFormat(e, fmt, btn) {
  if ((fmt === 'full' || fmt === 'markdown') && state.copyFields.size === 0) {
    toast('先在「定制复制内容」里勾选字段', true);
    return;
  }
  try {
    const text = await generateFormat(e, fmt);
    const label = COPY_FORMATS.find(([k]) => k === fmt)?.[1] || fmt;
    await copyText(text, `已复制${label}`, btn);
  } catch (err) {
    toast(err.message || '生成复制内容失败', true);
  }
}

let toastTimer = null;
function toast(msg, isErr) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

function tabCopy(e, body) {
  const selectedLabels = () => COPY_FIELDS.filter(([k]) => state.copyFields.has(k)).map(([, l]) => l);
  body.innerHTML =
    `<div class="copy-hero">` +
    `<div class="hero-text"><div class="hero-title">一键复制这个请求的关键网络信息</div>` +
    `<div class="hero-sub" id="heroSub"></div></div>` +
    `<button class="hero-btn" data-hero>⧉ 一键复制 (JSON)</button>` +
    `</div>` +
    `<div class="field-panel">` +
    `<div class="fp-head"><span class="fp-title">定制复制内容</span>` +
    `<span class="fp-hint">勾选的字段才进入复制结果 · 此请求没有的自动跳过</span>` +
    `<button class="mini-btn" data-fp="reset">重置默认</button>` +
    `<button class="mini-btn" data-fp="all">全选</button></div>` +
    `<div class="field-grid">` +
    COPY_FIELDS.map(([k, label]) =>
      `<button class="field-chip${state.copyFields.has(k) ? ' on' : ''}" data-field="${k}">` +
      `<span class="fc-check">✓</span>${esc(label)}<span class="fc-miss">无</span></button>`).join('') +
    `</div></div>` +
    `<div class="copy-grid">` +
    COPY_FORMATS.map(([k, name, desc]) =>
      `<div class="copy-card${state.copyFormat === k ? ' active' : ''}" data-fmt="${k}">` +
      `<div class="cc-info"><div class="cc-name">${esc(name)}</div><div class="cc-desc">${esc(desc)}</div></div>` +
      `<button class="cc-btn" data-copy="${k}">复制</button></div>`).join('') +
    `</div>` +
    `<div class="copy-preview-head"><span>内容预览</span><span class="fmt-name" id="fmtName"></span>` +
    `<span class="spacer"></span><button class="mini-btn" id="previewCopy">⧉ 复制预览内容</button></div>` +
    `<div id="copyPreview">加载中…</div>`;

  const updateHeroSub = () => {
    const labels = selectedLabels();
    $('heroSub').textContent = labels.length
      ? labels.join(' · ') + '（缺失自动跳过）'
      : '尚未勾选任何字段';
  };

  const refreshPreview = async (fmt) => {
    state.copyFormat = fmt;
    body.querySelectorAll('.copy-card').forEach((c) => c.classList.toggle('active', c.dataset.fmt === fmt));
    $('fmtName').textContent = COPY_FORMATS.find(([k]) => k === fmt)?.[1] || '';
    const pv = $('copyPreview');
    pv.textContent = '生成中…';
    try {
      const text = await generateFormat(e, fmt);
      if (state.copyFormat !== fmt || currentEntry()?.id !== e.id) return;
      pv.textContent = text.length > 100000 ? text.slice(0, 100000) + '\n…（预览已截断，复制不受影响）' : text;
    } catch (err) {
      pv.textContent = '⚠ ' + (err.message || '生成失败');
    }
  };

  const applyAvailability = (vals) => {
    body.querySelectorAll('.field-chip').forEach((chip) => {
      chip.classList.toggle('missing', fieldEmpty(vals[chip.dataset.field]));
    });
    const singleField = { traceId: 'traceId', payload: 'payload', response: 'response', url: 'url' };
    body.querySelectorAll('.copy-card').forEach((card) => {
      const fk = singleField[card.dataset.fmt];
      const missing = fk && fieldEmpty(vals[fk]);
      card.classList.toggle('unavailable', !!missing);
      const btn = card.querySelector('.cc-btn');
      btn.disabled = !!missing;
      btn.textContent = missing ? '无' : '复制';
    });
  };

  const syncChips = () => {
    body.querySelectorAll('.field-chip').forEach((c) => c.classList.toggle('on', state.copyFields.has(c.dataset.field)));
    updateHeroSub();
  };

  body.querySelectorAll('.field-chip').forEach((chip) => {
    chip.onclick = () => {
      const k = chip.dataset.field;
      if (state.copyFields.has(k)) state.copyFields.delete(k);
      else state.copyFields.add(k);
      saveCopyFields();
      syncChips();
      refreshPreview(state.copyFormat);
    };
  });
  body.querySelector('[data-fp="reset"]').onclick = () => {
    state.copyFields = new Set(DEFAULT_COPY_FIELDS);
    saveCopyFields(); syncChips(); refreshPreview(state.copyFormat);
    toast('已重置为默认字段 ✓');
  };
  body.querySelector('[data-fp="all"]').onclick = () => {
    state.copyFields = new Set(COPY_FIELDS.map(([k]) => k));
    saveCopyFields(); syncChips(); refreshPreview(state.copyFormat);
  };

  body.querySelector('[data-hero]').onclick = (ev) => copyFormat(e, 'full', ev.currentTarget);
  body.querySelectorAll('.copy-card').forEach((c) => {
    c.onclick = () => refreshPreview(c.dataset.fmt);
  });
  body.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = (ev) => { ev.stopPropagation(); if (!b.disabled) copyFormat(e, b.dataset.copy, b); };
  });
  $('previewCopy').onclick = (ev) => copyText($('copyPreview').textContent, '已复制预览内容', ev.currentTarget);

  updateHeroSub();
  refreshPreview(state.copyFormat);
  fieldValues(e).then((vals) => {
    if (currentEntry()?.id !== e.id || state.detailTab !== 'copy') return;
    applyAvailability(vals);
  });
}

/* ================= export ================= */
function exportHar() {
  const list = visibleEntries();
  if (!list.length) { toast('当前没有可导出的请求', true); return; }
  const har = {
    log: {
      version: '1.2',
      creator: { name: 'Network Copy', version: '1.0.0' },
      entries: list.map((e) => {
        const h = JSON.parse(JSON.stringify(e.har, (k, v) => typeof v === 'function' ? undefined : v));
        if (e.body !== undefined && e.body != null) {
          h.response.content = h.response.content || {};
          h.response.content.text = e.body;
          if (e.bodyEncoding) h.response.content.encoding = e.bodyEncoding;
        }
        return h;
      }),
    },
  };
  const blob = new Blob([JSON.stringify(har, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `network-copy-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.har`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`已导出 ${list.length} 个请求 ✓`);
}

/* ================= toolbar wiring ================= */
function initToolbar() {
  $('recordBtn').onclick = () => {
    state.recording = !state.recording;
    $('recordBtn').classList.toggle('recording', state.recording);
    $('recordBtn').title = state.recording ? '停止录制网络请求' : '开始录制网络请求';
    markDirty();
  };
  $('clearBtn').onclick = () => {
    state.entries = [];
    state.selectedId = null;
    renderDetail();
    markDirty();
  };
  $('preserveLog').onchange = (ev) => { state.preserveLog = ev.target.checked; };
  $('hideDataUrls').onchange = (ev) => { state.hideDataUrls = ev.target.checked; markDirty(); };
  $('exportHar').onclick = exportHar;

  const fi = $('filterInput');
  fi.oninput = () => {
    state.filterText = fi.value;
    $('filterClear').hidden = !fi.value;
    markDirty();
  };
  $('filterClear').onclick = () => { fi.value = ''; state.filterText = ''; $('filterClear').hidden = true; markDirty(); fi.focus(); };

  const chips = $('typeChips');
  for (const [key, label] of TYPE_CHIPS) {
    const b = document.createElement('button');
    b.className = 'chip' + (key === state.typeFilter ? ' active' : '');
    b.textContent = label;
    b.onclick = () => {
      state.typeFilter = key;
      chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
      markDirty();
    };
    chips.appendChild(b);
  }

  const divider = $('divider');
  divider.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    divider.classList.add('dragging');
    divider.setPointerCapture(ev.pointerId);
    const move = (e2) => {
      const mainRect = $('main').getBoundingClientRect();
      if (window.innerWidth > 860) {
        const w = Math.min(Math.max(mainRect.right - e2.clientX, 300), mainRect.width - 280);
        document.documentElement.style.setProperty('--detail-w', w + 'px');
      }
    };
    const up = () => {
      divider.classList.remove('dragging');
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('pointerup', up);
      renderOverview();
    };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', up);
  });

  document.addEventListener('keydown', (ev) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (ev.key === 'Escape') document.activeElement.blur();
      return;
    }
    if (ev.key === '/') { ev.preventDefault(); $('filterInput').focus(); return; }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const list = visibleEntries();
      if (!list.length) return;
      ev.preventDefault();
      const idx = list.findIndex((e) => e.id === state.selectedId);
      const next = ev.key === 'ArrowDown'
        ? list[Math.min(idx + 1, list.length - 1)]
        : list[Math.max(idx - 1, 0)];
      selectEntry(next.id);
      document.querySelector(`.row[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  });

  new ResizeObserver(() => renderOverview()).observe($('overview'));
}

/* ================= demo mode ================= */
function demoHar({ url, method = 'GET', status = 200, type = 'xhr', mime = 'application/json', reqBody = null, respBody = '', offset = 0, dur = 120, initiator = null, cookies = [], respCookies = [] }) {
  const start = demoEpoch + offset;
  const wait = Math.max(dur * 0.6, 5);
  const recv = Math.max(dur - wait - 4, 2);
  let u;
  try { u = new URL(url); } catch { u = new URL('https://example.com/'); }
  return {
    startedDateTime: new Date(start).toISOString(),
    time: dur,
    _resourceType: type,
    _initiator: initiator || { type: 'script', stack: { callFrames: [{ functionName: 'request', url: 'https://demo.example.com/umi.f7f1b7b4.js', lineNumber: 1, columnNumber: 88421 }] } },
    serverIPAddress: '192.0.2.10:443',
    request: {
      method, url, httpVersion: 'HTTP/2.0',
      headers: [
        { name: ':method', value: method }, { name: ':path', value: u.pathname + u.search },
        { name: 'accept', value: mime.includes('json') ? 'application/json' : '*/*' },
        { name: 'content-type', value: reqBody ? 'application/json' : 'text/plain' },
        { name: 'referer', value: 'https://demo.example.com/promotion/list' },
        { name: 'user-agent', value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0' },
        { name: 'x-c-token', value: 'DEMO-ONLY-NOT-A-SECRET' },
      ],
      queryString: [...u.searchParams.entries()].map(([name, value]) => ({ name, value })),
      cookies,
      postData: reqBody ? { mimeType: 'application/json', text: reqBody } : undefined,
      headersSize: -1, bodySize: reqBody ? reqBody.length : 0,
    },
    response: {
      status, statusText: status === 200 ? 'OK' : status === 400 ? 'Bad Request' : '',
      httpVersion: 'HTTP/2.0',
      headers: [
        { name: 'content-type', value: mime + '; charset=utf-8' },
        { name: 'date', value: new Date(start).toUTCString() },
        { name: 'server', value: 'example-server' },
        { name: 'x-request-id', value: 'req-' + Math.random().toString(36).slice(2, 10) },
        { name: 'x-trace-id', value: Array.from({ length: 24 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('') },
        { name: 'cache-control', value: 'no-cache' },
      ],
      cookies: respCookies,
      content: { size: respBody.length, mimeType: mime },
      redirectURL: '', headersSize: -1, bodySize: respBody.length,
      _transferSize: respBody.length + 220,
    },
    cache: {},
    timings: { blocked: 2, dns: -1, connect: -1, ssl: -1, send: 2, wait, receive: recv },
    getContent(cb) { cb(respBody, null); },
  };
}

let demoEpoch = Date.now() - 4200;
const CT = 'DEMO-ONLY-NOT-A-SECRET';
const demoCookie = [{ name: 'ctoken', value: CT, domain: 'demo.example.com', path: '/', httpOnly: false, secure: true }];

function seedDemo() {
  const okList = JSON.stringify({
    success: true, resultCode: 'SUCCESS',
    data: {
      total: 42, pageSize: 20, pageNum: 1,
      rows: [
        { applicationUniqueId: 'demo-campaign-01', promotionName: '双12 满300减40', status: 'ONLINE', startTime: '2026-12-01 00:00:00', endTime: '2026-12-31 23:59:59', budget: 500000 },
        { applicationUniqueId: 'demo-campaign-02', promotionName: '新客首单立减', status: 'AUDITING', startTime: '2026-12-15 00:00:00', endTime: '2027-01-15 23:59:59', budget: 120000 },
        { applicationUniqueId: 'demo-campaign-03', promotionName: '会员日免息券', status: 'DRAFT', startTime: null, endTime: null, budget: 80000 },
      ],
    },
  }, null, 2);
  const failedValidate = JSON.stringify({
    resultCode: 'FAILED', errorCode: 'PARAM_INVALD', errorMsg: '请求参数缺失或格式错误',
    msgCode: null, msgInfo: null, data: null, failed: true, unknown: false, success: false,
  }, null, 2);
  const seeds = [
    { url: 'https://demo.example.com/promotion/list', type: 'document', mime: 'text/html', respBody: '<!DOCTYPE html><html><head><title>营销投放</title></head><body><div id="root"></div></body></html>', offset: 0, dur: 380, initiator: { type: 'other' } },
    { url: 'https://demo.example.com/static/umi.25e5b639.css', type: 'stylesheet', mime: 'text/css', respBody: '.ant-btn{border-radius:6px}.promo-card{padding:16px}', offset: 420, dur: 95 },
    { url: 'https://demo.example.com/static/umi.f7f1b7b4.js', type: 'script', mime: 'application/javascript', respBody: '/* umi bundle 1.2MB */ (function(){/*…*/})();', offset: 430, dur: 620 },
    { url: 'https://demo.example.com/locales/en_US.json', mime: 'application/json', respBody: JSON.stringify({ 'menu.promotion': 'Promotion', 'list.title': 'Campaign List' }, null, 2), offset: 1150, dur: 140 },
    { url: `https://demo.example.com/api/currentUser?ctoken=${CT}`, mime: 'application/json', cookies: demoCookie, respBody: JSON.stringify({ success: true, data: { userId: '1001', userName: 'demo-user', roles: ['PROMO_ADMIN', 'AUDITOR'] } }, null, 2), offset: 1200, dur: 210 },
    { url: `https://demo.example.com/api/promotion/list?ctoken=${CT}`, method: 'POST', cookies: demoCookie, reqBody: JSON.stringify({ pageNum: 1, pageSize: 20, status: null }), respBody: okList, offset: 1350, dur: 460 },
    { url: `https://demo.example.com/api/dictionary/queryAll?ctoken=${CT}`, cookies: demoCookie, respBody: JSON.stringify({ success: true, data: { promotionStatus: ['DRAFT', 'AUDITING', 'ONLINE', 'OFFLINE'] } }, null, 2), offset: 1380, dur: 180 },
    { url: `https://demo.example.com/api/promotion/validate?applicationUniqueId=demo-campaign-01&ctoken=${CT}`, method: 'POST', status: 400, cookies: demoCookie, reqBody: JSON.stringify({ applicationUniqueId: 'demo-campaign-01' }), respBody: failedValidate, offset: 2600, dur: 340, respCookies: [{ name: 'session_refresh', value: '1', domain: 'demo.example.com', path: '/', httpOnly: true, secure: true }] },
    { url: 'https://demo.example.com/static/iconfont.8f2a.woff2', type: 'font', mime: 'font/woff2', respBody: '(binary font data)', offset: 1160, dur: 240 },
    { url: 'https://demo.example.com/static/logo.3d9c.svg', type: 'image', mime: 'image/svg+xml', respBody: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" rx="10" fill="#4da3ff"/></svg>', offset: 1170, dur: 80 },
    { url: `https://demo.example.com/api/promotion/list?ctoken=${CT}&refresh=1`, method: 'POST', cookies: demoCookie, reqBody: JSON.stringify({ pageNum: 1, pageSize: 20, status: 'ONLINE' }), respBody: okList, offset: 3200, dur: 410 },
    { url: 'https://assets.example.com/track.gif?logtype=2&spm=demo.campaign', type: 'image', mime: 'image/gif', respBody: '(1x1 gif)', offset: 3600, dur: 120, initiator: { type: 'script', stack: { callFrames: [{ functionName: 'sendBeacon', url: 'https://demo.example.com/static/umi.f7f1b7b4.js', lineNumber: 1, columnNumber: 99120 }] } } },
  ];
  for (const s of seeds) addEntry(demoHar(s));
}

let demoCounter = 0;
function demoAddOne() {
  demoCounter++;
  const last = state.entries[state.entries.length - 1];
  const offset = (last ? last.start + last.time - demoEpoch : 0) + 150 + Math.random() * 400;
  const variants = [
    { url: `https://demo.example.com/api/promotion/list?ctoken=${CT}&page=${1 + (demoCounter % 3)}`, method: 'POST', cookies: demoCookie, reqBody: JSON.stringify({ pageNum: 1 + (demoCounter % 3), pageSize: 20 }), respBody: JSON.stringify({ success: true, data: { total: 42, rows: [] } }, null, 2), dur: 200 + Math.random() * 500 },
    { url: `https://demo.example.com/api/heartbeat?ctoken=${CT}`, cookies: demoCookie, respBody: '{"success":true,"data":{"ts":' + Date.now() + '}}', dur: 60 + Math.random() * 120 },
    { url: `https://demo.example.com/api/promotion/submit?ctoken=${CT}`, method: 'POST', status: demoCounter % 2 ? 200 : 400, cookies: demoCookie, reqBody: JSON.stringify({ applicationUniqueId: 'demo-campaign-02', action: 'SUBMIT_AUDIT' }), respBody: demoCounter % 2 ? '{"success":true,"data":{"auditId":"DEMO-AUDIT-001"}}' : '{"resultCode":"FAILED","errorCode":"PARAM_INVALD","errorMsg":"请求参数缺失或格式错误","success":false}', dur: 250 + Math.random() * 400 },
  ];
  const v = variants[demoCounter % variants.length];
  addEntry(demoHar({ ...v, offset }));
}

/* ================= boot ================= */
function boot() {
  state.copyFields = loadCopyFields();
  renderHead();
  initToolbar();
  renderDetail();
  markDirty();

  const hasDevtools = typeof chrome !== 'undefined' && chrome.devtools && chrome.devtools.network;
  const wantDemo = new URLSearchParams(location.search).has('demo');
  if (hasDevtools) {
    // Explicit opt-in before registering any network listeners. A new panel
    // session starts without consent; pause/clear remain available afterwards.
    const consent = $('privacyConsent');
    const record = $('recordBtn');
    const normalRecordClick = record.onclick;
    state.recording = false;
    record.classList.remove('recording');
    record.title = '开始录制网络请求';
    record.onclick = () => consent.showModal();
    $('privacyLater').onclick = () => consent.close();
    $('privacyAccept').onclick = () => {
      chrome.devtools.network.onRequestFinished.addListener((har) => addEntry(har));
      chrome.devtools.network.onNavigated.addListener(() => {
        if (!state.preserveLog) {
          state.entries = [];
          state.selectedId = null;
          renderDetail();
          markDirty();
        }
      });
      record.onclick = normalRecordClick;
      normalRecordClick();
      consent.close();
    };
    consent.showModal();
  } else if (wantDemo) {
    state.demo = true;
    $('demoBadge').hidden = false;
    $('demoAdd').hidden = false;
    $('demoAdd').onclick = demoAddOne;
    seedDemo();
  }
}

boot();