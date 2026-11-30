import { Label, Progress, ProgressMeasureLocation, ProgressSize, Tooltip } from '@patternfly/react-core';
import { ArrowCircleDownIcon, ArrowCircleUpIcon, QuestionCircleIcon } from '@patternfly/react-icons';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { EngineVm } from '@ovn-ui/shared';
import { useT } from '../i18n';

/** oVirt-style up/down status arrow. */
export function UpDown({ up, label }: { up: boolean | null | undefined; label?: string }) {
  const { t } = useT();
  const text = label ?? (up ? t('common.up') : up === false ? t('common.down') : t('common.unknown'));
  const icon = up ? (
    <ArrowCircleUpIcon className="ovn-status-up" />
  ) : up === false ? (
    <ArrowCircleDownIcon className="ovn-status-down" />
  ) : (
    <QuestionCircleIcon className="ovn-status-unknown" />
  );
  return (
    <Tooltip content={text}>
      <span aria-label={text} data-status={up ? 'up' : up === false ? 'down' : 'unknown'}>
        {icon}
      </span>
    </Tooltip>
  );
}

export function NameLink({ to, children, testId }: { to: string; children: ReactNode; testId?: string }) {
  return (
    <Link to={to} onClick={(e) => e.stopPropagation()} data-testid={testId}>
      {children}
    </Link>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="ovn-mono">{children}</span>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="ovn-muted">{children}</span>;
}

export function YesNo({ value }: { value: boolean | null | undefined }) {
  const { t } = useT();
  return <>{value ? t('common.yes') : t('common.no')}</>;
}

export function VmName({ vm, id }: { vm?: EngineVm; id?: string | null }) {
  if (vm) {
    const up = vm.status === 'up' ? true : vm.status === 'down' ? false : null;
    return (
      <span style={{ whiteSpace: 'nowrap' }}>
        <UpDown up={up} label={vm.status} /> {vm.name}
      </span>
    );
  }
  return id ? <Mono>{id.slice(0, 8)}…</Mono> : <Muted>—</Muted>;
}

export function UsageBar({ used, total, totalLabel, testId }: { used: number; total: number; totalLabel?: string; testId?: string }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const text = `${used} / ${totalLabel ?? total}`;
  const variant = pct >= 90 ? 'danger' : pct >= 75 ? 'warning' : undefined;
  return (
    <Progress
      value={pct}
      size={ProgressSize.sm}
      measureLocation={ProgressMeasureLocation.outside}
      label={text}
      valueText={text}
      variant={variant}
      aria-label="usage"
      style={{ minWidth: 160 }}
      data-testid={testId}
    />
  );
}

export function Tag({ children, color = 'grey' }: { children: ReactNode; color?: 'grey' | 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'cyan' | 'gold' }) {
  return (
    <Label isCompact color={color}>
      {children}
    </Label>
  );
}
