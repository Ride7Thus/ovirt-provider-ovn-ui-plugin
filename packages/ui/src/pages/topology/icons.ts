// Node glyphs as SVG data URIs (cytoscape background images) and the graph
// stylesheet. Addresses on edges show only when zoomed in enough to read them.
const svg = (body: string, color: string) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  );

export const ICONS = {
  external: svg('<path d="M9 23h15a5 5 0 0 0 .6-10A7 7 0 0 0 11 12a5.5 5.5 0 0 0-2 11z"/>', '#4d5258'),
  router: svg(
    '<circle cx="16" cy="16" r="10"/><path d="M11 13h7m0 0-2.5-2.5M18 13l-2.5 2.5M21 19h-7m0 0 2.5-2.5M14 19l2.5 2.5"/>',
    '#00659c',
  ),
  switch: svg('<rect x="5" y="10" width="22" height="12" rx="2"/><path d="M9 16h.01M13 16h.01M17 16h.01M21 16h2"/>', '#0088ce'),
  vm: svg('<rect x="5" y="7" width="22" height="15" rx="1.5"/><path d="M12 26h8M16 22v4"/>', '#363636'),
  port: svg('<path d="M12 6v6M20 6v6M9 12h14v4a7 7 0 0 1-14 0zM16 23v4"/>', '#72767b'),
  lb: svg('<circle cx="16" cy="8" r="3"/><circle cx="8" cy="24" r="3"/><circle cx="16" cy="24" r="3"/><circle cx="24" cy="24" r="3"/><path d="M16 11v10M14.5 10.5 9.5 21.5M17.5 10.5l5 11"/>', '#703fec'),
  fip: '',
} as const;

export const STATE_COLOR = { up: '#3f9c35', down: '#cc0000', warn: '#ec7a08', unknown: '#8b8d8f' } as const;

/** Cytoscape stylesheet (oVirt palette; state = border color + the sub label). */
export const STYLE = [
  {
    selector: 'node',
    style: {
      shape: 'round-rectangle',
      width: 46,
      height: 46,
      'background-color': '#ffffff',
      'background-image': 'data(icon)',
      'background-width': '70%',
      'background-height': '70%',
      'border-width': 2,
      'border-color': 'data(stateColor)',
      label: 'data(text)',
      'text-wrap': 'wrap',
      'text-max-width': '150px',
      'text-valign': 'bottom',
      'text-margin-y': 5,
      'font-family': 'Open Sans, sans-serif',
      'font-size': 12,
      color: '#363636',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.85,
      'text-background-padding': '1px',
    },
  },
  { selector: 'node[kind="external"]', style: { width: 58, height: 46, 'background-color': '#f5f5f5', shape: 'round-rectangle' } },
  { selector: 'node[kind="router"]', style: { shape: 'ellipse', 'background-color': '#def3ff' } },
  { selector: 'node[kind="switch"]', style: { width: 56, height: 36, 'background-color': '#f0f8fd' } },
  { selector: 'node[kind="lb"]', style: { shape: 'hexagon', width: 50, height: 46, 'background-color': '#f3edfd' } },
  { selector: 'node[kind="port"]', style: { width: 34, height: 34 } },
  {
    selector: 'node[kind="fip"]',
    style: {
      shape: 'round-rectangle',
      width: 'label',
      height: 20,
      padding: '4px',
      'background-image': 'none',
      'background-color': '#e6f6f8',
      'border-width': 1,
      'border-color': '#008a9a',
      label: 'data(label)',
      'text-valign': 'center',
      'text-margin-y': 0,
      'font-size': 10,
      'font-family': 'DejaVu Sans Mono, Menlo, monospace',
      color: '#005f69',
      'text-background-opacity': 0,
    },
  },
  { selector: 'node[kind="fip"][sub="free"]', style: { 'border-style': 'dashed', color: '#72767b', 'background-color': '#f5f5f5', 'border-color': '#8b8d8f' } },
  {
    selector: 'edge',
    style: {
      width: 1.5,
      'curve-style': 'bezier',
      'line-color': '#b0b0b0',
      label: 'data(label)',
      'font-size': 9,
      'min-zoomed-font-size': 9,
      'font-family': 'DejaVu Sans Mono, Menlo, monospace',
      color: '#4d5258',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.9,
      'text-background-padding': '1px',
      'text-rotation': 'autorotate',
    },
  },
  { selector: 'edge[kind="gateway"]', style: { width: 3, 'line-color': '#4d5258' } },
  { selector: 'edge[kind="interface"]', style: { width: 2.5, 'line-color': '#0088ce' } },
  { selector: 'edge[kind="nic"]', style: { width: 1.5, 'line-color': '#9fb5c4' } },
  { selector: 'edge[kind="nic"][state="down"]', style: { 'line-style': 'dashed', 'line-color': '#cc0000' } },
  { selector: 'edge[kind="vip"]', style: { width: 2, 'line-color': '#8461f7' } },
  { selector: 'edge[kind="member"]', style: { width: 1.5, 'line-style': 'dashed', 'line-color': '#8461f7', 'target-arrow-shape': 'triangle', 'target-arrow-color': '#8461f7', 'arrow-scale': 0.7 } },
  { selector: 'edge[kind="member"][state="down"]', style: { 'line-color': '#cc0000', 'target-arrow-color': '#cc0000' } },
  { selector: 'edge[kind="fip-network"]', style: { width: 1.2, 'line-style': 'dashed', 'line-color': '#008a9a' } },
  { selector: 'edge[kind="fip-target"]', style: { width: 1.5, 'line-color': '#008a9a' } },
  { selector: '.faded', style: { opacity: 0.15 } },
  { selector: '.hl', style: { opacity: 1 } },
  { selector: 'edge.hl', style: { width: 3.5 } },
  { selector: 'node:selected', style: { 'border-width': 4, 'overlay-color': '#0088ce', 'overlay-opacity': 0.12, 'overlay-padding': 6 } },
  { selector: 'node.match', style: { 'overlay-color': '#ec7a08', 'overlay-opacity': 0.25, 'overlay-padding': 8 } },
];
