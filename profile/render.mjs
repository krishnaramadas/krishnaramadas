// Draws every profile card as an animated SVG, in light and dark, into profile/cards/,
// then writes README.md. Everything is made of squares, like the contribution graph.
// GitHub shows these as images: no JavaScript, no outside files, CSS keyframes only.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const require = createRequire(import.meta.url);
const C = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const MODES = ['light', 'dark'];
const FULL = 1280;
const HALF = 630;

// ---------- data ----------
const exists = (p) => access(p).then(() => true, () => false);
const dataPath = path.join(here, 'data', 'github.json');
const real = (await exists(dataPath)) ? JSON.parse(await readFile(dataPath, 'utf8')) : null;
const data = real ?? sampleData();
const SAMPLE = !real;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleData() {
  const r = rng(20261220);
  const days = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const x = r();
    days.push({ date: d.toISOString().slice(0, 10), count: x < 0.45 ? 0 : Math.ceil((x - 0.45) * 14) });
  }
  const total = days.reduce((s, d) => s + d.count, 0);
  return {
    commits: Math.round(total * 0.8), pullRequests: 24, issues: 9, stars: 12, repos: 14, followers: 40,
    totalContributions: total, days,
    languages: {
      Python: { size: 480, color: '#3572A5' }, JavaScript: { size: 220, color: '#f1e05a' },
      'Jupyter Notebook': { size: 180, color: '#DA5B0B' }, HTML: { size: 70 }, CSS: { size: 50 },
    },
  };
}

// ---------- colours ----------
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function ramp(stops, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (stops.length - 1);
    const a = Math.floor(t), b = Math.min(stops.length - 1, a + 1), f = t - a;
    const A = hex2rgb(stops[a]), B = hex2rgb(stops[b]);
    out.push(rgb2hex(A.map((v, k) => v + (B[k] - v) * f)));
  }
  return out;
}
const lum = (h) => { const [r, g, b] = hex2rgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
const pal = (mode) => ({ ...C.colors[mode], sq: C.colors[mode].squares, seven: ramp(C.colors[mode].squares, 7) });

// ---------- text, fonts ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const CW = 0.6; // JetBrains Mono advance width, in em
const fontDir = path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json'));
const FONT = {
  400: await readFile(path.join(fontDir, 'files', 'jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(path.join(fontDir, 'files', 'jetbrains-mono-latin-700-normal.woff2')),
};
async function fontCss(body) {
  const chars = new Set(' ');
  for (const m of body.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) for (const ch of unesc(m[1].replace(/<[^>]+>/g, ''))) chars.add(ch);
  const text = [...chars].join('');
  let css = '';
  for (const w of [400, 700]) {
    const sub = await subsetFont(FONT[w], text, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${w};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
  }
  return css;
}
function wrap(s, maxChars, maxLines) {
  const words = s.split(' ');
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length <= maxChars) lines[lines.length - 1] = (cur + ' ' + w).trim();
    else lines.push(w);
  }
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '…';
  }
  return lines;
}

// ---------- svg shell + animation ----------
function motion(T) {
  const keep = (from, to) => `0%{${from}}6%{${to}}86%{${to}}94%,100%{${from}}`;
  return `
.pop,.drop,.flip{transform-box:fill-box;transform-origin:center}
.pop{animation:pop ${T}s cubic-bezier(.3,1.5,.5,1) infinite both}
@keyframes pop{${keep('opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1)')}}
.fade{animation:fade ${T}s ease-out infinite both}
@keyframes fade{${keep('opacity:0', 'opacity:1')}}
.drop{animation:drop ${T}s cubic-bezier(.3,1.4,.5,1) infinite both}
@keyframes drop{${keep('opacity:0;transform:translateY(-46px)', 'opacity:1;transform:translateY(0)')}}
.flip{animation:flip ${T}s ease-out infinite both}
@keyframes flip{${keep('opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)')}}
.rise{animation:rise ${T}s ease-out infinite both}
@keyframes rise{${keep('opacity:0;transform:translateY(10px)', 'opacity:1;transform:translateY(0)')}}`;
}
const d = (s) => `style="animation-delay:${s.toFixed(2)}s"`;

async function card({ w, h, mode, title, body, T = 12, css = '', sample = false }) {
  const p = pal(mode);
  const label = sample
    ? `<g><rect x="${w - 150}" y="18" width="128" height="26" rx="6" fill="none" stroke="${p.muted}" stroke-dasharray="3 3"/><text x="${w - 86}" y="36" text-anchor="middle" font-size="13" fill="${p.muted}">Sample data</text></g>`
    : '';
  const inner = body + label;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<style>${await fontCss(inner)}
text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace}
${motion(T)}
${css}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="16" fill="${p.card}" stroke="${p.border}"/>
${inner}
</svg>`;
}
const prompt = (p, x, y, cmd, extra = '') =>
  `<text x="${x}" y="${y}" font-size="17" fill="${p.muted}"><tspan fill="${p.sq[3]}">$</tspan> ${esc(cmd)}${extra ? `<tspan fill="${p.muted}">  ${esc(extra)}</tspan>` : ''}</text>`;

// ---------- icons ----------
const iconBySlug = Object.fromEntries(Object.values(simpleIcons).filter((v) => v && v.slug).map((v) => [v.slug, v]));
function icon(slug, x, y, size, p, mode) {
  const s = size / 24;
  const si = iconBySlug[slug];
  if (si) {
    let col = '#' + si.hex;
    if (mode === 'dark' ? lum(col) < 0.28 : lum(col) > 0.7) col = p.text;
    return `<g transform="translate(${x} ${y}) scale(${s})"><path d="${si.path}" fill="${col}"/></g>`;
  }
  const a = p.sq[3];
  const line = `fill="none" stroke="${a}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  const g = (inner) => `<g transform="translate(${x} ${y}) scale(${s})">${inner}</g>`;
  switch (slug) {
    case 'database': return g(`<ellipse cx="12" cy="5" rx="8" ry="3" ${line}/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" ${line}/>`);
    case 'chart': return g(`<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" ${line}/>`);
    case 'sparkle': return g(`<path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" ${line}/>`);
    case 'globe': return g(`<circle cx="12" cy="12" r="9.5" ${line}/><path d="M2.5 12h19M12 2.5c2.6 2.8 3.8 6 3.8 9.5s-1.2 6.7-3.8 9.5c-2.6-2.8-3.8-6-3.8-9.5s1.2-6.7 3.8-9.5z" ${line}/>`);
    case 'linkedin': return g(`<rect x="2" y="2" width="20" height="20" rx="4" fill="${a}"/><path d="M7 10v7M7 7v.01M11 17v-7M11 13c0-2 1.3-3 2.7-3s2.3 1 2.3 3v4" fill="none" stroke="${p.card}" stroke-width="2.2" stroke-linecap="round"/>`);
    default: return g(`<rect x="3" y="3" width="18" height="18" rx="4" ${line}/>`);
  }
}

