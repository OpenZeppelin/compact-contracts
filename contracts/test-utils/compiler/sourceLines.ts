/**
 * Comment-aware line splitting for source scans of `.compact` files.
 */

/**
 * The trimmed, non-empty code lines of a Compact source.
 *
 * Strips line and block comments, inline or multi-line, but not their markers
 * inside `"..."` literals. Code on either side of a comment stays on its line,
 * and an inline block comment becomes one space. Lines left empty, blank lines
 * included, are dropped.
 */
export function codeLines(source: string): string[] {
  let code = '';
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === '"') {
      const end = endOfString(source, i);
      code += source.slice(i, end);
      i = end;
    } else if (char === '/' && next === '/') {
      const newline = source.indexOf('\n', i);
      i = newline < 0 ? source.length : newline;
    } else if (char === '/' && next === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close < 0 ? source.length : close + 2;
      const newlines = source.slice(i, end).split('\n').length - 1;
      code += newlines > 0 ? '\n'.repeat(newlines) : ' ';
      i = end;
    } else {
      code += char;
      i++;
    }
  }
  return code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The index just past the string literal opening at `start`. */
function endOfString(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length && source[i] !== '"' && source[i] !== '\n') {
    i += source[i] === '\\' ? 2 : 1;
  }
  return source[i] === '"' ? i + 1 : i;
}
