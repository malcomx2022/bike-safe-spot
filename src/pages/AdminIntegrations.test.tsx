import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import type { IntegrationsDTO } from '@/lib/apiTypes';
import AdminIntegrations from './AdminIntegrations';

const adminIntegrations = vi.fn();
const testIntegration = vi.fn();
const authState = vi.hoisted(() => ({ role: 'admin' }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'a1', email: 'admin@example.com', role: authState.role },
    userRole: authState.role,
    loading: false,
    signOut: vi.fn(),
  }),
}));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    api: {
      adminIntegrations: () => adminIntegrations(),
      testIntegration: (...a: unknown[]) => testIntegration(...a),
    },
  };
});

const data: IntegrationsDTO = {
  environment: 'development',
  services: [
    { id: 'stripe', label: 'Paiements (Stripe)', status: 'mock', details: ['Aucune clé : paiements simulés'], testable: false },
    { id: 'email', label: 'Emails (Resend)', status: 'active', details: ['Expéditeur : test'], testable: true },
  ],
  readiness: [
    { id: 'payments', label: 'Paiement Stripe en clé live', required: true, ok: false, hint: 'STRIPE_SECRET_KEY (sk_live_…)' },
    { id: 'secrets', label: 'Secrets de signature forts', required: true, ok: true, hint: 'JWT_ACCESS_SECRET…' },
    { id: 'push', label: 'Notifications push', required: false, ok: false, hint: 'VAPID_PUBLIC_KEY' },
  ],
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/admin/integrations']}>
      <Routes>
        <Route path="/admin/integrations" element={<AdminIntegrations />} />
        <Route path="/" element={<p>Accueil</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('AdminIntegrations', () => {
  beforeEach(() => {
    authState.role = 'admin';
    adminIntegrations.mockReset().mockResolvedValue(data);
    testIntegration.mockReset();
  });

  it('liste ce qui bloque la mise en ligne, avec la marche à suivre', async () => {
    renderPage();
    expect(await screen.findByText(/1 point\(s\) bloquant\(s\)/)).toBeInTheDocument();
    expect(screen.getByText('STRIPE_SECRET_KEY (sk_live_…)')).toBeInTheDocument();
    // Un point déjà prêt ne montre pas sa consigne.
    expect(screen.queryByText('JWT_ACCESS_SECRET…')).toBeNull();
    expect(screen.getByText('Simulé')).toBeInTheDocument();
  });

  it('ne propose un test que pour un service qui en a un', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: 'Tester Emails (Resend)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tester Paiements (Stripe)' })).toBeNull();
  });

  it('affiche le résultat du test', async () => {
    testIntegration.mockResolvedValue({ ok: true, message: 'Email envoyé à admin@example.com.', duration_ms: 12 });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Tester Emails (Resend)' }));
    expect(testIntegration).toHaveBeenCalledWith('email');
    expect(await screen.findByRole('status')).toHaveTextContent('Réussi : Email envoyé à admin@example.com. (12 ms)');
  });

  it('affiche un refus de l’API comme un échec', async () => {
    testIntegration.mockRejectedValue(new ApiError(409, 'Ce service n’a pas de test'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Tester Emails (Resend)' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Échec : Ce service n’a pas de test');
  });

  it('propose de réessayer après un échec de chargement', async () => {
    adminIntegrations.mockReset().mockRejectedValueOnce(new ApiError(503, 'Service indisponible')).mockResolvedValueOnce(data);
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Service indisponible');
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Services')).toBeInTheDocument();
  });

  it('renvoie un non-admin à l’accueil', async () => {
    authState.role = 'owner';
    renderPage();
    expect(await screen.findByText('Accueil')).toBeInTheDocument();
  });
});
