import { describe, expect, it } from 'vitest';
import { ApiError, takenIpOf } from '../src/errors';

describe('takenIpOf', () => {
  it('reads the address of the provider "address taken" errors', () => {
    expect(takenIpOf(new ApiError(400, 'The ip 10.0.0.2 specified is already in use on network abc'))).toBe('10.0.0.2');
    expect(takenIpOf(new ApiError(409, 'IP address 10.0.0.2 is already allocated in network abc'))).toBe('10.0.0.2');
  });
  it('ignores other errors', () => {
    expect(takenIpOf(new ApiError(400, 'IP address 10.0.0.2 is not in subnet 10.1.0.0/24'))).toBeNull();
    expect(takenIpOf(new Error('The ip 10.0.0.2 specified is already in use on network abc'))).toBeNull();
  });
});
