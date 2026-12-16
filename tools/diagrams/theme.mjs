// Shared visual language for the datagrid-ha documentation diagrams.
//
// Adapted from tools/diagrams/theme.mjs in maximilianoPizarro/oil-and-gas-edge so the
// figures read as part of the same set: same palette, Red Hat typography, red-capped
// cards with white name / gold role chips, legend-style panels and gold connectors.
// Additions for this repo: cluster-member mini cards (`node`), double-headed links
// for replication, a red "core" container, a cross-site badge and legend samples.
//
// Every diagram is a stage rendered by headless Chrome, so the output is deterministic
// and the source of each figure stays reviewable. Coordinates are absolute on the stage.

/** Default stage: 16:9. Rendered at 2x by render.mjs, so the PNG is 3840x2160. */
export const STAGE = { w: 1920, h: 1080 };

export function stageSize({ width, height } = {}) {
  return { w: width ?? STAGE.w, h: height ?? STAGE.h };
}

export const COLOR = {
  bg: '#0e0e0e',
  bgEdge: '#0a0a0a',
  rule: '#ee0000',
  card: '#272727',
  cardAlt: '#2a2a2e',
  panel: '#161616',
  panelBorder: '#3c3f42',
  text: '#e0e0e0',
  textMuted: '#9a9d9f',
  white: '#ffffff',
  gold: '#c89738',
  off: '#6a6e73',
  goldText: '#e0b25c',
  ink: '#111111',
};

export const FONTS = [
  { family: 'Red Hat Display', weight: 500, file: 'RedHatDisplay-Medium.ttf' },
  { family: 'Red Hat Display', weight: 700, file: 'RedHatDisplay-Bold.ttf' },
  { family: 'Red Hat Display', weight: 900, file: 'RedHatDisplay-Black.ttf' },
  { family: 'Red Hat Text', weight: 400, file: 'RedHatText-Regular.ttf' },
  { family: 'Red Hat Text', weight: 500, file: 'RedHatText-Medium.ttf' },
  { family: 'Red Hat Text', weight: 700, file: 'RedHatText-Bold.ttf' },
  { family: 'Red Hat Mono', weight: 500, file: 'RedHatMono-Medium.ttf' },
  { family: 'Red Hat Mono', weight: 700, file: 'RedHatMono-Bold.ttf' },
];

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const html = (strings, ...values) =>
  strings.reduce((out, chunk, i) => out + chunk + (i < values.length ? values[i] ?? '' : ''), '');

/** Absolute placement helper. */
const box = ({ x, y, w, h }) =>
  `left:${x}px;top:${y}px;` + (w != null ? `width:${w}px;` : '') + (h != null ? `height:${h}px;` : '');

const iconBox = (icon, iconSize, tile) =>
  `<div class="icon ${tile ? 'tiled' : ''}" style="--s:${iconSize}px"><img src="${esc(icon)}" alt="" /></div>`;

/**
 * Product card: red cap, dark body, icon, white name chip, gold role chip.
 * Marks that are dark-on-transparent go on a white tile (`tile: true`).
 */
export function card({ x, y, w, h, icon, iconSize = 76, tile = false, name, role, note }) {
  return html`
    <div class="card" style="${box({ x, y, w, h })}">
      ${icon ? iconBox(icon, iconSize, tile) : ''}
      <div class="chips">
        ${name ? `<div class="chip-name">${esc(name)}</div>` : ''}
        ${role ? `<div class="chip-role">${esc(role)}</div>` : ''}
      </div>
      ${note ? `<div class="note">${esc(note)}</div>` : ''}
    </div>`;
}

/** Wide card with the icon on the left and stacked chips on the right. */
export function wideCard({ x, y, w, h, icon, iconSize = 72, tile = false, name, role, note }) {
  return html`
    <div class="card wide" style="${box({ x, y, w, h })}">
      ${iconBox(icon, iconSize, tile)}
      <div class="wide-body">
        <div class="chips left">
          <div class="chip-name">${esc(name)}</div>
          ${role ? `<div class="chip-role">${esc(role)}</div>` : ''}
        </div>
        ${note ? `<div class="note left">${esc(note)}</div>` : ''}
      </div>
    </div>`;
}

