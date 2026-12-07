import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ReviewsList from './ReviewsList';
import type { Review } from '@/hooks/useReviews';

// Lot N : la liste publique ne sert plus l'identifiant du cycliste ; seul `is_mine` (calculé par
// le serveur pour le lecteur connecté) ouvre la modification et la suppression.
const review = (over: Partial<Review>): Review => ({
  id: 'r1',
  concierge_id: 'c1',
  rating: 4,
  comment: 'Bien',
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  cyclist_name: 'Camille',
  is_mine: false,
  ...over,
});

describe('ReviewsList', () => {
  it('n’offre modifier/supprimer que sur l’avis du lecteur', () => {
    render(<ReviewsList reviews={[review({ id: 'a', is_mine: true }), review({ id: 'b', cyclist_name: 'Alex' })]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Modifier mon avis' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Supprimer mon avis' })).toBeInTheDocument();
    expect(screen.getByText('Alex')).toBeInTheDocument();
  });
});
