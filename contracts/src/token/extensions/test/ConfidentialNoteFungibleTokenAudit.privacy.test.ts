import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const EXTENSION_SOURCE = readFileSync(
  new URL('../ConfidentialNoteFungibleTokenAudit.compact', import.meta.url),
  'utf8',
);

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAudit privacy: the disclose surface',
  () => {
    // Every crossing of the privacy boundary is one `disclose()`. Pinning the
    // exact set means a new one fails a test instead of relying on review.
    it('should disclose only at the four reviewed sites', () => {
      const sites = codeLines(EXTENSION_SOURCE).filter((line) =>
        line.includes('disclose('),
      );

      expect(sites).toStrictEqual([
        'const key = disclose(auditKey);',
        '_auditTrails.remove(disclose(auditKey));',
        'const key = disclose(auditKey);',
        '_auditTrails.lookup(key).pushFront(disclose(record));',
      ]);
    });

    it('should not disclose a witness value directly', () => {
      expect(EXTENSION_SOURCE).not.toMatch(/disclose\(\s*wit_/);
    });

    it('should declare only the map of audit trails', () => {
      const ledgerFields = codeLines(EXTENSION_SOURCE).filter((line) =>
        /^(export\s+)?(sealed\s+)?ledger\s/.test(line),
      );

      expect(ledgerFields).toStrictEqual([
        'export ledger _auditTrails: Map<JubjubPoint, List<AuditRecord>>;',
      ]);
    });

    // Asserts span two lines, so the scan joins the code into one string.
    it('should fail every assert with a fixed message under the module prefix', () => {
      const code = codeLines(EXTENSION_SOURCE).join('\n');
      const calls = code.match(/\bassert\(/g) ?? [];
      const messages = [
        ...code.matchAll(/\bassert\([^;]*?,\s*"([^"]*)"\s*\);/g),
      ].map(([, message]) => message);

      expect(calls).toHaveLength(6);
      expect(messages).toStrictEqual([
        'ConfidentialNoteFungibleTokenAudit: identity audit key',
        'ConfidentialNoteFungibleTokenAudit: auditor already registered',
        'ConfidentialNoteFungibleTokenAudit: unknown auditor',
        'ConfidentialNoteFungibleTokenAudit: non-canonical owner',
        'ConfidentialNoteFungibleTokenAudit: zero seed',
        'ConfidentialNoteFungibleTokenAudit: identity ephemeral',
      ]);
    });
  },
);
