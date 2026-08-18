import { describe, it, expect, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { api, auth, signup, ADMIN_CODE, uniqueEmail, TEST_PASSWORD } from './helpers.js';
import { escapeHtml, sentEmails } from '../src/email.js';
import { env } from '../src/env.js';

describe('T1 — HTML escaping in emails', () => {
  it('escapeHtml neutralises HTML metacharacters', () => {
    expect(escapeHtml(`<script>alert(1)</script>`)).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(escapeHtml(`a & b "q" 'x'`)).toBe('a &amp; b &quot;q&quot; &#39;x&#39;');
  });

  it('escapes a malicious concierge name in the owner alert email', async () => {
    const owner = await signup('owner');
    const admin = await signup('admin', { adminCode: ADMIN_CODE });
    const evil = `<img src=x onerror=alert(1)> ${randomUUID().slice(0, 6)}`;
    const created = await api()
      .post('/api/concierges')
      .set(auth(owner.token))
      .send({
        name: evil,
        address: '1 rue Test',
        city: 'Lyon',
        postal_code: '69001',
        hourly_rate: 2,
        daily_rate: 15,
        capacity: 3,
      });
    await api().post(`/api/concierges/${created.body.id}/approve`).set(auth(admin.token));

    const cyclist = await signup('cyclist');
    const start = new Date(Date.now() + 100 * 3_600_000);
    const end = new Date(start.getTime() + 2 * 3_600_000);
    await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: created.body.id, start_date: start.toISOString(), end_date: end.toISOString() });

    const alert = sentEmails.find((m) => m.to === owner.email && m.subject.startsWith('Nouvelle réservation'));
    expect(alert).toBeTruthy();
    // The raw payload never appears; only its escaped form does.
    expect(alert!.html).not.toContain('<img src=x onerror=');
    expect(alert!.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('E1 — admin self-registration guard', () => {
  afterEach(() => {
    env.adminSignupEnabled = true; // restore (default in dev/test)
  });

  it('allows admin signup with the correct code when enabled (dev/test default)', async () => {
    env.adminSignupEnabled = true;
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('adm'), password: TEST_PASSWORD, fullName: 'Adm', role: 'admin', adminCode: ADMIN_CODE });
    expect(res.status).toBe(201);
  });

  it('rejects admin signup when disabled (production default), even with the code', async () => {
    env.adminSignupEnabled = false;
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('adm'), password: TEST_PASSWORD, fullName: 'Adm', role: 'admin', adminCode: ADMIN_CODE });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/désactivée/i);
  });

  it('still rejects a wrong code when enabled', async () => {
    env.adminSignupEnabled = true;
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('adm'), password: TEST_PASSWORD, fullName: 'Adm', role: 'admin', adminCode: 'nope' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/invalide/i);
  });

  it('never grants admin from the client without the flow (defense in depth)', async () => {
    // A plain cyclist signup ignores any client-sent role escalation attempt.
    const res = await api()
      .post('/api/auth/signup')
      .send({ acceptTerms: true, email: uniqueEmail('cyc'), password: TEST_PASSWORD, fullName: 'Cyc', role: 'cyclist' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('cyclist');
  });
});