// ---------- pixel font ----------
const GLYPH = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};
function pixelText(str) {
  const cells = new Set();
  [...str.toUpperCase()].forEach((ch, i) => {
    (GLYPH[ch] ?? GLYPH[' ']).split(' ').forEach((row, y) => [...row].forEach((b, x) => b === '1' && cells.add(`${i * 6 + x},${y}`)));
  });
  return { cells, cols: str.length * 6 - 1, rows: 7 };
}

// ---------- face ----------
const avatarPath = path.join(here, 'avatar.jpg');
const FACE_N = 60;
const FACE = (await exists(avatarPath)) ? await faceGrid(avatarPath) : null;
async function faceGrid(file) {
  const N = FACE_N, S = 3, M = N * S; // find the backdrop at 3x resolution, then pool down to 40x40
  const img = sharp(file).rotate().resize(M, M, { fit: 'cover', position: 'attention' }).removeAlpha();
  const rgb = await img.clone().raw().toBuffer();
  const px = (i) => [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const edge = (i) => i % M === 0 || i % M === M - 1 || i < M || i >= M * (M - 1);
  // backdrop colour = median of the edge pixels
  const edges = [];
  for (let i = 0; i < M * M; i++) if (edge(i)) edges.push(px(i));
  const med = [0, 1, 2].map((k) => edges.map((c) => c[k]).sort((a, b) => a - b)[edges.length >> 1]);
  // grow the backdrop in from the edges through smooth, backdrop-coloured pixels
  const bgHi = new Uint8Array(M * M);
  const st = [];
  for (let i = 0; i < M * M; i++) if (edge(i) && dist(px(i), med) < 60) st.push([i, i]);
  while (st.length) {
    const [i, from] = st.pop();
    if (bgHi[i]) continue;
    const c = px(i);
    if (dist(c, med) > 70 || dist(c, px(from)) > 22) continue;
    bgHi[i] = 1;
    const x = i % M, y = Math.floor(i / M);
    if (x > 0) st.push([i - 1, i]); if (x < M - 1) st.push([i + 1, i]);
    if (y > 0) st.push([i - M, i]); if (y < M - 1) st.push([i + M, i]);
  }
  const bg = new Array(N * N).fill(false);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let n = 0;
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) n += bgHi[(y * S + dy) * M + x * S + dx];
    bg[y * N + x] = n >= 5;
  }
  // keep only the largest connected shape (the person); stray bits of backdrop text become empty
  const comp = new Array(N * N).fill(-1);
  let best = -1, bestSize = 0;
  for (let s = 0, id = 0; s < N * N; s++) {
    if (bg[s] || comp[s] !== -1) continue;
    let size = 0;
    const q = [s];
    while (q.length) {
      const i = q.pop();
      if (bg[i] || comp[i] !== -1) continue;
      comp[i] = id; size++;
      const x = i % N, y = Math.floor(i / N);
      if (x > 0) q.push(i - 1); if (x < N - 1) q.push(i + 1);
      if (y > 0) q.push(i - N); if (y < N - 1) q.push(i + N);
    }
    if (size > bestSize) { bestSize = size; best = id; }
    id++;
  }
  for (let i = 0; i < N * N; i++) if (!bg[i] && comp[i] !== best) bg[i] = true;
  const vals = [...(await img.clone().resize(N, N).greyscale().normalise().raw().toBuffer())];
  const fg = vals.filter((_, i) => !bg[i]).sort((a, b) => a - b);
  const qt = (t) => fg[Math.min(fg.length - 1, Math.floor(t * fg.length))] ?? 128;
  const cuts = [1, 2, 3, 4, 5].map((k) => qt(k / 6));
  // 6 bands from dark (1) to light (6); light mode shows dark as full, dark mode shows light as full
  return vals.map((v, i) => (bg[i] ? 0 : 1 + cuts.filter((c) => v > c).length));
}

