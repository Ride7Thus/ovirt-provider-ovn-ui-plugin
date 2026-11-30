// The VMs the fake engine reports in the e2e-real suite; the seed attaches
// ports to them (device_id), so the UI shows names and states.
export const VMS = [
  { id: '7d1a2b3c-0001-4000-8000-000000000001', name: 'web-01', status: 'up', cluster: 'Production', host: 'host-01' },
  { id: '7d1a2b3c-0002-4000-8000-000000000002', name: 'web-02', status: 'up', cluster: 'Production', host: 'host-02' },
  { id: '7d1a2b3c-0003-4000-8000-000000000003', name: 'app-01', status: 'up', cluster: 'Production', host: 'host-01' },
  { id: '7d1a2b3c-0004-4000-8000-000000000004', name: 'app-02', status: 'down', cluster: 'Production', host: 'host-02' },
  { id: '7d1a2b3c-0005-4000-8000-000000000005', name: 'spare-01', status: 'up', cluster: 'Lab', host: 'host-03' },
] as const;
