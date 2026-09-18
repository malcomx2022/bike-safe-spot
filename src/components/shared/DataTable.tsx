import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { EmptyState, LoadingRows } from './States';

export interface DataTableColumn<T> {
  /** Identifiant stable de la colonne ; sert aussi de clé de tri. */
  key: string;
  header: ReactNode;
  /** Rendu de la cellule. */
  cell: (row: T) => ReactNode;
  /**
   * Valeur à comparer pour le tri. Sa présence rend l'en-tête cliquable ;
   * son absence signifie « cette colonne ne se trie pas ».
   */
  sortValue?: (row: T) => string | number;
  /** Colonne repliée sous 768px dans la vue en cartes (détail secondaire). */
  secondary?: boolean;
  className?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: DataTableColumn<T>[];
  /** Clé stable d'une ligne. Ne renvoie jamais l'index : la ligne se déplace au tri. */
  rowKey: (row: T) => string;
  /** Description du tableau pour les lecteurs d'écran (`<caption>`, visuellement masqué). */
  caption: string;
  loading?: boolean;
  /** Rendu quand `rows` est vide et que le chargement est terminé. */
  empty?: ReactNode;
  /** Active la colonne de cases à cocher. Piloté par le parent. */
  selection?: {
    selected: Set<string>;
    onChange: (selected: Set<string>) => void;
  };
  /** Pagination affichée sous le tableau. Le parent pagine, la primitive n'a pas d'état. */
  pagination?: {
    page: number;
    pageCount: number;
    onPageChange: (page: number) => void;
  };
  className?: string;
}

type SortState = { key: string; direction: 'asc' | 'desc' } | null;

/**
 * Tableau de données des écrans propriétaire et admin.
 *
 *   <DataTable
 *     caption="Commissions de la période"
 *     rows={commissions}
 *     rowKey={(c) => c.id}
 *     columns={[
 *       { key: 'date', header: 'Date', cell: (c) => formatDate(c.created_at),
 *         sortValue: (c) => c.created_at },
 *       { key: 'statut', header: 'Statut',
 *         cell: (c) => <StatusPill domain="commission" status={c.status} /> },
 *     ]}
 *     pagination={{ page, pageCount, onPageChange: setPage }}
 *   />
 *
 * Trois points structurants :
 *
 * - **Le tri est local, la pagination ne l'est pas.** Trier réordonne les lignes
 *   déjà reçues ; paginer demande une autre page au serveur. Confondre les deux
 *   donnerait un tri qui ne porte que sur la page affichée en se faisant passer
 *   pour un tri global.
 * - **Sous 768px, le tableau devient une liste de cartes.** Un tableau à défilement
 *   horizontal sur téléphone se lit mal et masque des colonnes sans le dire.
 * - **La primitive ne va chercher aucune donnée.** Elle reçoit ses lignes, son
 *   état de chargement, sa page ; le parent garde la maîtrise des appels.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  loading = false,
  empty,
  selection,
  pagination,
  className,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<SortState>(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sortValue) return rows;
    const factor = sort.direction === 'asc' ? 1 : -1;
    // Copie : trier `rows` en place muterait le tableau du parent, et un état
    // React muté ne redéclenche pas de rendu là où on l'attend.
    return [...rows].sort((a, b) => {
      const va = column.sortValue!(a);
      const vb = column.sortValue!(b);
      if (va === vb) return 0;
      return (va < vb ? -1 : 1) * factor;
    });
  }, [rows, columns, sort]);

  const toggleSort = (key: string) =>
    setSort((prev) =>
      prev?.key === key
        ? prev.direction === 'asc'
          ? { key, direction: 'desc' }
          : null // troisième clic : retour à l'ordre du serveur
        : { key, direction: 'asc' },
    );

  const allSelected = selection != null && rows.length > 0 && rows.every((r) => selection.selected.has(rowKey(r)));

  const toggleAll = () => {
    if (!selection) return;
    selection.onChange(allSelected ? new Set() : new Set(rows.map(rowKey)));
  };

  const toggleOne = (key: string) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selection.onChange(next);
  };

  if (loading) return <LoadingRows rows={4} className={className} />;

  if (rows.length === 0) {
    return <>{empty ?? <EmptyState title="Rien à afficher pour l’instant" />}</>;
  }

  return (
    <div className={className}>
      {/* Vue tableau, à partir de 768px. */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="sticky top-0 z-10 bg-background">
              {selection && (
                <th scope="col" className="w-10 border-b border-border p-2">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={toggleAll}
                    aria-label="Tout sélectionner"
                  />
                </th>
              )}
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  // `aria-sort` dit l'ordre courant aux lecteurs d'écran, que la
                  // seule flèche laisserait deviner.
                  aria-sort={
                    sort?.key === column.key
                      ? sort.direction === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : undefined
                  }
                  className={cn(
                    'border-b border-border p-2 text-left font-medium text-muted-foreground',
                    column.className,
                  )}
                >
                  {column.sortValue ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(column.key)}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                    >
                      {column.header}
                      <SortIcon active={sort?.key === column.key} direction={sort?.direction} />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const key = rowKey(row);
              return (
                <tr key={key} className="border-b border-border last:border-0">
                  {selection && (
                    <td className="p-2">
                      <Checkbox
                        checked={selection.selected.has(key)}
                        onCheckedChange={() => toggleOne(key)}
                        aria-label="Sélectionner la ligne"
                      />
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key} className={cn('p-2 align-top', column.className)}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Vue cartes, sous 768px. Chaque cellule reprend son en-tête en étiquette :
          sans lui, une valeur isolée ne dit pas de quoi elle est la valeur. */}
      <ul className="space-y-3 md:hidden">
        {sorted.map((row) => {
          const key = rowKey(row);
          return (
            <li key={key} className="space-y-2 rounded-lg border border-border p-4">
              {selection && (
                <Checkbox
                  checked={selection.selected.has(key)}
                  onCheckedChange={() => toggleOne(key)}
                  aria-label="Sélectionner la ligne"
                />
              )}
              {columns.map((column) => (
                <div key={column.key} className="flex items-baseline justify-between gap-3">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">
                    {column.header}
                  </span>
                  <span className="text-right text-sm">{column.cell(row)}</span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {pagination && pagination.pageCount > 1 && (
        <nav
          className="flex items-center justify-between gap-4 pt-4"
          aria-label="Pagination du tableau"
        >
          <Button
            variant="outline"
            size="sm"
            disabled={pagination.page <= 1}
            onClick={() => pagination.onPageChange(pagination.page - 1)}
          >
            Précédent
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {pagination.page} sur {pagination.pageCount}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={pagination.page >= pagination.pageCount}
            onClick={() => pagination.onPageChange(pagination.page + 1)}
          >
            Suivant
          </Button>
        </nav>
      )}
    </div>
  );
}

function SortIcon({ active, direction }: { active: boolean; direction?: 'asc' | 'desc' }) {
  if (!active) return <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />;
  return direction === 'asc' ? (
    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
  ) : (
    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
  );
}
