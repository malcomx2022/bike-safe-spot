import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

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
