import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ListPagerProps {
  /** Page courante, à partir de 0. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
}

/** Précédent / « Page x sur y » / suivant. Rien n'est rendu s'il n'y a qu'une page. */
export default function ListPager({ page, pageSize, total, onPageChange, disabled }: ListPagerProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (pageCount <= 1) return null;
  return (
    <div className="flex items-center justify-between pt-2">
      <Button
        variant="outline"
        size="sm"
        aria-label="Page précédente"
        disabled={page === 0 || disabled}
        onClick={() => onPageChange(Math.max(0, page - 1))}
      >
        <ChevronLeft className="w-4 h-4" />
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page + 1} sur {pageCount}
      </span>
      <Button
        variant="outline"
        size="sm"
        aria-label="Page suivante"
        disabled={page + 1 >= pageCount || disabled}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRight className="w-4 h-4" />
      </Button>
    </div>
  );
}
