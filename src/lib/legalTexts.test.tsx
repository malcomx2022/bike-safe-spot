import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TERMS_VERSION, TERMS_VERSION_LABEL, WITHDRAWAL_FORM_LINES } from './legalTexts';
import Terms from '@/pages/Terms';
import Privacy from '@/pages/Privacy';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

function renderPage(page: JSX.Element) {
  // Réglages jamais chargés : la page doit se rendre sans médiateur configuré.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Lot AN : les pages légales affichent la version que le serveur horodate dans les consentements. */
describe('Lot AN — CGU et politique de confidentialité', () => {
  it('même version que TERMS_VERSION du serveur, date affichée concordante', () => {
    const server = read('server/src/routes/auth.ts').match(/export const TERMS_VERSION = '([^']+)'/)?.[1];
    expect(server).toBe(TERMS_VERSION);
    const [y, m, d] = TERMS_VERSION.split('.')[0].split('-').map(Number);
    const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(TERMS_VERSION_LABEL).toBe(`Version du ${label}`);
  });

  it('les CGU énoncent la rétractation des pass, son exclusion et le formulaire type', () => {
    renderPage(<Terms />);
    expect(screen.getByRole('heading', { level: 1, name: /conditions générales/i })).toBeInTheDocument();
    expect(screen.getByText(TERMS_VERSION_LABEL)).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/L221-28 12°/);
    expect(text).toMatch(/14 jours/);
    expect(text).toMatch(/Se rétracter du contrat ici/);
    expect(text).toMatch(/L215-1/);
    for (const line of WITHDRAWAL_FORM_LINES) expect(text).toContain(line);
    expect(screen.getByRole('heading', { name: /modèle de formulaire de rétractation/i })).toBeInTheDocument();
  });

  it('les CGU portent les décisions D1, D2, D3, D6 et D7', () => {
    renderPage(<Terms />);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/18 ans ou plus/); // D6
    expect(text).toMatch(/5\s000 € par vélo/); // D1 : minimum d'assurance de l'hôte…
    expect(text).toMatch(/ne limite votre droit à réparation/); // … jamais un plafond opposé au cycliste
    expect(text).toMatch(/tribunaux de Lyon/); // D2
    expect(text).toMatch(/droit français/);
    expect(text).toMatch(/professionnel.*particulier/s); // D3
    expect(text).toMatch(/15 jours/); // préavis P2B
    expect(screen.getByRole('link', { name: /comment les conciergeries sont classées/i })).toHaveAttribute('href', '/classement');
    expect(text).toMatch(/médiateur de la consommation/); // D7
    expect(text).not.toMatch(/\[pays applicable\]|\[ville\]|\[Préciser/);
  });

  it('la politique de confidentialité nomme les sous-traitants et les durées (D5, D8)', () => {
    renderPage(<Privacy />);
    expect(screen.getByText(TERMS_VERSION_LABEL)).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    for (const name of ['IONOS', 'Stripe', 'Resend', 'Mapbox', 'Data Privacy Framework']) expect(text).toContain(name);
    expect(text).toMatch(/3 ans/);
    expect(text).toMatch(/90 jours/);
    expect(text).toMatch(/1 an/);
    expect(text).toMatch(/10 ans/);
    expect(text).not.toMatch(/\[durée\]|hébergeur \[nom\]/);
  });
});
