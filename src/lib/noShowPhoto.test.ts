import { describe, it, expect } from 'vitest';
import { noShowPhotoProblem, NO_SHOW_PHOTO_MAX_BYTES } from './noShowPhoto';

describe('noShowPhotoProblem', () => {
  it('accepte un JPEG ou un PNG de 5 Mo au plus', () => {
    expect(noShowPhotoProblem({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(noShowPhotoProblem({ type: 'image/png', size: NO_SHOW_PHOTO_MAX_BYTES })).toBeNull();
  });
  it('refuse un autre format ou une photo trop lourde', () => {
    expect(noShowPhotoProblem({ type: 'image/gif', size: 10 })).toMatch(/JPEG ou PNG/);
    expect(noShowPhotoProblem({ type: 'image/webp', size: 10 })).toMatch(/JPEG ou PNG/);
    expect(noShowPhotoProblem({ type: 'image/jpeg', size: NO_SHOW_PHOTO_MAX_BYTES + 1 })).toMatch(/5 Mo/);
  });
});