// ---------- cards ----------
async function headerCard(mode) {
  const p = pal(mode);
  const W = FULL, H = 420;
  let body = '';
  // face (or monogram) grid
  const N = FACE ? FACE_N : 40, step = 380 / N, sz = step * 0.84, fx = 34, fy = 20;
  let levels;
  if (FACE) levels = FACE.map((b) => (b === 0 ? 0 : mode === 'light' ? 7 - b : b));
  else {
    const r = rng(7);
    const initials = C.fullName.split(' ').map((s) => s[0]).join('').slice(0, 2);
    const pt = pixelText(initials);
    const S = 3, ox = Math.floor((N - pt.cols * S) / 2), oy = Math.floor((N - pt.rows * S) / 2);
    levels = Array.from({ length: N * N }, (_, i) => {
      const x = i % N, y = Math.floor(i / N);
      const gx = Math.floor((x - ox) / S), gy = Math.floor((y - oy) / S);
      const on = x >= ox && y >= oy && pt.cells.has(`${gx},${gy}`);
      return on ? 6 : r() < 0.3 ? 1 : 0;
    });
  }
  levels.forEach((lv, i) => {
    const x = i % N, y = Math.floor(i / N);
    const fill = p.seven[lv];
    body += lv === 0
      ? `<rect x="${(fx + x * step).toFixed(1)}" y="${(fy + y * step).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" rx="${(sz * 0.22).toFixed(1)}" fill="${fill}"/>`
      : `<rect class="pop" ${d(0.1 + (x + y) * (0.88 / N))} x="${(fx + x * step).toFixed(1)}" y="${(fy + y * step).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" rx="${(sz * 0.22).toFixed(1)}" fill="${fill}"/>`;
  });
  // name grid
  const name = C.name.toUpperCase().slice(0, 8);
  const pt = pixelText(name);
  const cols = pt.cols + 2, rows = pt.rows + 2;
  const nx = 470, ny = 58, area = W - nx - 40;
  const st = Math.min(18, area / cols), cs = st * 0.82;
  const r = rng(42);
  let names = '', clip = '';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const X = nx + x * st, Y = ny + y * st;
    const lv = r() < 0.72 ? 0 : 1;
    body += `<rect x="${X.toFixed(1)}" y="${Y.toFixed(1)}" width="${cs.toFixed(1)}" height="${cs.toFixed(1)}" rx="2.5" fill="${p.sq[lv]}"/>`;
    if (pt.cells.has(`${x - 1},${y - 1}`)) {
      const delay = 1.2 + (x - 1) * 0.045 + (y - 1) * 0.012;
      names += `<rect class="pop" ${d(delay)} x="${X.toFixed(1)}" y="${Y.toFixed(1)}" width="${cs.toFixed(1)}" height="${cs.toFixed(1)}" rx="2.5" fill="${p.sq[4]}"/>`;
      clip += `<rect x="${X.toFixed(1)}" y="${Y.toFixed(1)}" width="${cs.toFixed(1)}" height="${cs.toFixed(1)}" rx="2.5"/>`;
    }
  }
  const gw = cols * st;
  body += names;
  body += `<defs><clipPath id="nm">${clip}</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${mode === 'dark' ? 0.55 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  body += `<g clip-path="url(#nm)"><rect class="sweep" x="${nx - 260}" y="${ny}" width="220" height="${rows * st}" fill="url(#sw)"/></g>`;
  const css = `.sweep{animation:sweep 12s ease-in-out infinite both}
