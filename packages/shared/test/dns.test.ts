import { describe, expect, it } from 'vitest';
import { dnsAssignment, dnsDomainError, dnsNameError, normalizeDnsDomain } from '../src/dns';

describe('dns-integration', () => {
  it('validates domains as the provider', () => {
    expect(dnsDomainError('')).toBeUndefined();
    expect(dnsDomainError('example.org.')).toBeUndefined();
    expect(dnsDomainError('example.org')).toBe("'example.org' is not a FQDN");
    expect(dnsDomainError('a..org.')).toMatch(/empty component/);
    expect(dnsDomainError('a.123.')).toMatch(/must not be all numeric/);
    expect(dnsDomainError('a_b.org.')).toMatch(/alphanumeric or a hyphen/);
  });

  it('validates names against the domain of the network', () => {
    expect(dnsNameError('', 'example.org.')).toBeUndefined();
    expect(dnsNameError('vm1', 'example.org.')).toBeUndefined();
    expect(dnsNameError('vm1.example.org.', 'example.org.')).toBeUndefined();
    expect(dnsNameError('vm1.other.org.', '')).toBeUndefined();
    expect(dnsNameError('vm1.other.org.', 'example.org.')).toMatch(/dns_domain of the network, 'example.org.'/);
    expect(dnsNameError('vm_1', 'example.org.')).toMatch(/not a valid PQDN or FQDN/);
    expect(dnsNameError('-vm', '')).toMatch(/hyphen/);
  });

  it('normalizes a typed domain', () => {
    expect(normalizeDnsDomain(' Example.ORG ')).toBe('example.org.');
    expect(normalizeDnsDomain('example.org.')).toBe('example.org.');
    expect(normalizeDnsDomain('  ')).toBe('');
  });

  it('computes dns_assignment as Neutron', () => {
    expect(dnsAssignment('vm1', 'example.org.', ['10.0.0.5'])).toEqual([{ hostname: 'vm1', ip_address: '10.0.0.5', fqdn: 'vm1.example.org.' }]);
    expect(dnsAssignment('vm1.example.org.', 'example.org.', ['10.0.0.5'])[0].hostname).toBe('vm1');
    expect(dnsAssignment('', '', ['10.0.0.5', 'fd00::5'])).toEqual([
      { hostname: 'host-10-0-0-5', ip_address: '10.0.0.5', fqdn: 'host-10-0-0-5.openstacklocal.' },
      { hostname: 'host-fd00--5', ip_address: 'fd00::5', fqdn: 'host-fd00--5.openstacklocal.' },
    ]);
  });
});
