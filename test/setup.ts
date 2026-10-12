// Unit-test environment: a fake IndexedDB for Dexie, Node's WebCrypto for PIN hashing, and no service worker.
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';

if (!(globalThis as any).crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
(globalThis as any).structuredClone ??= (v: unknown) => JSON.parse(JSON.stringify(v));
