// Resource types generated from the OpenAPI contracts (contracts/*.yaml).
// Do not define resource shapes by hand: run `make gen` after contracts change.
//
// Responses are Readable<> (no write-only and null-only properties) and
// request bodies Writable<>, as openapi-fetch returns and takes them, so that
// hook results and these aliases agree.
import type { Readable, Writable } from 'openapi-typescript-helpers';
import type { components as NetC, paths as NetPaths } from './gen/network';
import type { components as IdC, paths as IdPaths } from './gen/identity';
import type { components as LbC, paths as LbPaths } from './gen/lb';

export type { NetPaths, IdPaths, LbPaths };

type NS = { [K in keyof NetC['schemas']]: Readable<NetC['schemas'][K]> };
type IS = { [K in keyof IdC['schemas']]: Readable<IdC['schemas'][K]> };
type LS = { [K in keyof LbC['schemas']]: Readable<LbC['schemas'][K]> };
type NW = { [K in keyof NetC['schemas']]: Writable<NetC['schemas'][K]> };
type LW = { [K in keyof LbC['schemas']]: Writable<LbC['schemas'][K]> };

export type Network = NS['Network'];
export type NetworkCreate = NW['NetworkCreate'];
export type NetworkUpdate = NW['NetworkUpdate'];
export type Subnet = NS['Subnet'];
export type SubnetCreate = NW['SubnetCreate'];
export type SubnetUpdate = NW['SubnetUpdate'];
export type Port = NS['Port'];
export type PortCreate = NW['PortCreate'];
export type PortUpdate = NW['PortUpdate'];
export type FixedIp = NS['FixedIp'];
export type Router = NS['Router'];
export type RouterCreate = NW['RouterCreate'];
export type RouterUpdate = NW['RouterUpdate'];
export type Route = NS['Route'];
export type ExternalGatewayInfo = NS['ExternalGatewayInfo'];
export type ExternalGatewayInfoRequest = NW['ExternalGatewayInfoRequest'];
export type RouterInterface = NS['RouterInterface'];
export type RouterInterfaceAdd = NW['RouterInterfaceAdd'];
export type RouterInterfaceRemove = NW['RouterInterfaceRemove'];
export type FloatingIp = NS['FloatingIp'];
export type FloatingIpCreate = NW['FloatingIpCreate'];
export type FloatingIpUpdate = NW['FloatingIpUpdate'];
export type SecurityGroup = NS['SecurityGroup'];
export type SecurityGroupCreate = NW['SecurityGroupCreate'];
export type SecurityGroupUpdate = NW['SecurityGroupUpdate'];
export type SecurityGroupRule = NS['SecurityGroupRule'];
export type SecurityGroupRuleCreate = NW['SecurityGroupRuleCreate'];
export type Extension = NS['Extension'];
export type Versions = NS['Versions'];
export type ApiErrorBody = NS['Error'];

export type Access = IS['Access'];
export type Tenant = IS['Tenant'];

export type LoadBalancer = LS['LoadBalancer'];
export type LoadBalancerCreate = LW['LoadBalancerCreate'];
export type LoadBalancerUpdate = LW['LoadBalancerUpdate'];
export type Listener = LS['Listener'];
export type ListenerCreate = LW['ListenerCreate'];
export type ListenerUpdate = LW['ListenerUpdate'];
export type Pool = LS['Pool'];
export type PoolCreate = LW['PoolCreate'];
export type PoolUpdate = LW['PoolUpdate'];
export type Member = LS['Member'];
export type MemberCreate = LW['MemberCreate'];
export type MemberUpdate = LW['MemberUpdate'];
export type HealthMonitor = LS['HealthMonitor'];
export type HealthMonitorCreate = LW['HealthMonitorCreate'];
export type HealthMonitorUpdate = LW['HealthMonitorUpdate'];
export type LbStats = LS['Stats'];
export type LbStatusTree = LS['StatusTree'];
export type Quota = LS['Quota'];

/** A VM as the BFF reports it from the engine REST API. */
export interface EngineVm {
  id: string;
  name: string;
  status: string;
  cluster?: string;
  host?: string;
  /** ids of the VM's vNICs: the engine creates provider ports with device_id = vNIC id */
  nics?: string[];
}

/** GET /api/capabilities of the BFF. */
export interface Capabilities {
  version: string;
  /** commit (with -dirty for uncommitted changes) and UTC date of the image build */
  build: { commit: string; date: string };
  lb: boolean;
  engine: boolean;
}
