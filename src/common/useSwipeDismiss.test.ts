import { describe, it, expect } from 'vitest';
import { shouldDismissSwipe, shouldStartSwipe } from './useSwipeDismiss';

describe('shouldStartSwipe (início do gesto)', () => {
  it('aceita arrasto horizontal acima do ruído de toque', () => {
    expect(shouldStartSwipe(10, 2, 200, false)).toBe(true);
  });

  it('ignora rolagem vertical', () => {
    expect(shouldStartSwipe(10, 20, 200, false)).toBe(false);
  });

  it('ignora tremores abaixo do limiar', () => {
    expect(shouldStartSwipe(4, 1, 200, false)).toBe(false);
  });

  it('edgeOnly só começa na borda esquerda', () => {
    expect(shouldStartSwipe(10, 1, 12, true)).toBe(true);
    expect(shouldStartSwipe(10, 1, 60, true)).toBe(false);
  });
});

describe('shouldDismissSwipe (soltar o dedo)', () => {
  const width = 400;

  it('fecha depois de 28% da largura', () => {
    expect(shouldDismissSwipe(100, 0, width)).toBe(false);
    expect(shouldDismissSwipe(120, 0, width)).toBe(true);
  });

  it('fecha com velocidade mesmo em arrasto curto', () => {
    expect(shouldDismissSwipe(40, 0.6, width)).toBe(true);
    expect(shouldDismissSwipe(40, 0.2, width)).toBe(false);
  });
});