@keyframes sweep{0%,30%{transform:translateX(0)}48%,100%{transform:translateX(${(gw + 300).toFixed(0)}px)}}`;
  // role, location
  const ty = ny + rows * st + 56;
  body += `<text class="rise" ${d(2.2)} x="${nx}" y="${ty}" font-size="30" font-weight="700" fill="${p.text}">${esc(C.role)}</text>`;
  body += `<g class="rise" ${d(2.5)}><rect x="${nx}" y="${ty + 26}" width="14" height="14" rx="3" fill="${p.sq[3]}"/><text x="${nx + 26}" y="${ty + 39}" font-size="20" fill="${p.muted}">${esc(C.location)}  ·  github.com/${esc(C.username)}</text></g>`;
  return card({ w: W, h: H, mode, title: `${C.fullName}: ${C.role}, ${C.location}`, body, css });
}

async function aboutCard(mode) {
  const p = pal(mode);
  const n = C.about.length, gap = 56, top = 104;
  const H = top + (n - 1) * gap + 52;
  let body = `<circle cx="34" cy="34" r="6" fill="#FF5F57"/><circle cx="54" cy="34" r="6" fill="#FEBC2E"/><circle cx="74" cy="34" r="6" fill="#28C840"/>`;
  body += prompt(p, 100, 40, 'git log --graph --oneline', `~/${C.username}`);
  const bx = 52, L = (n - 1) * gap;
  body += `<line class="draw" x1="${bx}" y1="${top - 5}" x2="${bx}" y2="${top - 5 + L}" stroke="${p.sq[2]}" stroke-width="3" stroke-dasharray="${L}" stroke-linecap="round"/>`;
  const fs = 21, cw = fs * CW;
  C.about.forEach((c, i) => {
    const y = top + i * gap;
    const hash = createHash('sha1').update(c.message).digest('hex').slice(0, 7);
    let x = 84;
    let row = `<rect x="${bx - 8}" y="${y - 13}" width="16" height="16" rx="4" fill="${i === 0 ? p.sq[4] : p.sq[3]}"/>`;
    row += `<text x="${x}" y="${y}" font-size="${fs}" fill="${p.sq[3]}" font-weight="700">${hash}</text>`;
    x += 8 * cw;
    if (i === 0) {
      row += `<text x="${x}" y="${y}" font-size="${fs}" font-weight="700" fill="${p.sq[4]}">(HEAD -&gt; main)</text>`;
      x += 15 * cw;
    }
    row += `<text x="${x}" y="${y}" font-size="${fs}" fill="${p.text}">${esc(c.message)}</text>`;
    row += `<text x="${FULL - 40}" y="${y}" font-size="18" fill="${p.muted}" text-anchor="end">${esc(c.date)}</text>`;
    body += `<g class="rise" ${d(0.3 + i * 0.45)}>${row}</g>`;
  });
  const span = ((0.3 + (n - 1) * 0.45) / 12) * 100;
  const css = `.draw{animation:draw 12s linear infinite both}
