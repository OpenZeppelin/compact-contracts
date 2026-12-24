import {
  MAX_FIELD,
  FIELD_MODULUS as RUNTIME_FIELD_MODULUS,
} from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
import { FIELD_MODULUS } from '../math.js';

describe('FIELD_MODULUS', () => {
  it('should equal the decimal value of the modulus', () => {
    expect(FIELD_MODULUS).toBe(
      52435875175126190479447740508185965837690552500527637822603658699938581184513n,
    );
  });

  it("should equal the runtime's Field modulus", () => {
    expect(FIELD_MODULUS).toBe(RUNTIME_FIELD_MODULUS);
    expect(FIELD_MODULUS).toBe(MAX_FIELD + 1n);
  });

  it('should lie between 2^254 and 2^255', () => {
    expect(FIELD_MODULUS > 1n << 254n).toBe(true);
    expect(FIELD_MODULUS < 1n << 255n).toBe(true);
  });
});
