// Cytoscape rendering of the topology: ELK layered layout (left to right,
// outside -> inside), draggable nodes whose positions are remembered,
// selection with the path to the outside highlighted, PNG/SVG export.
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape';
import elk from 'cytoscape-elk';
import svg from 'cytoscape-svg';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { pathToOutside, type Topology } from '@ovn-ui/shared';
import { ICONS, STATE_COLOR, STYLE } from './icons';

cytoscape.use(elk);
cytoscape.use(svg);

const POS_KEY = 'ovn-ui.topology.positions';

export interface GraphHandle {
  fit(): void;
  zoom(f: number): void;
  relayout(): void;
  png(): Blob | null;
  svg(): string | null;
}

interface Props {
  topology: Topology;
  /** node ids to hide (filters) */
  hidden?: Set<string>;
  /** node ids matching the search */
  matches?: Set<string>;
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  compact?: boolean;
  height?: number | string;
}

function loadPositions(): Record<string, { x: number; y: number }> {
  try {
    return JSON.parse(localStorage.getItem(POS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function elements(t: Topology, hidden: Set<string>): ElementDefinition[] {
  const nodes: ElementDefinition[] = t.nodes
    .filter((n) => !hidden.has(n.id))
    .map((n) => ({
      data: {
        id: n.id,
        kind: n.kind,
        label: n.label,
        sub: n.sub ?? '',
        text: n.sub ? `${n.label}\n${n.sub}` : n.label,
        icon: ICONS[n.kind] || 'none',
        stateColor: STATE_COLOR[n.state],
      },
    }));
  const edges: ElementDefinition[] = t.edges
    .filter((e) => !hidden.has(e.source) && !hidden.has(e.target))
    .map((e) => ({ data: { id: e.id, source: e.source, target: e.target, kind: e.kind, label: e.label ?? '', state: e.state ?? '' } }));
  return [...nodes, ...edges];
}

const ELK = {
  name: 'elk',
  fit: true,
  padding: 30,
  animate: false,
  nodeDimensionsIncludeLabels: true,
  elk: {
    algorithm: 'layered',
    'elk.direction': 'DOWN',
    'elk.layered.spacing.nodeNodeBetweenLayers': 70,
    'elk.spacing.nodeNode': 22,
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  },
};

export const TopologyGraph = forwardRef<GraphHandle, Props>(function TopologyGraph({ topology, hidden, matches, selected, onSelect, compact, height = 600 }, ref) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const onSelectRef = useRef(onSelect);
  const selectedRef = useRef(selected);
  useEffect(() => {
    onSelectRef.current = onSelect;
    selectedRef.current = selected;
  }, [onSelect, selected]);

  const runLayout = (cy: Core, useSaved: boolean) => {
    const saved = compact || !useSaved ? {} : loadPositions();
    const done = () => {
      cy.nodes().forEach((n) => {
        const p = saved[n.id()];
        if (p) n.position(p);
      });
      cy.fit(undefined, 30);
      container.current?.setAttribute('data-ready', 'true');
    };
    container.current?.setAttribute('data-ready', 'false');
    // label widths are part of the node sizes: lay out with the web font loaded,
    // otherwise the result depends on whether Open Sans arrived in time
    document.fonts.ready.then(() => {
      if (cy.destroyed()) return;
      // the mini graph does not size nodes by their labels: same layout whatever the font metrics
      const layout = cy.layout({ ...ELK, nodeDimensionsIncludeLabels: !compact } as cytoscape.LayoutOptions);
      layout.one('layoutstop', done);
      layout.run();
    });
  };

  // (re)build the graph when the data or the filters change
  const hiddenKey = [...(hidden ?? [])].sort().join(',');
  useEffect(() => {
    if (!container.current) return;
    const cy = cytoscape({
      container: container.current,
      elements: elements(topology, hidden ?? new Set()),
      style: STYLE as unknown as cytoscape.StylesheetJson,
      wheelSensitivity: 0.3,
      minZoom: 0.2,
      maxZoom: 3,
      boxSelectionEnabled: false,
      autoungrabify: !!compact,
      selectionType: 'single',
    });
    cyRef.current = cy;
    cy.on('tap', 'node', (e) => onSelectRef.current?.(e.target.id()));
    cy.on('tap', (e) => {
      if (e.target === cy) onSelectRef.current?.(null);
    });
    if (!compact) {
      cy.on('dragfree', 'node', () => {
        const pos: Record<string, { x: number; y: number }> = loadPositions();
        cy.nodes().forEach((n) => {
          pos[n.id()] = { ...n.position() };
        });
        localStorage.setItem(POS_KEY, JSON.stringify(pos));
      });
    }
    runLayout(cy, true);
    // the side panel changes the width: keep the canvas in sync
    // (re-fit too: the view would otherwise depend on timing)
    const refit = () => {
      cy.resize();
      if (container.current?.getAttribute('data-ready') !== 'true') return;
      if (selectedRef.current && !compact && cy.elements('.hl').nonempty()) cy.fit(cy.elements('.hl'), 50);
      else cy.fit(undefined, 30);
    };
    const ro = new ResizeObserver(refit);
    ro.observe(container.current);
    // test hooks (?noanim=1): the last graph, and a refit of all graphs before screenshots
    const testing = new URLSearchParams(window.location.search).get('noanim') === '1';
    const w = window as unknown as { __ovnCy?: Core; __ovnRefit?: Set<() => void> };
    if (testing) {
      w.__ovnCy = cy;
      (w.__ovnRefit ??= new Set()).add(refit);
    }
    return () => {
      w.__ovnRefit?.delete(refit);
      ro.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topology, hiddenKey, compact]);

  // selection + path highlight
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass('faded hl');
      cy.nodes().unselect();
      if (selected && cy.getElementById(selected).nonempty()) {
        const p = pathToOutside(topology, selected);
        cy.elements().addClass('faded');
        cy.nodes().filter((n) => p.nodes.has(n.id())).removeClass('faded').addClass('hl');
        cy.edges().filter((e) => p.edges.has(e.id())).removeClass('faded').addClass('hl');
        cy.getElementById(selected).select();
      }
    });
    // bring the highlighted path into view (after the panel has opened)
    if (selected && !compact && cy.getElementById(selected).nonempty()) {
      const timer = window.setTimeout(() => {
        cy.resize();
        cy.fit(cy.elements('.hl'), 50);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [selected, topology, hiddenKey, compact]);

  // search matches
  const matchKey = [...(matches ?? [])].sort().join(',');
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.nodes().removeClass('match');
    if (matches?.size) cy.nodes().filter((n) => matches.has(n.id())).addClass('match');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey, topology, hiddenKey]);

  useImperativeHandle(ref, () => ({
    fit: () => cyRef.current?.fit(undefined, 30),
    zoom: (f) => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.zoom({ level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    },
    relayout: () => {
      localStorage.removeItem(POS_KEY);
      if (cyRef.current) runLayout(cyRef.current, false);
    },
    png: () => (cyRef.current ? (cyRef.current.png({ output: 'blob', full: true, scale: 2, bg: '#ffffff' }) as unknown as Blob) : null),
     
    svg: () => ((cyRef.current as any)?.svg({ full: true, scale: 1, bg: '#ffffff' }) as string) ?? null,
  }));

  return <div ref={container} className="ovn-topology" style={{ height, background: '#fff' }} data-testid="topology-canvas" data-ready="false" />;
});