@keyframes draw{0%{stroke-dashoffset:${L}}${Math.max(8, span).toFixed(1)}%{stroke-dashoffset:0}86%{stroke-dashoffset:0}94%,100%{stroke-dashoffset:${L}}}`;
  return card({ w: FULL, h: H, mode, title: `About: ${C.about.map((a) => a.message).join('; ')}`, body, css });
}

async function stackCard(mode) {
  const p = pal(mode);
  const per = 8, g = 16, pad = 40, tw = (FULL - pad * 2 - g * (per - 1)) / per, th = 124;
  const rows = Math.ceil(C.stack.length / per);
  const H = 72 + rows * (th + g) + 20;
  let body = prompt(p, pad, 44, 'ls ~/stack', `${C.stack.length} tools`);
  C.stack.forEach((t, i) => {
    const x = pad + (i % per) * (tw + g), y = 70 + Math.floor(i / per) * (th + g);
    body += `<g class="flip" ${d(0.2 + i * 0.12)}><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="12" fill="${p.sq[0]}" stroke="${p.border}"/>${icon(t.icon, x + tw / 2 - 22, y + 20, 44, p, mode)}<text x="${x + tw / 2}" y="${y + 100}" font-size="16" text-anchor="middle" fill="${p.text}">${esc(t.name)}</text></g>`;
  });
  return card({ w: FULL, h: H, mode, title: `Stack: ${C.stack.map((s) => s.name).join(', ')}`, body });
}

async function statsCard(mode) {
  const p = pal(mode);
  const H = 380, base = 318;
  const items = [['commits', data.commits], ['PRs', data.pullRequests], ['issues', data.issues], ['stars', data.stars], ['repos', data.repos]];
  let body = prompt(p, 36, 44, 'git stats', 'this year');
  const colW = (HALF - 60) / items.length;
  items.forEach(([label, v], j) => {
    const cx = 30 + colW * j + colW / 2;
    const blocks = Math.max(1, Math.min(13, Math.round(Math.log10(v + 1) * 4.2)));
    for (let k = 0; k < blocks; k++) {
      const y = base - (k + 1) * 17;
      const fill = k === blocks - 1 ? p.sq[4] : k > blocks * 0.5 ? p.sq[3] : p.sq[2];
      body += `<rect class="drop" ${d(0.2 + j * 0.3 + k * 0.07)} x="${cx - 32}" y="${y}" width="64" height="14" rx="3" fill="${fill}"/>`;
    }
    body += `<text class="rise" ${d(0.5 + j * 0.3 + blocks * 0.07)} x="${cx}" y="${base - blocks * 17 - 12}" font-size="24" font-weight="700" text-anchor="middle" fill="${p.text}">${v.toLocaleString('en-US')}</text>`;
    body += `<text x="${cx}" y="${base + 30}" font-size="15" text-anchor="middle" fill="${p.muted}">${label}</text>`;
  });
  body += `<line x1="30" y1="${base + 2}" x2="${HALF - 30}" y2="${base + 2}" stroke="${p.border}" stroke-width="2"/>`;
  return card({ w: HALF, h: H, mode, sample: SAMPLE, title: `GitHub stats this year: ${items.map(([l, v]) => `${v} ${l}`).join(', ')}`, body });
}

async function languagesCard(mode) {
  const p = pal(mode);
  const H = 380;
  const entries = Object.entries(data.languages).map(([n, v]) => [n, v.size]).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, e) => s + e[1], 0) || 1;
  let top = entries.slice(0, 5);
  const rest = entries.slice(5).reduce((s, e) => s + e[1], 0);
  if (rest > 0) top.push(['Other', rest]);
  // largest remainder so the squares add up to exactly 100
  const raw = top.map(([n, s]) => [n, (s / total) * 100]);
  const cnt = raw.map(([n, v]) => [n, Math.floor(v), v - Math.floor(v)]);
  let left = 100 - cnt.reduce((s, c) => s + c[1], 0);
  [...cnt].sort((a, b) => b[2] - a[2]).forEach((c) => { if (left-- > 0) c[1]++; });
  const colors = [p.sq[4], p.sq[3], p.sq[2], p.sq[1], p.muted, p.border];
  let body = prompt(p, 36, 44, 'linguist --top', '1 square = 1%');
  let idx = 0;
  const cell = 25, st = 29, gx = 36, gy = 72;
  cnt.forEach(([, c], li) => {
    for (let k = 0; k < c; k++, idx++) {
      const x = gx + (idx % 10) * st, y = gy + Math.floor(idx / 10) * st;
      body += `<rect class="pop" ${d(0.2 + idx * 0.035)} x="${x}" y="${y}" width="${cell}" height="${cell}" rx="4" fill="${colors[li]}"/>`;
    }
  });
  cnt.forEach(([n, c], li) => {
    const y = 92 + li * 40;
    body += `<g class="rise" ${d(0.4 + li * 0.25)}><rect x="352" y="${y - 15}" width="18" height="18" rx="4" fill="${colors[li]}"/><text x="382" y="${y}" font-size="16" fill="${p.text}">${esc(n.length > 13 ? n.slice(0, 12) + '…' : n)}</text><text x="${HALF - 30}" y="${y}" font-size="16" text-anchor="end" fill="${p.muted}">${c}%</text></g>`;
  });
  return card({ w: HALF, h: H, mode, sample: SAMPLE, title: `Languages: ${cnt.map(([n, c]) => `${n} ${c}%`).join(', ')}`, body });
}

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = null;
  days.forEach((dd, i) => {
    if (dd.count > 0) {
      if (run === 0) runStart = i;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: i };
    } else run = 0;
  });
  let cur = 0, ci = days.length - 1;
  if (days[ci] && days[ci].count === 0) ci--; // today may not have activity yet
  let curEnd = ci;
  while (ci >= 0 && days[ci].count > 0) { cur++; ci--; }
  return { longest, current: { len: cur, start: ci + 1, end: curEnd } };
}
const fmt = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

async function streakCard(mode) {
  const p = pal(mode);
  const H = 330;
  const days = data.days;
  const nz = days.map((x) => x.count).filter((c) => c > 0).sort((a, b) => a - b);
  const qt = [0.25, 0.5, 0.75].map((t) => nz[Math.floor(t * (nz.length - 1))] ?? 1);
  const level = (c) => (c === 0 ? 0 : 1 + qt.filter((q) => c > q).length);
  const { longest, current } = streaks(days);
  const first = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const cell = 13, st = 16.4, gx = 36, gy = 104;
  let body = prompt(p, 36, 44, 'git streak', 'last 12 months');
  let lastMonth = -1;
  days.forEach((dd, i) => {
    const k = i + first, col = Math.floor(k / 7), row = k % 7;
    const x = gx + col * st, y = gy + row * st;
    const m = new Date(dd.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 && m !== lastMonth) {
      lastMonth = m;
      if (col < 51 && col > 1) body += `<text x="${x}" y="${gy - 10}" font-size="12" fill="${p.muted}">${new Date(dd.date + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}</text>`;
    }
    body += `<rect class="pop" ${d(0.1 + col * 0.022)} x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cell}" height="${cell}" rx="2.5" fill="${p.sq[level(dd.count)]}"/>`;
  });
  if (longest.len > 0) {
    const stepD = Math.min(0.09, 3.2 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const k = i + first, col = Math.floor(k / 7), row = k % 7;
      const x = gx + col * st - 1.5, y = gy + row * st - 1.5;
      body += `<rect class="pop" ${d(1.6 + (i - longest.start) * stepD)} x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cell + 3}" height="${cell + 3}" rx="3.5" fill="${p.sq[4]}" stroke="${mode === 'dark' ? '#ffffff' : p.text}" stroke-opacity=".55" stroke-width="1.2"/>`;
    }
  }
  const px = 948;
  const stat = (y, big, label, sub, delay) =>
    `<g class="rise" ${d(delay)}><text x="${px}" y="${y}" font-size="32" font-weight="700" fill="${p.text}">${big}</text><text x="${px}" y="${y + 24}" font-size="15" fill="${p.text}">${label}</text><text x="${px}" y="${y + 44}" font-size="13" fill="${p.muted}">${sub}</text></g>`;
  const range = (s) => (s.len ? `${fmt(days[s.start].date)} – ${fmt(days[s.end].date)}` : 'start one today');
  body += `<line x1="${px - 30}" y1="70" x2="${px - 30}" y2="${H - 40}" stroke="${p.border}" stroke-width="2"/>`;
  body += stat(100, data.totalContributions.toLocaleString('en-US'), 'contributions', 'last 12 months', 0.6);
  body += stat(184, `${current.len} days`, 'current streak', range(current), 0.9);
  body += stat(268, `${longest.len} days`, 'longest streak', range(longest), 1.2);
  return card({ w: FULL, h: H, mode, sample: SAMPLE, T: 14, title: `${data.totalContributions} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`, body });
}

