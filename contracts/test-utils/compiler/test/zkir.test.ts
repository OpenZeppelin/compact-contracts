/**
 * NO COMPILED ARTIFACT REQUIRED: every circuit here is hand-written ZKIR. The
 * specs that use this reader trust each `true` it returns, so each matcher is
 * also given its own positive case with one edit, which it must refuse.
 */

import { describe, expect, it } from 'vitest';
import {
  Circuit,
  numeric,
  outputsOf,
  readCircuit,
  type ZkirInstruction,
} from '../zkir.js';

const circuitOf = (...instructions: ZkirInstruction[]): Circuit =>
  new Circuit({ version: { major: 3, minor: 1 }, inputs: [], instructions });

const copy = (output: string, val: string): ZkirInstruction => ({
  op: 'copy',
  output,
  val,
});

const add = (output: string, a: string, b: string): ZkirInstruction => ({
  op: 'add',
  output,
  a,
  b,
});

const testEq = (output: string, a: string, b: string): ZkirInstruction => ({
  op: 'test_eq',
  output,
  a,
  b,
});

const assertTrue = (cond: string): ZkirInstruction => ({ op: 'assert', cond });

/** `%o = O`. */
const IDENTITY: ZkirInstruction = {
  op: 'from_coordinates',
  output: '%o',
  inputs: ['0x00', '0x01'],
};

/** `%unequal = cond_select(%equal, 0, 1)`. */
const NEGATION: ZkirInstruction = {
  op: 'cond_select',
  output: '%unequal',
  bit: '%equal',
  a: '0x00',
  b: '0x01',
};

describe('outputsOf', () => {
  it('returns the output of an instruction with one', () => {
    expect(outputsOf(copy('%a', '%b'))).toStrictEqual(['%a']);
  });

  it('returns the outputs of an instruction with several, in order', () => {
    expect(
      outputsOf({ op: 'encode', input: '%p', outputs: ['%x', '%y'] }),
    ).toStrictEqual(['%x', '%y']);
  });

  it('returns nothing for an instruction with no output', () => {
    expect(outputsOf(assertTrue('%a'))).toStrictEqual([]);
  });
});

describe('numeric', () => {
  it('reads a hex literal', () => {
    expect(numeric('0x0f')).toBe(15n);
  });

  it('returns undefined for a variable', () => {
    expect(numeric('%a')).toBe(undefined);
  });
});

describe('resolve', () => {
  const circuit = circuitOf(
    add('%sum', '%p', '%q'),
    copy('%first', '%sum'),
    copy('%second', '%first'),
  );

  it('follows a chain of copies to its source', () => {
    expect(circuit.resolve('%second')).toBe('%sum');
  });

  it('stops at a value another instruction produces', () => {
    expect(circuit.resolve('%sum')).toBe('%sum');
  });
});

describe('assertsEqual', () => {
  const comparison = testEq('%equal', '%a', '%b');

  it('accepts either operand order', () => {
    const circuit = circuitOf(comparison, assertTrue('%equal'));

    expect(circuit.assertsEqual('%a', '%b')).toBe(true);
    expect(circuit.assertsEqual('%b', '%a')).toBe(true);
  });

  it('refuses a comparison with another value', () => {
    const circuit = circuitOf(comparison, assertTrue('%equal'));

    expect(circuit.assertsEqual('%a', '%c')).toBe(false);
  });

  it('refuses a comparison that is not asserted', () => {
    expect(circuitOf(comparison).assertsEqual('%a', '%b')).toBe(false);
  });
});

describe('assertsNotIdentity', () => {
  const comparison = testEq('%equal', '%p', '%o');

  it('accepts an asserted point != O', () => {
    expect(
      circuitOf(
        IDENTITY,
        comparison,
        NEGATION,
        assertTrue('%unequal'),
      ).assertsNotIdentity('%p'),
    ).toBe(true);
  });

  it('refuses a comparison that is not asserted', () => {
    expect(
      circuitOf(IDENTITY, comparison, NEGATION).assertsNotIdentity('%p'),
    ).toBe(false);
  });

  it('refuses swapped cond_select arms, which assert point == O', () => {
    expect(
      circuitOf(
        IDENTITY,
        comparison,
        { ...NEGATION, a: '0x01', b: '0x00' },
        assertTrue('%unequal'),
      ).assertsNotIdentity('%p'),
    ).toBe(false);
  });
});

