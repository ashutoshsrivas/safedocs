/**
 * Deterministic JSON serialisation.
 *
 * Every endorsing peer must produce byte-identical write sets, so all ledger
 * values are serialised with recursively sorted object keys. `undefined`
 * properties are dropped (exactly like JSON.stringify), `null` is preserved.
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(normalise(value));
}

function normalise(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : normalise(item)));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  const source = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    const item = source[key];
    if (item !== undefined) {
      sorted[key] = normalise(item);
    }
  }
  return sorted;
}

export function toBytes(value: unknown): Uint8Array {
  return Buffer.from(stableStringify(value), 'utf8');
}
