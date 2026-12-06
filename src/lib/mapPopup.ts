import { formatMoney } from '@/lib/money';
/** Données d'une conciergerie affichées dans la bulle d'un marqueur de la carte. */
export interface MapPopupData {
  name: string;
  address: string;
  price: number;
  capacity: number;
  /** Places libres sur le créneau choisi ; `null`/absent : aucun créneau, ou décompte inconnu. */
  available?: number | null;
}

/**
 * Contenu de la bulle d'un marqueur, construit en nœuds DOM. Le nom et l'adresse viennent
 * de l'hôte : ils passent par `textContent`, jamais par du HTML (l'ancienne bulle les
 * interpolait dans `setHTML`). Sans créneau choisi, la bulle annonce la capacité, pas des
 * « places disponibles » qu'elle ne connaît pas.
 */
export function buildMapPopup(c: MapPopupData): HTMLElement {
  const root = document.createElement('div');
  root.style.padding = '8px';
  const line = (tag: string, text: string, style: Partial<CSSStyleDeclaration>) => {
    const el = document.createElement(tag);
    el.textContent = text;
    Object.assign(el.style, style);
    root.appendChild(el);
  };
  line('h3', c.name, { fontWeight: 'bold', marginBottom: '4px' });
  line('p', c.address, { fontSize: '14px', color: '#666', marginBottom: '4px' });
  line('p', `${formatMoney(c.price)}/h`, { fontWeight: 'bold', color: 'hsl(142, 71%, 45%)' });
  line(
    'p',
    c.available == null
      ? `Capacité : ${c.capacity} vélo${c.capacity > 1 ? 's' : ''}`
      : c.available > 0
        ? `${c.available} place${c.available > 1 ? 's' : ''} disponible${c.available > 1 ? 's' : ''} sur ce créneau`
        : 'Complet sur ce créneau',
    { fontSize: '12px' },
  );
  return root;
}