describe('assertsNotSmallOrder', () => {
  const doubled = add('%p2', '%p', '%p');
  const quadrupled = add('%p4', '%p2', '%p2');
  const octupled = add('%p8', '%p4', '%p4');
  const comparison = testEq('%equal', '%p8', '%o');

  it('accepts three doublings rooted at the point', () => {
    expect(
      circuitOf(
        doubled,
        quadrupled,
        octupled,
        IDENTITY,
        comparison,
        NEGATION,
        assertTrue('%unequal'),
      ).assertsNotSmallOrder('%p'),
    ).toBe(true);
  });

  it('refuses two doublings', () => {
    expect(
      circuitOf(
        doubled,
        quadrupled,
        IDENTITY,
        testEq('%equal', '%p4', '%o'),
        NEGATION,
        assertTrue('%unequal'),
      ).assertsNotSmallOrder('%p'),
    ).toBe(false);
  });

  it('refuses a chain rooted at another point', () => {
    expect(
      circuitOf(
        add('%p2', '%q', '%q'),
        quadrupled,
        octupled,
        IDENTITY,
        comparison,
        NEGATION,
        assertTrue('%unequal'),
      ).assertsNotSmallOrder('%p'),
    ).toBe(false);
  });

  it('refuses a chain with an addition that is not a doubling', () => {
    expect(
      circuitOf(
        doubled,
        add('%p4', '%p2', '%p'),
        octupled,
        IDENTITY,
        comparison,
        NEGATION,
        assertTrue('%unequal'),
      ).assertsNotSmallOrder('%p'),
    ).toBe(false);
  });

  it('refuses a result that is not asserted', () => {
    expect(
      circuitOf(
        doubled,
        quadrupled,
        octupled,
        IDENTITY,
        comparison,
        NEGATION,
      ).assertsNotSmallOrder('%p'),
    ).toBe(false);
  });
});

describe('assertsCanonical', () => {
  it.each([
    ['point + O', add('%sum', '%p', '%o')],
    ['O + point', add('%sum', '%o', '%p')],
  ])('accepts an asserted %s == point', (_, sum) => {
    expect(
      circuitOf(
        IDENTITY,
        sum,
        testEq('%equal', '%sum', '%p'),
        assertTrue('%equal'),
      ).assertsCanonical('%p'),
    ).toBe(true);
  });

  it('refuses a sum compared with another point', () => {
    expect(
      circuitOf(
        IDENTITY,
        add('%sum', '%p', '%o'),
        testEq('%equal', '%sum', '%q'),
        assertTrue('%equal'),
      ).assertsCanonical('%p'),
    ).toBe(false);
  });
});

describe('roundTripNative', () => {
  const cast: ZkirInstruction = {
    op: 'jubjub_scalar_from_native',
    output: '%scalar',
    native: '%n',
  };
  const encoding: ZkirInstruction = {
    op: 'encode',
    outputs: ['%back'],
    input: '%scalar',
  };
  const comparison = testEq('%equal', '%back', '%n');

  it('returns the native when the round trip is asserted', () => {
    expect(
      circuitOf(
        cast,
        encoding,
        comparison,
        assertTrue('%equal'),
      ).roundTripNative('%scalar'),
    ).toBe('%n');
  });

  it('returns undefined when the round trip is not asserted', () => {
    expect(
      circuitOf(cast, encoding, comparison).roundTripNative('%scalar'),
    ).toBe(undefined);
  });
});

describe('hashed', () => {
  it('returns the operands in order, looked through copies', () => {
    const hash: ZkirInstruction = {
      op: 'persistent_hash',
      output: '%digest',
      inputs: ['%b', '%copied', '%a'],
    };

    expect(circuitOf(copy('%copied', '%c'), hash).hashed(hash)).toStrictEqual([
      '%b',
      '%c',
      '%a',
    ]);
  });

  it('returns nothing for a hash that was not found', () => {
    expect(circuitOf().hashed(undefined)).toStrictEqual([]);
  });
});

describe('coordinates', () => {
  const circuit = circuitOf({
    op: 'encode',
    outputs: ['%x', '%y'],
    input: '%p',
  });

  it('returns the outputs of the point encoding in order', () => {
    expect(circuit.coordinates('%p')).toStrictEqual(['%x', '%y']);
  });

  // A spec that spreads this into an expected list must check its length.
  it('returns nothing for a point that is never encoded', () => {
    expect(circuit.coordinates('%q')).toStrictEqual([]);
  });
});

describe('equations', () => {
  const equation = [
    { op: 'ec_mul_generator', output: '%left', scalar: '%s' },
    { op: 'ec_mul', output: '%product', a: '%pk', scalar: '%c' },
    add('%right', '%r', '%product'),
    testEq('%equal', '%left', '%right'),
  ];

  it('returns the four roles of an asserted s * G == R + c * pk', () => {
    expect(
      circuitOf(...equation, assertTrue('%equal')).equations(),
    ).toStrictEqual([
      {
        responseScalar: '%s',
        challengeScalar: '%c',
        noncePoint: '%r',
        publicKey: '%pk',
      },
    ]);
  });

  it('returns nothing when the comparison is not asserted', () => {
    expect(circuitOf(...equation).equations()).toStrictEqual([]);
  });
});

describe('readCircuit', () => {
  it('explains what to do when the artifact is not built', () => {
    expect(() => readCircuit('NoSuchArtifactAnywhere', 'verify')).toThrowError(
      /no ZKIR at .*\/artifacts\/NoSuchArtifactAnywhere\/zkir\/verify\.zkir\. Compile the contract first/,
    );
  });
});