/** Cluster member: a small red-capped card with a mark and a name chip. */
export function node({ x, y, w, h, icon, iconSize = 36, name }) {
  return html`
    <div class="node" style="${box({ x, y, w, h })}">
      <img src="${esc(icon)}" alt="" style="width:${iconSize}px;height:${iconSize}px" />
      <div class="chip-name">${esc(name)}</div>
    </div>`;
}

/**
 * Grouping region with a caption in the top-left corner. `tone: 'core'` draws the
 * highlighted container used for the Data Grid cluster inside each site.
 */
export function panel({ x, y, w, h, label, accent = COLOR.panelBorder, tone = '', children = '' }) {
  return html`
    <div class="panel ${tone}" style="${box({ x, y, w, h })};--accent:${accent}">
      ${label ? `<div class="panel-label">${esc(label)}</div>` : ''}
    </div>
    ${children}`;
}

/** Monospace pill, used for resource names. */
export function pill({ x, y, text, tone = 'mono' }) {
  return `<div class="pill ${tone}" style="${box({ x, y })}">${esc(text)}</div>`;
}

/** Free text block. `cls` may combine: body, lede, small, head, center. */
export function text({ x, y, w, value, cls = 'body' }) {
  return `<div class="text ${cls}" style="${box({ x, y, w })}">${esc(value)}</div>`;
}

/** Red marker centred on (x, y), for a decision the figure must not let you miss. */
export function badge({ x, y, text: value }) {
  return `<div class="badge" style="left:${x}px;top:${y}px"><span class="x">&times;</span>${esc(value)}</div>`;
}

/**
 * Gold connector. `d` is an SVG path in stage coordinates; `label` is centred on
 * (lx, ly). `weight` picks the stroke: 'main' (reference size), 'thin' for short
 * hops inside a site, 'link' for node-to-node replication. `both` adds a head at
 * the start as well, for two-way traffic. `off` greys it out and dots it, for a
 * link that is designed but switched off in the current config.
 */
export function arrow({ d, label, lx, ly, dashed = false, weight = 'main', both = false, off = false }) {
  const marker = { main: 'head', thin: 'head-sm', link: 'head-xs' }[weight] + (off ? '-off' : '');
  const cls = ['flow', weight, dashed ? 'dashed' : '', off ? 'off' : ''].join(' ').replace(/\s+/g, ' ').trim();
  const start = both ? ` marker-start="url(#${marker})"` : '';
  return {
    path: `<path d="${d}" class="${cls}" marker-end="url(#${marker})"${start} />`,
    label: label ? `<div class="edge-label" style="left:${lx}px;top:${ly}px">${esc(label)}</div>` : '',
  };
}

/**
 * Orthogonal path through `points` with rounded corners of radius `r`.
 * Keeps elbow connectors (fan-outs, buses) consistent across the figure.
 */
export function elbow(points, r = 12) {
  const [first, ...rest] = points;
  let d = `M ${first[0]},${first[1]}`;
  for (let i = 0; i < rest.length; i++) {
    const [x, y] = rest[i];
    const next = rest[i + 1];
    if (!next) {
      d += ` L ${x},${y}`;
      break;
    }
    const [px, py] = i === 0 ? first : rest[i - 1];
    const inX = Math.sign(x - px);
    const inY = Math.sign(y - py);
    const outX = Math.sign(next[0] - x);
    const outY = Math.sign(next[1] - y);
    d += ` L ${x - inX * r},${y - inY * r} Q ${x},${y} ${x + outX * r},${y + outY * r}`;
  }
  return d;
}

/**
 * Assemble a figure. `size` must match the one handed to `css()` so the SVG wire
 * layer shares its coordinate space with the absolutely placed cards.
 */
