import { describe, expect, it } from 'vitest';
import { codeLines } from '../sourceLines.js';

describe('codeLines', () => {
  it('should keep a declaration that follows a block comment on its line', () => {
    expect(
      codeLines('/* state */ export ledger hidden: Map<Bytes<32>, Boolean>;'),
    ).toStrictEqual(['export ledger hidden: Map<Bytes<32>, Boolean>;']);
  });

  it('should keep the code before a trailing line comment', () => {
    expect(codeLines('const a = 1; // one')).toStrictEqual(['const a = 1;']);
  });

  it('should replace an inline block comment with one space', () => {
    expect(codeLines('export/* b */ledger c;')).toStrictEqual([
      'export ledger c;',
    ]);
  });

  it('should drop a doc block and keep the code on either side of it', () => {
    const source = [
      'const a = 1; /**',
      ' * export ledger shadow: Boolean;',
      ' */ const b = 2;',
    ].join('\n');

    expect(codeLines(source)).toStrictEqual(['const a = 1;', 'const b = 2;']);
  });

  it('should leave comment markers inside a string literal alone', () => {
    expect(
      codeLines('assert(x, "a // b /* c */ \\" d"); // gone'),
    ).toStrictEqual(['assert(x, "a // b /* c */ \\" d");']);
  });

  it('should drop blank and comment-only lines', () => {
    const source = ['a;', '', '// note', '   ', 'b;'].join('\n');

    expect(codeLines(source)).toStrictEqual(['a;', 'b;']);
  });

  it('should treat an unterminated block comment as running to the end', () => {
    expect(codeLines('a; /* open\nb;')).toStrictEqual(['a;']);
  });
});
