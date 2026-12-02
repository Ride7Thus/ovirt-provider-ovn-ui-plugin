// Topology of one network (and so of its only subnet) in a details tab: the
// switch, what is attached to it and the way out; a click opens the node in
// the full topology.
import { Button } from '@patternfly/react-core';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { networkSubgraph, nodeId } from '@ovn-ui/shared';
import { Muted } from '../../components/Bits';
import { ErrorAlert, Loading } from '../../components/States';
import { useT } from '../../i18n';
import { TopologyGraph } from './TopologyGraph';
import { useTopology } from './useTopology';

export function NetworkTopology({ networkId }: { networkId: string }) {
  const { t } = useT();
  const navigate = useNavigate();
  const { topology, error } = useTopology();
  const hidden = useMemo(() => {
    if (!topology) return undefined;
    const keep = networkSubgraph(topology, nodeId.network(networkId));
    return new Set(topology.nodes.filter((n) => !keep.has(n.id)).map((n) => n.id));
  }, [topology, networkId]);
  const open = (id: string | null) => id && navigate(`/topology?focus=${encodeURIComponent(id)}`);

  if (error != null) return <ErrorAlert error={error} />;
  if (!topology || !hidden) return <Loading />;
  return (
    <div data-testid="scoped-topology">
      <div className="ovn-scoped-topology-bar">
        <Muted>{t('topo.mini')}</Muted>
        <Button variant="link" isInline onClick={() => open(nodeId.network(networkId))} data-testid="open-topology">
          {t('topo.openFull')}
        </Button>
      </div>
      <TopologyGraph topology={topology} hidden={hidden} compact height={460} onSelect={open} />
    </div>
  );
}
