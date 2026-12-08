import '@/lib/zodLocale';
import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { vi } from 'vitest';

// `findBy*` et `waitFor` abandonnent au bout d'une seconde par défaut. C'est
// tenable en local (suite complète en ~30 s) mais pas sur un runner GitHub
// chargé, où le même job met ~50 s dont ~16 s rien qu'à monter l'environnement
// jsdom : le rendu attendu arrive après le délai et le test échoue alors que le
// code est bon (cf. PR #95, `OwnerValidation.test.tsx` « reports a load failure »).
// Le délai ne joue que lorsque l'élément n'est pas encore là — `waitFor` sonde et
// résout dès son apparition —, donc l'élargir ne ralentit aucun test qui passe ;
// seuls les échecs réels mettent plus longtemps à se déclarer.
configure({ asyncUtilTimeout: 5000 });

// jsdom doesn't implement matchMedia; provide a minimal stub for hooks that read it.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

// Radix (Select, Dropdown…) drives its triggers with Pointer Events and scrolls the
// highlighted item into view. jsdom implements neither, so opening a `<Select>` in a
// test throws `target.hasPointerCapture is not a function` before any option renders.
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Radix mesure certains éléments (Checkbox, Switch…) via `ResizeObserver`, que
// jsdom n'implémente pas : sans ce stub, rendre une case à cocher lève avant
// même que le test n'assure quoi que ce soit.
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
