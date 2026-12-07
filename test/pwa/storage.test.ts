import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestPersistence } from '@/pwa/storage';

function setStorage(storage: unknown) {
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });
}

describe('requestPersistence', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'storage');
  });

  it('maps true to granted', async () => {
    setStorage({ persist: vi.fn().mockResolvedValue(true) });
    expect(await requestPersistence()).toBe('granted');
  });

  it('maps false to denied', async () => {
    setStorage({ persist: vi.fn().mockResolvedValue(false) });
    expect(await requestPersistence()).toBe('denied');
  });

  it('is unsupported without navigator.storage or persist()', async () => {
    setStorage(undefined);
    expect(await requestPersistence()).toBe('unsupported');
    setStorage({});
    expect(await requestPersistence()).toBe('unsupported');
  });

  it('counts a refusal by throwing as denied', async () => {
    setStorage({ persist: vi.fn().mockRejectedValue(new Error('no')) });
    expect(await requestPersistence()).toBe('denied');
  });
});
