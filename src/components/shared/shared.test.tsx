import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { StatusPill } from './StatusPill';
import { CodeBlock } from './CodeBlock';
import { CheckCode } from './CheckCode';
import { AmenityIcon } from './AmenityIcon';
import { ConciergeCard, type ConciergeCardData } from './ConciergeCard';
import { EmptyState, ErrorState, LoadingRows } from './States';
import { DataTable } from './DataTable';
import { SlotPicker } from './SlotPicker';

// Ce fichier tient lieu de documentation exécutable : chaque primitive y est
// montée dans les états qu'elle doit savoir rendre, y compris ceux qu'on oublie
// — décompte inconnu, statut absent de la table, tableau vide.

describe('StatusPill', () => {
  it('traduit la valeur brute de l’API et ne laisse jamais l’anglais à l’écran', () => {
    render(<StatusPill domain="reservation" status="in_progress" />);
    expect(screen.getByText('En cours')).toBeInTheDocument();
    expect(screen.queryByText('in_progress')).not.toBeInTheDocument();
  });

  it('affiche un statut inconnu tel quel plutôt que de masquer l’information', () => {
    render(<StatusPill domain="payment" status="chargeback" />);
    expect(screen.getByText('chargeback')).toBeInTheDocument();
  });

  it('ne fait jamais porter l’information par la seule couleur', () => {
    // Le libellé reste écrit même sans icône : c'est ce qui rend la pastille
    // lisible en noir et blanc et pour un lecteur daltonien.
    const { container } = render(
      <StatusPill domain="reservation" status="cancelled" hideIcon />,
    );
    expect(screen.getByText('Annulée')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('CodeBlock', () => {
  it('rend le code en chasse fixe et sélectionnable d’un bloc', () => {
    render(<CodeBlock label="Code PIN" value="428913" />);
    const code = screen.getByText('428913');
    expect(code.className).toContain('font-mono');
    expect(code.className).toContain('select-all');
  });

  it('copie le code et annonce la copie aux lecteurs d’écran', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<CodeBlock label="Référence" value="LOT-2026-08" copyable />);
    fireEvent.click(screen.getByRole('button', { name: /copier/i }));

    expect(writeText).toHaveBeenCalledWith('LOT-2026-08');
    expect(await screen.findByRole('status')).toHaveTextContent('Code copié');
  });

  it('ne casse pas quand le presse-papiers est refusé', async () => {
    // Contexte non sécurisé ou permission refusée : le code reste lisible et
    // sélectionnable à la main, on n'affiche pas d'erreur pour autant.
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.assign(navigator, { clipboard: { writeText } });

    render(<CodeBlock value="428913" copyable />);
    fireEvent.click(screen.getByRole('button', { name: /copier/i }));

    expect(await screen.findByText('428913')).toBeInTheDocument();
  });
});

describe('CheckCode', () => {
  it('présente le PIN à égalité avec le QR', () => {
    render(<CheckCode title="Dépôt du vélo" qrDataUrl="data:image/png;base64,xxx" pin="428913" />);
    expect(screen.getByText('Dépôt du vélo')).toBeInTheDocument();
    expect(screen.getByText('428913')).toBeInTheDocument();
  });

  it('reste utilisable quand le QR n’a pas pu être rendu', () => {
    // Le scan n'est pas le seul chemin : sans image, le code dicté suffit.
    render(<CheckCode title="Dépôt du vélo" qrDataUrl={null} pin="428913" />);
    expect(screen.getByText(/n’a pas pu être affiché/)).toBeInTheDocument();
    expect(screen.getByText('428913')).toBeInTheDocument();
  });
});

describe('AmenityIcon', () => {
  it('nomme l’équipement même sans libellé visible', () => {
    render(<AmenityIcon amenity="Surveillance 24/7" />);
    expect(screen.getByText('Surveillance 24/7')).toBeInTheDocument();
  });

  it('accepte une valeur inconnue sans disparaître', () => {
    // Les équipements sont des chaînes libres en base : une valeur hors table
    // doit rester affichée, avec un pictogramme neutre.
    render(<AmenityIcon amenity="Local chauffé" withLabel />);
    expect(screen.getByText('Local chauffé')).toBeInTheDocument();
  });
});

const concierge: ConciergeCardData = {
  id: 'c1',
  name: 'Atelier de la Gare',
  city: 'Nantes',
  address: '3 rue des Olivettes',
  hourly_rate: 3,
  amenities: ['Surveillance 24/7', 'Douches'],
  images: [],
};

describe('ConciergeCard', () => {
  it('annonce les places libres au pluriel correct', () => {
    render(<ConciergeCard concierge={concierge} availableCount={4} />);
    expect(screen.getByText('4 places libres')).toBeInTheDocument();
  });

  it('distingue « complet » d’un décompte inconnu', () => {
    // La confusion des deux avait déjà fait disparaître des conciergeries
    // disponibles des résultats : zéro place et décompte manquant ne sont pas
    // la même chose.
    const { rerender } = render(<ConciergeCard concierge={concierge} availableCount={0} />);
    expect(screen.getByText('Complet sur ce créneau')).toBeInTheDocument();

    rerender(<ConciergeCard concierge={concierge} availableCount={null} />);
    expect(screen.getByText('Disponibilité à confirmer')).toBeInTheDocument();
    expect(screen.queryByText('Complet sur ce créneau')).not.toBeInTheDocument();
  });

  it('ne dit rien des places tant qu’aucun créneau n’est choisi', () => {
    render(<ConciergeCard concierge={concierge} />);
    expect(screen.queryByText(/place/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Complet/)).not.toBeInTheDocument();
  });
});

describe('États', () => {
  it('propose une action plutôt que de constater une absence', () => {
    render(
      <EmptyState
        title="Aucune réservation à venir"
        description="Trouvez une conciergerie près de chez vous."
        action={<button type="button">Trouver une conciergerie</button>}
      />,
    );
    expect(screen.getByRole('button', { name: 'Trouver une conciergerie' })).toBeInTheDocument();
  });

  it('relaie le message du serveur au lieu de le remplacer par une formule creuse', () => {
    render(<ErrorState message="Serveur indisponible" />);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Serveur indisponible')).toBeInTheDocument();
  });

  it('n’affiche « Réessayer » que si une action de reprise existe', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ErrorState message="Panne" />);
    expect(screen.queryByRole('button', { name: /réessayer/i })).not.toBeInTheDocument();

    rerender(<ErrorState message="Panne" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('annonce l’attente sans faire énumérer des blocs vides', () => {
    render(<LoadingRows rows={2} />);
    expect(screen.getByText('Chargement en cours')).toBeInTheDocument();
  });
});

interface Row {
  id: string;
  nom: string;
  montant: number;
}

const rows: Row[] = [
  { id: 'b', nom: 'Bernard', montant: 30 },
  { id: 'a', nom: 'Alice', montant: 10 },
  { id: 'c', nom: 'Camille', montant: 20 },
];

const columns = [
  { key: 'nom', header: 'Nom', cell: (r: Row) => r.nom, sortValue: (r: Row) => r.nom },
  { key: 'montant', header: 'Montant', cell: (r: Row) => `${r.montant} €` },
];

const bodyNames = () =>
  screen
    .getAllByRole('row')
    .slice(1) // la première ligne est l'en-tête
    .map((tr) => within(tr).getAllByRole('cell')[0].textContent);

describe('DataTable', () => {
  it('trie sur la colonne demandée, puis revient à l’ordre du serveur', () => {
    render(<DataTable caption="Test" rows={rows} columns={columns} rowKey={(r) => r.id} />);
    const entete = screen.getByRole('button', { name: /Nom/ });

    fireEvent.click(entete);
    expect(bodyNames()).toEqual(['Alice', 'Bernard', 'Camille']);

    fireEvent.click(entete);
    expect(bodyNames()).toEqual(['Camille', 'Bernard', 'Alice']);

    // Troisième clic : l'ordre d'origine, celui que le serveur a choisi.
    fireEvent.click(entete);
    expect(bodyNames()).toEqual(['Bernard', 'Alice', 'Camille']);
  });

  it('déclare l’ordre courant aux lecteurs d’écran', () => {
    render(<DataTable caption="Test" rows={rows} columns={columns} rowKey={(r) => r.id} />);
    fireEvent.click(screen.getByRole('button', { name: /Nom/ }));
    expect(screen.getByRole('columnheader', { name: /Nom/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('ne rend pas cliquable une colonne sans clé de tri', () => {
    render(<DataTable caption="Test" rows={rows} columns={columns} rowKey={(r) => r.id} />);
    expect(screen.queryByRole('button', { name: /Montant/ })).not.toBeInTheDocument();
  });

  it('ne trie pas le tableau du parent en place', () => {
    // Muter le tableau reçu casserait le rendu là où le parent le réutilise.
    const original = [...rows];
    render(<DataTable caption="Test" rows={rows} columns={columns} rowKey={(r) => r.id} />);
    fireEvent.click(screen.getByRole('button', { name: /Nom/ }));
    expect(rows).toEqual(original);
  });

  it('remonte la sélection au parent, qui en garde la maîtrise', () => {
    const onChange = vi.fn();
    render(
      <DataTable
        caption="Test"
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        selection={{ selected: new Set(), onChange }}
      />,
    );
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Sélectionner la ligne' })[0]);
    expect(onChange).toHaveBeenCalledWith(new Set(['b']));
  });

  it('montre l’état vide quand il n’y a rien, et le squelette pendant le chargement', () => {
    const { rerender } = render(
      <DataTable caption="Test" rows={[]} columns={columns} rowKey={(r) => r.id} />,
    );
    expect(screen.getByText('Rien à afficher pour l’instant')).toBeInTheDocument();

    rerender(
      <DataTable caption="Test" rows={[]} columns={columns} rowKey={(r) => r.id} loading />,
    );
    expect(screen.getByText('Chargement en cours')).toBeInTheDocument();
  });

  it('masque la pagination quand il n’y a qu’une page', () => {
    const { rerender } = render(
      <DataTable
        caption="Test"
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        pagination={{ page: 1, pageCount: 1, onPageChange: vi.fn() }}
      />,
    );
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    rerender(
      <DataTable
        caption="Test"
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        pagination={{ page: 1, pageCount: 3, onPageChange: vi.fn() }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled();
    expect(screen.getByText('Page 1 sur 3')).toBeInTheDocument();
  });
});

describe('SlotPicker', () => {
  const slot = { start: '2026-09-10T09:00', end: '2026-09-10T18:00' };

  it('distingue les quatre situations du décompte', () => {
    const { rerender } = render(<SlotPicker value={{ start: '', end: '' }} onChange={vi.fn()} />);
    expect(screen.getByText(/Choisissez un créneau/)).toBeInTheDocument();

    rerender(<SlotPicker value={slot} onChange={vi.fn()} loading />);
    expect(screen.getByText(/Recherche des places libres/)).toBeInTheDocument();

    rerender(<SlotPicker value={slot} onChange={vi.fn()} availableCount={null} />);
    expect(screen.getByText(/indisponibles pour l’instant/)).toBeInTheDocument();

    rerender(<SlotPicker value={slot} onChange={vi.fn()} availableCount={0} />);
    expect(screen.getByText('Complet sur ce créneau.')).toBeInTheDocument();

    rerender(<SlotPicker value={slot} onChange={vi.fn()} availableCount={1} />);
    expect(screen.getByText('1 place libre sur ce créneau.')).toBeInTheDocument();
  });

  it('signale une fin antérieure au début sans attendre le refus du serveur', () => {
    render(
      <SlotPicker
        value={{ start: '2026-09-10T18:00', end: '2026-09-10T09:00' }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('La fin doit être postérieure au début.');
    expect(screen.getByLabelText('Fin')).toHaveAttribute('aria-invalid', 'true');
  });

  it('remonte chaque changement au parent', () => {
    const onChange = vi.fn();
    render(<SlotPicker value={{ start: '', end: '' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Début'), { target: { value: '2026-09-10T09:00' } });
    expect(onChange).toHaveBeenCalledWith({ start: '2026-09-10T09:00', end: '' });
  });
});
