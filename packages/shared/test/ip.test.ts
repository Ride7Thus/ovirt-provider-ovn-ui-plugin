import { describe, expect, it } from 'vitest';
import { allocationPool, cidrContains, compareIp, formatIp, ipKey, isValidMac, nextFreeIp, parseCidr, parseIp, portIps, portIpv4s, usableAddresses } from '../src/ip';

describe('ip helpers', () => {
  it('lists the addresses of a port in order', () => {
    const p = { fixed_ips: [{ ip_address: '10.0.0.5' }, { ip_address: null }, { ip_address: 'fd00::7' }, { ip_address: '10.0.0.2' }] };
    expect(portIps(p)).toEqual(['10.0.0.5', 'fd00::7', '10.0.0.2']);
    expect(portIpv4s(p)).toEqual(['10.0.0.5', '10.0.0.2']);
    expect(portIps({ fixed_ips: [] })).toEqual([]);
    expect(ipKey(' fd00:0::7 ')).toBe('fd00::7');
    expect(ipKey('not an ip ')).toBe('not an ip');
  });
  it('parses and formats IPv4 and IPv6', () => {
    expect(formatIp(parseIp('10.0.0.1')!)).toBe('10.0.0.1');
    expect(formatIp(parseIp('fd00:0:0:0:0:0:0:1')!)).toBe('fd00::1');
    expect(formatIp(parseIp('::ffff:192.0.2.1')!)).toBe('::ffff:c000:201');
    expect(parseIp('300.0.0.1')).toBeNull();
    expect(parseIp('fd00::1::2')).toBeNull();
  });
  it('handles CIDRs', () => {
    const c = parseCidr('10.10.1.7/24')!;
    expect(formatIp({ version: 4, value: c.network })).toBe('10.10.1.0');
    expect(cidrContains(c, '10.10.1.255')).toBe(true);
    expect(cidrContains(c, '10.10.2.1')).toBe(false);
    expect(usableAddresses(c)).toBe(254n);
    expect(allocationPool(c)).toEqual({ start: '10.10.1.2', end: '10.10.1.255' });
    expect(allocationPool(parseCidr('10.0.0.0/31')!)).toBeNull();
    expect(parseCidr('10.0.0.0/33')).toBeNull();
  });
  it('finds the next free address', () => {
    const c = parseCidr('10.0.0.0/29')!;
    expect(nextFreeIp(c, ['10.0.0.2', '10.0.0.3'])).toBe('10.0.0.4');
    expect(nextFreeIp(c, ['10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5', '10.0.0.6', '10.0.0.7'])).toBeNull();
    expect(nextFreeIp(parseCidr('fd00:5::/64')!, ['fd00:5::2'])).toBe('fd00:5::3');
  });
  it('compares and validates', () => {
    expect(['10.0.0.10', '10.0.0.9', '10.0.0.100'].sort(compareIp)).toEqual(['10.0.0.9', '10.0.0.10', '10.0.0.100']);
    expect(isValidMac('56:6f:1c:00:00:01')).toBe(true);
    expect(isValidMac('56:6f:1c:00:00')).toBe(false);
  });
});
