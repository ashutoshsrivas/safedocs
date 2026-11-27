import type { Context } from 'fabric-contract-api';

const NS = '\x00';
const SEP = '\u0000';
const MAX = '\u{10ffff}';

interface HistoryItem {
  txId: string;
  value: Buffer;
  isDelete: boolean;
  timestamp: { seconds: number; nanos: number };
}

export interface IdentityOptions {
  mspId?: string;
  id?: string;
  attributes?: Record<string, string>;
}

/**
 * In-memory ledger that mimics the Fabric semantics the contract relies on:
 *  - reads only see committed state (no read-your-own-writes inside a tx)
 *  - a failing transaction commits nothing
 *  - history is returned newest-first (Fabric 2.x behaviour)
 */
export class MockLedger {
  private readonly state = new Map<string, Buffer>();
  private readonly history = new Map<string, HistoryItem[]>();
  private txCounter = 0;
  private clock = Date.UTC(2026, 0, 1, 0, 0, 0);
  readonly events: Array<{ name: string; payload: unknown }> = [];

  async invoke<T>(identity: IdentityOptions, fn: (ctx: Context) => Promise<T>): Promise<T> {
    this.txCounter += 1;
    this.clock += 1500;
    const txId = `tx${String(this.txCounter).padStart(4, '0')}`;
    const timestamp = new Date(this.clock);
    const writes = new Map<string, Buffer | null>();
    let event: { name: string; payload: unknown } | null = null;
    const committed = this.state;

    const stub = {
      getTxID: () => txId,
      getDateTimestamp: () => new Date(timestamp.getTime()),
      createCompositeKey: (objectType: string, attributes: string[]) =>
        NS + objectType + SEP + attributes.map((attribute) => attribute + SEP).join(''),
      splitCompositeKey: (key: string) => {
        const parts = key.substring(1).split(SEP);
        parts.pop();
        const objectType = parts.shift() ?? null;
        return { objectType, attributes: parts };
      },
      getState: async (key: string) => committed.get(key) ?? Buffer.alloc(0),
      putState: async (key: string, value: Uint8Array) => {
        writes.set(key, Buffer.from(value));
      },
      deleteState: async (key: string) => {
        writes.set(key, null);
      },
      setEvent: (name: string, payload: Uint8Array) => {
        event = { name, payload: JSON.parse(Buffer.from(payload).toString('utf8')) };
      },
      getStateByPartialCompositeKey: async (objectType: string, attributes: string[]) => {
        const prefix = stub.createCompositeKey(objectType, attributes);
        const keys = [...committed.keys()].filter((key) => key >= prefix && key < prefix + MAX).sort();
        return iterator(keys.map((key) => ({ key, value: committed.get(key) as Buffer })));
      },
      getHistoryForKey: async (key: string) => {
        const items = [...(this.history.get(key) ?? [])].reverse();
        return iterator(items);
      },
    };

    const attributes = identity.attributes ?? {};
    const clientIdentity = {
      getMSPID: () => identity.mspId ?? 'GraphicEraMSP',
      getID: () => identity.id ?? 'x509::/OU=client/CN=safedocs-app::/CN=ca-geu',
      getAttributeValue: (name: string) => attributes[name] ?? null,
      assertAttributeValue: (name: string, value: string) => attributes[name] === value,
    };

    const ctx = { stub, clientIdentity } as unknown as Context;
    const result = await fn(ctx);

    // Commit only after the transaction function succeeded.
    for (const [key, value] of writes) {
      if (value === null) {
        this.state.delete(key);
      } else {
        this.state.set(key, value);
      }
      const entries = this.history.get(key) ?? [];
      entries.push({
        txId,
        value: value ?? Buffer.alloc(0),
        isDelete: value === null,
        timestamp: { seconds: Math.floor(timestamp.getTime() / 1000), nanos: (timestamp.getTime() % 1000) * 1_000_000 },
      });
      this.history.set(key, entries);
    }
    if (event) {
      this.events.push(event);
    }
    return result;
  }

  get size(): number {
    return this.state.size;
  }
}

function iterator<T>(items: T[]) {
  let index = 0;
  return {
    next: async () => (index < items.length ? { value: items[index++], done: false } : { value: undefined as unknown as T, done: true }),
    close: async () => undefined,
  };
}

export const ISSUER: IdentityOptions = {
  mspId: 'GraphicEraMSP',
  attributes: { 'safedocs.role': 'issuer' },
};

export const READER: IdentityOptions = {
  mspId: 'GraphicEraMSP',
  id: 'x509::/OU=client/CN=reader::/CN=ca-geu',
};