export function stage({ title, subtitle, caption, logo, body, arrows = [], size = STAGE }) {
  const paths = arrows.map((a) => a.path).join('\n');
  const labels = arrows.map((a) => a.label).join('\n');
  const head = (id, w, fill = COLOR.gold) => `
          <marker id="${id}" viewBox="0 0 12 12" refX="9" refY="6" markerWidth="${w}" markerHeight="${w}" orient="auto-start-reverse">
            <path d="M 0 1 L 11 6 L 0 11 z" fill="${fill}" />
          </marker>`;
  return html`
    <div class="stage">
      <div class="rule"></div>
      <div class="head">
        <div class="heading">
          <div class="title">${esc(title)}</div>
          ${subtitle ? `<div class="subtitle">${esc(subtitle)}</div>` : ''}
        </div>
        <img class="brand" src="${esc(logo)}" alt="" />
      </div>
      ${body}
      <svg class="wires" viewBox="0 0 ${size.w} ${size.h}">
        <defs>${head('head', 7)}${head('head-sm', 5)}${head('head-xs', 4.4)}
          ${head('head-off', 7, COLOR.off)}${head('head-sm-off', 5, COLOR.off)}${head('head-xs-off', 4.4, COLOR.off)}
        </defs>
        ${paths}
      </svg>
      ${labels}
      ${caption ? `<div class="caption">${esc(caption)}</div>` : ''}
    </div>`;
}

/**
 * Page stylesheet. Type, cards and spacing match the oil-and-gas-edge set; only the
 * page, stage and wire-layer boxes scale with `size`.
 */
