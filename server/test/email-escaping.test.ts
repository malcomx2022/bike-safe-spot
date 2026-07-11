import { describe, it, expect } from 'vitest';
import {
  escapeHtml,
  passwordResetEmailHtml,
  newReservationOwnerEmailHtml,
  reservationReminderEmailHtml,
  emailVerificationEmailHtml,
  receiptEmailHtml,
} from '../src/email.js';

// A payload that would execute if any user-controlled name were interpolated raw.
const XSS = '<img src=x onerror=alert(document.cookie)>';
const ESCAPED = '&lt;img src=x onerror=alert(document.cookie)&gt;';

/** Asserts the raw payload never appears in the HTML, only its escaped form does. */
function expectNeutralised(html: string) {
  expect(html).not.toContain('<img src=x onerror=');
  expect(html).toContain(ESCAPED);
}

describe('T1 — every email builder HTML-escapes user-controlled fields', () => {
  it('escapeHtml neutralises all HTML metacharacters', () => {
    expect(escapeHtml(`<a href="x" onmouseover='y'>& b</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onmouseover=&#39;y&#39;&gt;&amp; b&lt;/a&gt;',
    );
  });

  it('passwordResetEmailHtml escapes customerName', () => {
    expectNeutralised(passwordResetEmailHtml({ customerName: XSS, resetUrl: 'https://app/x', expiresInMinutes: 60 }));
  });

  it('newReservationOwnerEmailHtml escapes ownerName, conciergeName and cyclistName', () => {
    for (const field of ['ownerName', 'conciergeName', 'cyclistName'] as const) {
      const params = {
        ownerName: 'Owner',
        conciergeName: 'Concierge',
        cyclistName: 'Cyclist',
        start: '2030-01-01',
        end: '2030-01-02',
        total: '10 €',
        [field]: XSS,
      };
      expectNeutralised(newReservationOwnerEmailHtml(params));
    }
  });

  it('reservationReminderEmailHtml escapes customerName and conciergeName', () => {
    for (const field of ['customerName', 'conciergeName'] as const) {
      const params = { customerName: 'C', conciergeName: 'K', start: 's', end: 'e', [field]: XSS };
      expectNeutralised(reservationReminderEmailHtml(params));
    }
  });

  it('emailVerificationEmailHtml escapes customerName', () => {
    expectNeutralised(emailVerificationEmailHtml({ customerName: XSS, verifyUrl: 'https://app/v', expiresInHours: 24 }));
  });

  it('receiptEmailHtml escapes customerName and conciergeName', () => {
    for (const field of ['customerName', 'conciergeName'] as const) {
      const params = { customerName: 'C', conciergeName: 'K', total: '10 €', start: 's', end: 'e', [field]: XSS };
      expectNeutralised(receiptEmailHtml(params));
    }
  });
});
