import { Label } from '@patternfly/react-core';
import { CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, MinusCircleIcon, QuestionCircleIcon } from '@patternfly/react-icons';

const MAP: Record<string, { color: 'green' | 'orange' | 'red' | 'grey' | 'blue'; icon: React.ReactNode }> = {
  ONLINE: { color: 'green', icon: <CheckCircleIcon /> },
  DEGRADED: { color: 'orange', icon: <ExclamationTriangleIcon /> },
  ERROR: { color: 'red', icon: <ExclamationCircleIcon /> },
  OFFLINE: { color: 'grey', icon: <MinusCircleIcon /> },
  NO_MONITOR: { color: 'blue', icon: <QuestionCircleIcon /> },
};

/** Octavia operating_status as a colored label. */
export function OpStatus({ status }: { status: string | undefined }) {
  const m = MAP[status ?? ''] ?? { color: 'grey' as const, icon: <QuestionCircleIcon /> };
  return (
    <Label isCompact color={m.color} icon={m.icon} data-op-status={status}>
      {status ?? '—'}
    </Label>
  );
}
