import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReviewForm from './ReviewForm';

describe('ReviewForm — note au clavier (Q-5)', () => {
  it('names every star and exposes the selection', async () => {
    render(<ReviewForm onSubmit={vi.fn()} />);
    const group = screen.getByRole('radiogroup', { name: /note/i });
    expect(group).toBeInTheDocument();
    const stars = screen.getAllByRole('radio');
    expect(stars).toHaveLength(5);
    expect(stars[0]).toHaveAccessibleName('1 étoile sur 5 — Très décevant');
    expect(stars[4]).toHaveAccessibleName('5 étoiles sur 5 — Excellent');

    await userEvent.click(stars[3]);
    expect(stars[3]).toHaveAttribute('aria-checked', 'true');
    expect(stars[2]).toHaveAttribute('aria-checked', 'false');
  });

  it('rates and submits with the keyboard alone', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ReviewForm onSubmit={onSubmit} />);
    const user = userEvent.setup();

    // Une seule étoile dans l'ordre de tabulation ; les flèches déplacent la note.
    await user.tab();
    const stars = screen.getAllByRole('radio');
    expect(stars[0]).toHaveFocus();
    await user.keyboard('{Enter}{ArrowRight}{ArrowRight}');
    expect(stars[2]).toHaveFocus();
    expect(stars[2]).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{End}');
    expect(stars[4]).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{ArrowLeft}');
    expect(stars[3]).toHaveAttribute('aria-checked', 'true');

    await user.tab(); // commentaire
    await user.tab(); // bouton d'envoi
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(4, ''));
  });
});