async function projectsHeading(mode) {
  const p = pal(mode);
  let body = prompt(p, 40, 52, 'ls ~/projects', `${C.projects.length} things I built`);
  for (let i = 0; i < 6; i++) body += `<rect class="pop" ${d(0.2 + i * 0.1)} x="${FULL - 40 - (6 - i) * 24}" y="34" width="18" height="18" rx="4" fill="${p.sq[1 + (i % 4)]}"/>`;
  return card({ w: FULL, h: 86, mode, title: 'Projects', body });
}

const LANG = { Python: '#3572A5', JavaScript: '#f1e05a', TypeScript: '#3178c6', 'Jupyter Notebook': '#DA5B0B', HTML: '#e34c26', CSS: '#563d7c', SQL: '#e38c00' };
async function projectCard(mode, pr, i) {
  const p = pal(mode);
  const H = 200;
  let body = '';
  for (let k = 0; k < 4; k++) body += `<rect class="pop" ${d(0.15 + k * 0.08)} x="${32 + (k % 2) * 13}" y="${30 + Math.floor(k / 2) * 13}" width="11" height="11" rx="2.5" fill="${p.sq[k === 3 ? 4 : 2 + (k % 2)]}"/>`;
  let inner = `<text x="72" y="52" font-size="24" font-weight="700" fill="${p.text}">${esc(pr.name)}</text>`;
  inner += `<text x="${HALF - 30}" y="50" font-size="20" text-anchor="end" fill="${p.muted}">↗</text>`;
  wrap(pr.description, 54, 3).forEach((ln, k) => { inner += `<text x="32" y="${92 + k * 24}" font-size="16" fill="${p.muted}">${esc(ln)}</text>`; });
  const lx = 32, ly = H - 26;
  inner += `<circle cx="${lx + 6}" cy="${ly - 5}" r="6" fill="${LANG[pr.language] ?? p.sq[3]}"/><text x="${lx + 18}" y="${ly}" font-size="14" fill="${p.text}">${esc(pr.language)}</text>`;
  let tx = lx + 18 + pr.language.length * 14 * CW + 22;
  for (const t of pr.tags) {
    const w = t.length * 13 * CW + 18;
    if (tx + w > HALF - 24) break;
    inner += `<rect x="${tx}" y="${ly - 17}" width="${w}" height="24" rx="12" fill="none" stroke="${p.sq[2]}"/><text x="${tx + w / 2}" y="${ly}" font-size="13" text-anchor="middle" fill="${p.sq[mode === 'dark' ? 4 : 4]}">${esc(t)}</text>`;
    tx += w + 8;
  }
  body += `<g class="rise" ${d(0.3 + (i % 2) * 0.2)}>${inner}</g>`;
  return card({ w: HALF, h: H, mode, title: `${pr.name}: ${pr.description}`, body });
}

