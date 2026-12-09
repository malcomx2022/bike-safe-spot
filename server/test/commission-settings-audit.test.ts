import { describe, it, expect } from 'vitest';
import { api, signup, auth, ADMIN_CODE, createApprovedConcierge, window, pinCommissionRate } from './helpers.js';

const adminAccount = () => signup('admin', { adminCode: ADMIN_CODE });

const auditEntries = async (token: string, action: string) => {
  const res = await api().get('/api/admin/audit-logs').query({ action }).set(auth(token));
  return res.body.logs as { target_id: string; metadata: Record<string, unknown> }[];
};

describe('commission rate changes', () => {
  it('records the previous and new rate in the audit log', async () => {
    const admin = await adminAccount();

    // Palier connu en vigueur (épinglé en base : une hausse par l'API attend 15 jours).
    await pinCommissionRate(0.11, 0.5);

    const created = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.18, fixed_fee: 1, description: 'Hausse au titre du test' });
    expect(created.status).toBe(201);

    // Le paramètre financier le plus structurant de la plateforme ne laissait
    // aucune trace : ni son auteur, ni sa valeur précédente.
    const entries = await auditEntries(admin.token, 'commission.rate_change');
    const entry = entries.find((e) => e.target_id === created.body.id);
    expect(entry).toBeTruthy();
    expect(entry!.metadata.from).toEqual({ rate: 0.11, fixed_fee: 0.5 });
    expect(entry!.metadata.to).toEqual({ rate: 0.18, fixed_fee: 1 });
    expect(entry!.metadata.description).toBe('Hausse au titre du test');
    // Lot AL (P2B) : une hausse est programmée, jamais immédiate.
    expect(entry!.metadata.scheduled).toBe(true);
    expect(created.body.is_active).toBe(false);
    expect(created.body.status).toBe('scheduled');
    await pinCommissionRate();
  });

  it('refuses a version without a justification', async () => {
    const admin = await adminAccount();

    const res = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.2, fixed_fee: 0 });
    expect(res.status).toBe(400);

    const blank = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 0.2, fixed_fee: 0, description: '  ' });
    expect(blank.status).toBe(400);
  });

  it('still rejects a rate outside [0, 1]', async () => {
    const admin = await adminAccount();
    const res = await api()
      .post('/api/commission-settings')
      .set(auth(admin.token))
      .send({ commission_rate: 1.5, fixed_fee: 0, description: 'Hors bornes' });
    expect(res.status).toBe(400);
  });
});

describe('admin refunds', () => {
  it('requires a reason and records the refund in the audit log', async () => {
    const { concierge, admin } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(920) });
    await api().post(`/api/payments/${created.body.id}/confirm`).set(auth(cyclist.token));

    const noReason = await api()
      .post(`/api/payments/${created.body.id}/refund`)
      .set(auth(admin.token))
      .send({});
    expect(noReason.status).toBe(400);

    const refunded = await api()
      .post(`/api/payments/${created.body.id}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Geste commercial après incident' });
    expect(refunded.status).toBe(200);
    expect(refunded.body.payment_status).toBe('refunded');

    // `dispute.resolve` consigne le même mouvement d'argent depuis toujours.
    const entries = await auditEntries(admin.token, 'payment.refund');
    const entry = entries.find((e) => e.target_id === created.body.id);
    expect(entry).toBeTruthy();
    expect(entry!.metadata.reason).toBe('Geste commercial après incident');
    expect(entry!.metadata.commission_was_paid_out).toBe(false);
  });

  it('still refuses to refund an unpaid reservation', async () => {
    const { concierge, admin } = await createApprovedConcierge(3);
    const cyclist = await signup('cyclist');
    const created = await api()
      .post('/api/reservations')
      .set(auth(cyclist.token))
      .send({ concierge_id: concierge.id, ...window(921) });

    const res = await api()
      .post(`/api/payments/${created.body.id}/refund`)
      .set(auth(admin.token))
      .send({ reason: 'Tentative sur une réservation impayée' });
    expect(res.status).toBe(400);
  });
});
