import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './Layout';
import { Login } from '../pages/Login';
import { NoToken, WaitingForToken } from '../pages/AuthScreens';
import { ProviderInfo } from '../pages/ProviderInfo';
import { Dashboard } from '../pages/Dashboard';
import { Topology } from '../pages/topology/Topology';
import { NetworksSection } from '../pages/networks/Networks';
import { SubnetsSection } from '../pages/subnets/Subnets';
import { PortsSection } from '../pages/ports/Ports';
import { RoutersSection } from '../pages/routers/Routers';
import { SecurityGroupsSection } from '../pages/security-groups/SecurityGroups';
import { FloatingIpsSection } from '../pages/floating-ips/FloatingIps';
import { LoadBalancersSection } from '../pages/load-balancers/LoadBalancers';

export function App() {
  const { state } = useAuth();
  if (state.status === 'waiting') return <WaitingForToken />;
  if (state.status === 'error') return <NoToken />;
  if (state.status === 'login') return <Login />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/topology" element={<Topology />} />
        <Route path="/networks/*" element={<NetworksSection />} />
        <Route path="/subnets/*" element={<SubnetsSection />} />
        <Route path="/ports/*" element={<PortsSection />} />
        <Route path="/routers/*" element={<RoutersSection />} />
        <Route path="/floating-ips/*" element={<FloatingIpsSection />} />
        <Route path="/security-groups/*" element={<SecurityGroupsSection />} />
        <Route path="/load-balancers/*" element={<LoadBalancersSection />} />
        <Route path="/provider" element={<ProviderInfo />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Layout>
  );
}
