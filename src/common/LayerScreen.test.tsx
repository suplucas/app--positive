import { describe, it, expect } from 'vitest';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { createElement } from 'react';
import { Text, SafeAreaView } from 'react-native';
import { LayerScreen } from './LayerScreen';

function render(onClose?: () => void): ReactTestRenderer {
  return create(
    createElement(LayerScreen, {
      onClose,
      children: createElement(Text, null, 'camada'),
    }),
  ) as ReactTestRenderer;
}

describe('LayerScreen (camada de sub-tela)', () => {
  it('renderiza o conteúdo sobre a tela', () => {
    const r = render();
    expect(r.root.findAllByType(Text).map((n) => n.props.children)).toContain(
      'camada',
    );
  });

  it('com onClose, expõe o swipe de voltar pela borda', () => {
    const r = render(() => {});
    const layer = r.root.findByProps({ testID: 'layer-screen' });
    expect(typeof layer.props.onMoveShouldSetResponder).toBe('function');
    expect(typeof layer.props.onResponderRelease).toBe('function');
  });

  it('reaplica a safe area dentro da camada (notch)', () => {
    const r = render();
    expect(r.root.findAllByType(SafeAreaView).length).toBeGreaterThan(0);
  });
});
