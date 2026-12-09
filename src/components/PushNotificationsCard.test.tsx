import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PushNotificationsCard from './PushNotificationsCard';

const api = vi.hoisted(() => ({ getPushNotificationPrefs: vi.fn(), updatePushNotificationPrefs: vi.fn() }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api };
});
vi.mock('@/hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({ status: 'on', busy: false, enable: vi.fn(), disable: vi.fn() }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ userRole: 'cyclist' }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const prefs = { reservation_reminder: true, new_reservation: true, payment_receipt: false };

describe('PushNotificationsCard', () => {
  beforeEach(() => {
    api.getPushNotificationPrefs.mockReset();
  });

  it('lot AF (F5) — une lecture échouée propose « Réessayer » au lieu d’un chargement sans fin', async () => {
    api.getPushNotificationPrefs.mockRejectedValueOnce(new Error('panne')).mockResolvedValueOnce(prefs);
    render(<PushNotificationsCard />);
    expect(await screen.findByText('Impossible de charger vos préférences de notifications.')).toBeInTheDocument();
    expect(screen.queryByText('Chargement…')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByLabelText('Rappels de réservation')).toBeChecked();
    expect(api.getPushNotificationPrefs).toHaveBeenCalledTimes(2);
  });
});
