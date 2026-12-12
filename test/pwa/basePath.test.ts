import { describe, expect, it } from 'vitest';
import { apiPathPattern } from '@/pwa/apiPath';
import { basePath } from '@/config/basePath';

describe('basePath', () => {
  it('is / by default and always has a slash at each end', () => {
    expect(basePath(undefined)).toBe('/');
    expect(basePath('')).toBe('/');
    expect(basePath('/')).toBe('/');
    expect(basePath('/bus-mis/')).toBe('/bus-mis/');
    expect(basePath('bus-mis')).toBe('/bus-mis/');
    expect(basePath(' /bus-mis ')).toBe('/bus-mis/');
  });
});

describe('apiPathPattern', () => {
  it('at the root: /api and below, nothing else', () => {
    const p = apiPathPattern('/');
    expect(['/api', '/api/', '/api/auth/login'].every((u) => p.test(u))).toBe(true);
    expect(['/', '/admin', '/apiary', '/bus-mis/api/x'].some((u) => p.test(u))).toBe(false);
  });

  it('under /bus-mis/: only /bus-mis/api and below', () => {
    const p = apiPathPattern('/bus-mis/');
    expect(['/bus-mis/api', '/bus-mis/api/', '/bus-mis/api/sync/pull'].every((u) => p.test(u))).toBe(true);
    expect(['/api/x', '/bus-mis/', '/bus-mis/admin', '/bus-mis/apiary', '/bus-misXapi/x'].some((u) => p.test(u))).toBe(false);
  });
});