async function linkCard(mode, l, i) {
  const p = pal(mode);
  const W = 300, H = 76;
  const label = esc(l.label);
  const tw = l.label.length * 20 * CW;
  const x0 = (W - (30 + 14 + tw)) / 2;
  const body = `<g class="pop" ${d(0.2 + i * 0.15)}>${icon(l.icon, x0, H / 2 - 15, 30, p, mode)}<text x="${x0 + 44}" y="${H / 2 + 7}" font-size="20" font-weight="700" fill="${p.text}">${label}</text></g>`;
  return card({ w: W, h: H, mode, title: l.label, body });
}

async function footerCard(mode) {
  const p = pal(mode);
  const H = 150, n = 44;
  let body = `<text class="fade" ${d(0.2)} x="40" y="50" font-size="19" fill="${p.text}"><tspan fill="${p.sq[3]}">$</tspan> git push origin main</text>`;
  const st = (FULL - 80 - 160) / n;
  for (let i = 0; i < n; i++) body += `<rect class="pop" ${d(0.8 + i * 0.045)} x="${40 + i * st}" y="70" width="${st - 5}" height="18" rx="3" fill="${p.sq[i === n - 1 ? 4 : 3]}"/>`;
  body += `<text class="fade" ${d(2.9)} x="${FULL - 40}" y="85" font-size="17" text-anchor="end" fill="${p.muted}">100%</text>`;
  body += `<text class="fade" ${d(3.2)} x="40" y="124" font-size="19" font-weight="700" fill="${p.sq[mode === 'dark' ? 4 : 4]}">Everything up-to-date</text>`;
  if (real) body += `<text class="fade" ${d(3.4)} x="${FULL - 40}" y="124" font-size="13" text-anchor="end" fill="${p.muted}">cards refreshed ${new Date(real.fetchedAt).toISOString().slice(0, 10)}</text>`;
  return card({ w: FULL, h: H, mode, title: 'git push origin main: Everything up-to-date', body });
}

