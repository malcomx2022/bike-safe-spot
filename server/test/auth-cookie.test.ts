import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { uniqueEmail, TEST_PASSWORD } from './helpers.js';

const setCookie = (res: request.Response): string[] => {
  const raw = res.headers['set-cookie'];
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
};

describe('refresh token httpOnly cookie (S1)', () => {
  it('sets an httpOnly refresh cookie on signup and never leaks it to JS storage', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('cookie'), password: TEST_PASSWORD, fullName: 'Cookie', role: 'cyclist' });
    expect(res.status).toBe(201);

    const cookie = setCookie(res).find((c) => c.startsWith('bsc_refresh='));
    expect(cookie).toBeTruthy();
    // httpOnly (not readable by document.cookie/JS), scoped to the auth path, SameSite set.
    expect(cookie!.toLowerCase()).toContain('httponly');
    expect(cookie).toContain('Path=/api/auth');
    expect(cookie!.toLowerCase()).toContain('samesite');
    // ...and the token is not mirrored in the JSON body (which JS can read).
    expect(res.body.refreshToken).toBeUndefined();
  });

  it('refreshes using ONLY the cookie (no token in the body)', async () => {
    const agent = request.agent(app); // persists cookies like a browser
    const signup = await agent
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('cookie'), password: TEST_PASSWORD, fullName: 'Cookie', role: 'cyclist' });
    expect(signup.status).toBe(201);

    // Body is empty — the refresh token comes from the cookie the agent stored.
    const refreshed = await agent.post('/api/auth/refresh').send({});
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    // A rotated cookie is set again.
    expect(setCookie(refreshed).some((c) => c.startsWith('bsc_refresh='))).toBe(true);
  });

  it('rejects refresh with neither cookie nor body token', async () => {
    const res = await request(app).post('/api/auth/refresh').send({});
    expect(res.status).toBe(401);
  });

  it('clears the cookie on logout', async () => {
    const agent = request.agent(app);
    await agent
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('cookie'), password: TEST_PASSWORD, fullName: 'Cookie', role: 'cyclist' });
    const logout = await agent.post('/api/auth/logout').send({});
    expect(logout.status).toBe(204);
    // The Set-Cookie clears bsc_refresh (empty value / expiry in the past).
    const cleared = setCookie(logout).find((c) => c.startsWith('bsc_refresh='));
    expect(cleared).toBeTruthy();
    // After logout the (now revoked) cookie can no longer refresh.
    const after = await agent.post('/api/auth/refresh').send({});
    expect(after.status).toBe(401);
  });
});
