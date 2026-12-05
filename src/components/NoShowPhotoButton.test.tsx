import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NoShowPhotoButton from './NoShowPhotoButton';

const getNoShowPhoto = vi.fn();
vi.mock('@/lib/api', () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return { ApiError, api: { getNoShowPhoto: (...a: unknown[]) => getNoShowPhoto(...a) } };
});

describe('NoShowPhotoButton', () => {
  beforeEach(() => {
    getNoShowPhoto.mockReset();
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
  });

  it('charge la photo privée à la demande et libère son URL à la fermeture', async () => {
    getNoShowPhoto.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    const user = userEvent.setup();
    render(<NoShowPhotoButton reservationId="r1" label="Jean" />);
    expect(getNoShowPhoto).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Voir la photo du constat de Jean' }));
    const img = await screen.findByRole('img', { name: /Emplacement photographié lors du constat de Jean/ });
    expect(img).toHaveAttribute('src', 'blob:photo');
    expect(getNoShowPhoto).toHaveBeenCalledWith('r1');

    await user.keyboard('{Escape}');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });

  it('affiche l’erreur et propose de réessayer', async () => {
    const { ApiError } = await import('@/lib/api');
    getNoShowPhoto.mockRejectedValueOnce(new ApiError(404, 'Aucune photo pour ce constat'));
    getNoShowPhoto.mockResolvedValueOnce(new Blob(['x'], { type: 'image/jpeg' }));
    const user = userEvent.setup();
    render(<NoShowPhotoButton reservationId="r1" label="Jean" />);
    await user.click(screen.getByRole('button', { name: 'Voir la photo du constat de Jean' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Aucune photo pour ce constat');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });
});