// ---------- write ----------
const outDir = path.join(here, 'cards');
await mkdir(outDir, { recursive: true });
const jobs = [
  ['header', headerCard], ['about', aboutCard], ['stack', stackCard], ['stats', statsCard],
  ['languages', languagesCard], ['streak', streakCard], ['projects', projectsHeading], ['footer', footerCard],
  ...C.projects.map((pr, i) => [`project-${i + 1}`, (m) => projectCard(m, pr, i)]),
  ...C.links.map((l, i) => [`link-${l.label.toLowerCase()}`, (m) => linkCard(m, l, i)]),
];
for (const [name, fn] of jobs) for (const mode of MODES) await writeFile(path.join(outDir, `${name}-${mode}.svg`), await fn(mode));

const pic = (name, alt, width, href) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
  return href ? `<a href="${href}">${img}</a>` : img;
};
const ex = C.extras ?? {};
const list = (title, items) => (items?.length ? `<b>${title}</b>\n\n${items.map((s) => `- ${s}`).join('\n')}\n` : '');
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->
<div align="center">

${pic('header', `${C.fullName}: ${C.role}, ${C.location}`, '100%')}

${pic('about', 'About me, as a git log', '100%')}

${pic('stack', `My stack: ${C.stack.map((s) => s.name).join(', ')}`, '100%')}

${pic('stats', 'My GitHub stats this year', '49%')} ${pic('languages', 'The languages I write most', '49%')}

${pic('streak', 'My contribution graph and streaks', '100%')}

${pic('projects', 'Projects', '100%')}

${C.projects.map((pr, i) => pic(`project-${i + 1}`, `${pr.name}: ${pr.description}`, '49%', pr.link)).reduce((acc, s, i) => acc + s + (i % 2 ? '\n\n' : ' '), '')}
${C.links.map((l) => pic(`link-${l.label.toLowerCase()}`, l.label, '23%', l.url)).join(' ')}

${pic('footer', 'git push origin main: Everything up-to-date', '100%')}

</div>

<details>
<summary><b>Awards, certifications and education</b></summary>

${list('Awards', ex.awards)}
${list('Certifications', ex.certifications)}
${list('Education', ex.education)}
</details>
`;
await writeFile(path.join(root, 'README.md'), readme);

// local preview: the same cards in light and dark at GitHub's README width
const col = (mode, bg) => `<section style="background:${bg};padding:24px;width:830px"><h3 style="color:${mode === 'dark' ? '#e6edf3' : '#1f2328'};font:600 14px system-ui">${mode}</h3>
${readme.split('\n').filter((l) => l.includes('<picture>')).join('\n').replace(/<source[^>]*>/g, '').replace(/-light\.svg/g, `-${mode}.svg`).replace(/src="profile\//g, 'src="./').replace(/\n/g, '<br>\n')}</section>`;
await writeFile(path.join(here, 'preview.html'), `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;display:flex;gap:0;align-items:flex-start}img{vertical-align:top;margin:2px 0}</style>
${col('light', '#ffffff')}${col('dark', '#0d1117')}`);
console.log(`Rendered ${jobs.length * 2} cards (${SAMPLE ? 'sample data' : 'real data'}) and README.md`);
