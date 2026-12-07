import { expect, test } from '@playwright/test';

/**
 * Against a real backend (backend/docker-compose.yml + the API) whose CORS allows this origin and whose
 * counter and admin accounts are seeded. The web build must use the same API: build with
 * VITE_API_BASE_URL=$E2E_API_URL. Skipped unless E2E_API_URL is set.
 */
const apiUrl = process.env.E2E_API_URL;
test.skip(!apiUrl, 'E2E_API_URL is not set');

test('the real API answers its health check and refuses an unknown sign-in', async ({ request }) => {
  const health = await request.get(`${apiUrl}/health`);
  expect(health.ok()).toBe(true);
  const login = await request.post(`${apiUrl}/api/auth/login`, {
    data: { username: 'nobody', password: 'wrong-password', deviceId: 'e2e-device' },
  });
  expect(login.status()).toBe(401);
});
