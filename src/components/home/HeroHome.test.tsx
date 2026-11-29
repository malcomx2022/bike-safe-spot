import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import HeroHome from './HeroHome';

const config = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));
vi.mock('@/hooks/useConfig', () => ({ useConfig: () => config.current }));

const renderHero = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<HeroHome />} />
        <Route path="/pass" element={<p>Page pass</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('HeroHome', () => {
  beforeEach(() => {
    config.current = undefined;
  });

  it('met le pass en avant et garde l’accès ponctuel en second', async () => {
    const user = userEvent.setup();
    renderHero();
    expect(screen.getByRole('button', { name: 'Accès ponctuel' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Prendre un pass/ }));
    expect(await screen.findByText('Page pass')).toBeInTheDocument();
  });

  it('revient à la recherche de conciergerie quand les pass sont désactivés', () => {
    config.current = { passes_enabled: false, hourly_enabled: true };
    renderHero();
    expect(screen.queryByRole('button', { name: /Prendre un pass/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Trouver une conciergerie/ })).toBeInTheDocument();
  });
});