export function css(fontFaces, size = STAGE) {
  return `
${fontFaces}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${size.w}px; height: ${size.h}px; overflow: hidden; }
body {
  background: ${COLOR.bgEdge};
  font-family: "Red Hat Text", sans-serif;
  color: ${COLOR.text};
  -webkit-font-smoothing: antialiased;
}
.stage {
  position: relative;
  width: ${size.w}px;
  height: ${size.h}px;
  background:
    radial-gradient(130% 95% at 50% 0%, #161616 0%, ${COLOR.bg} 48%, ${COLOR.bgEdge} 100%);
  overflow: hidden;
}
.rule { position: absolute; inset: 0 0 auto 0; height: 6px; background: ${COLOR.rule}; }

/* header */
.head { position: absolute; left: 34px; right: 30px; top: 26px; display: flex; align-items: flex-start; justify-content: space-between; }
.title { font-family: "Red Hat Display", sans-serif; font-weight: 700; font-size: 27px; letter-spacing: -0.2px; color: #fff; }
.subtitle { margin-top: 5px; font-size: 14.5px; font-weight: 500; color: ${COLOR.textMuted}; }
.brand { height: 42px; width: auto; }

/* connectors: drawn above the cards so a hop into a container stays visible */
.wires { position: absolute; inset: 0; width: ${size.w}px; height: ${size.h}px; pointer-events: none; }
.flow { fill: none; stroke: ${COLOR.gold}; stroke-linecap: round; }
.flow.main { stroke-width: 5; }
.flow.thin { stroke-width: 3; }
.flow.link { stroke-width: 2.5; }
.flow.main.dashed { stroke-dasharray: 11 9; stroke-width: 4; }
.flow.thin.dashed { stroke-dasharray: 8 7; }
.flow.link.dashed { stroke-dasharray: 5 5; stroke-linecap: butt; }
.flow.off { stroke: ${COLOR.off}; stroke-dasharray: 1 7; }
.edge-label {
  position: absolute; transform: translate(-50%, -50%);
  font-family: "Red Hat Mono", monospace; font-weight: 500; font-size: 12.5px;
  color: #0f0f0f; background: ${COLOR.gold};
  padding: 3px 9px; border-radius: 4px; white-space: nowrap;
}

/* grouping regions */
.panel {
  position: absolute; border: 1px solid var(--accent); border-radius: 12px;
  background: rgba(22, 22, 22, 0.55);
}
.panel.core {
  border-width: 1.5px; background: rgba(238, 0, 0, 0.035);
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.35);
}
.panel-label {
  position: absolute; left: 18px; top: -11px;
  font-family: "Red Hat Display", sans-serif; font-weight: 700; font-size: 13px;
  letter-spacing: 0.6px; text-transform: uppercase;
  color: ${COLOR.textMuted}; background: ${COLOR.bg};
  padding: 1px 10px; border-radius: 3px; white-space: nowrap;
}
.panel.core .panel-label { color: #f2f2f2; background: #1a1212; border: 1px solid ${COLOR.rule}; top: -12px; }

/* cards */
.card {
  position: absolute; border-radius: 10px; overflow: hidden;
  background: linear-gradient(180deg, ${COLOR.card} 0%, ${COLOR.cardAlt} 100%);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.62);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 18px 14px 14px;
}
.card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 5px; background: ${COLOR.rule}; }
.card.wide { flex-direction: row; align-items: center; justify-content: flex-start; gap: 18px; padding: 16px 20px 12px; }
.wide-body { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; flex: 1; min-width: 0; }

.icon { display: flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.icon img { width: var(--s); height: var(--s); object-fit: contain; display: block; }
.icon.tiled {
  background: #fff; border-radius: 14px; padding: 9px;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
}

.chips { display: flex; flex-direction: column; align-items: center; margin-top: 14px; width: 100%; }
.chips.left { align-items: flex-start; margin-top: 0; }
.chip-name {
  background: #fff; color: ${COLOR.ink};
  font-family: "Red Hat Text", sans-serif; font-weight: 700; font-size: 14px;
  padding: 4px 12px; border-radius: 3px; text-align: center; white-space: nowrap;
}
.chip-role {
  background: ${COLOR.gold}; color: ${COLOR.ink};
  font-family: "Red Hat Text", sans-serif; font-weight: 700; font-size: 13px;
  padding: 3px 12px; border-radius: 3px; margin-top: 3px; text-align: center; white-space: nowrap;
}
.note { margin-top: 10px; font-size: 12.5px; line-height: 1.45; color: #b6b9bb; text-align: center; }
.note.left { margin-top: 0; text-align: left; }

/* cluster members */
.node {
  position: absolute; border-radius: 8px; overflow: hidden;
  background: linear-gradient(180deg, ${COLOR.card} 0%, ${COLOR.cardAlt} 100%);
  box-shadow: 0 8px 18px rgba(0, 0, 0, 0.6);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; padding-top: 6px;
}
.node::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 4px; background: ${COLOR.rule}; }
.node img { object-fit: contain; display: block; }
.node .chip-name { font-size: 13px; padding: 3px 10px; }

/* loose elements */
.pill {
  position: absolute;
  font-family: "Red Hat Mono", monospace; font-weight: 500; font-size: 13px;
  color: #e6e6e6; background: #121212; border: 1px solid ${COLOR.panelBorder};
  border-left: 3px solid ${COLOR.gold};
  padding: 7px 13px; border-radius: 5px; white-space: nowrap;
}
.pill.plain { border-left-color: ${COLOR.panelBorder}; }

.badge {
  position: absolute; transform: translate(-50%, -50%);
  display: flex; align-items: center; gap: 9px;
  font-family: "Red Hat Text", sans-serif; font-weight: 700; font-size: 13px; color: #f2f2f2;
  background: #151111; border: 1.5px solid ${COLOR.rule}; border-radius: 999px;
  padding: 4px 15px 4px 5px; white-space: nowrap;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.6);
}
.badge .x {
  width: 20px; height: 20px; border-radius: 50%; background: ${COLOR.rule}; color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px; line-height: 1; padding-bottom: 1px;
}

.text { position: absolute; }
.text.body { font-size: 14px; line-height: 1.55; color: #c3c6c8; }
.text.lede { font-size: 15px; line-height: 1.5; color: ${COLOR.text}; }
.text.small { font-size: 12.5px; line-height: 1.5; color: ${COLOR.textMuted}; }
.text.head { font-family: "Red Hat Display", sans-serif; font-weight: 700; font-size: 15px; color: #fff; }
.text.center { text-align: center; }

.caption {
  position: absolute; left: 0; right: 0; bottom: 20px; text-align: center;
  font-size: 14px; color: #cfd2d4;
}
`;
}
