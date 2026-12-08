import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createElement } from 'react';
import { MapScreen } from './MapScreen';
import { getPlaces, searchPlaces } from '../api/place';

vi.mock('../api/place', () => ({ getPlaces: vi.fn(), searchPlaces: vi.fn() }));

// WebView é nativo: stub com ref para capturar os `injectJavaScript`
// (setPins/fitToBounds) e conferir o comportamento sem reload.
const injected = vi.hoisted(() => [] as string[]);

vi.mock('react-native-webview', async () => {
  const React = await import('react');
  const WebView = React.forwardRef(
    (props: Record<string, unknown>, ref: unknown) => {
      React.useImperativeHandle(ref as never, () => ({
        injectJavaScript: (js: string) => injected.push(js),
      }));
      return React.createElement('WebView', props);
    },
  );
  return { WebView };
});

const pins = [
  {
    id: '1',
    nome: 'Pizza X',
    lat: -23.55,
    lng: -46.63,
    nota: 9,
    bairro: 'Pinheiros',
    source: 'local',
  },
  {
    id: '2',
    nome: 'Bar Y',
    lat: -23.56,
    lng: -46.64,
    nota: 7.5,
    bairro: 'Moema',
    source: 'local',
  },
];

async function render(props: Partial<Parameters<typeof MapScreen>[0]> = {}) {
  const onOpenRestaurant = props.onOpenRestaurant ?? vi.fn();
  const r = create(
    createElement(MapScreen, { onOpenRestaurant, ...props }),
  ) as ReactTestRenderer;
  await act(async () => {});
  return { r, onOpenRestaurant };
}

function flat(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flat));
  return (style ?? {}) as Record<string, unknown>;
}

function webview(r: ReactTestRenderer) {
  return r.root.findByProps({ testID: 'mapa-webview' });
}

function html(r: ReactTestRenderer): string {
  return String(webview(r).props.source.html ?? '');
}

function receive(r: ReactTestRenderer, data: string) {
  act(() => {
    webview(r).props.onMessage({ nativeEvent: { data } });
  });
}

// Simula o fim do carregamento do documento (Leaflet disponível no CDN).
function loadEnd(r: ReactTestRenderer) {
  act(() => {
    webview(r).props.onLoadEnd();
  });
}

const setPinsCalls = () =>
  injected.filter((js) => js.includes('window.setPins'));
const fitCalls = () =>
  injected.filter((js) => js.includes('window.fitToBounds'));
const flyCalls = () => injected.filter((js) => js.includes('window.flyTo'));
const selectedCalls = () =>
  injected.filter((js) => js.includes('window.setSelected'));
const lastSetPins = () => setPinsCalls().at(-1) ?? '';

function allText(r: ReactTestRenderer): string {
  return r.root
    .findAll((n) => String(n.type) === 'Text')
    .map((n) =>
      Array.isArray(n.props.children)
        ? n.props.children.join('')
        : String(n.props.children ?? ''),
    )
    .join(' ');
}

function byID(r: ReactTestRenderer, id: string) {
  return r.root.findByProps({ testID: id });
}

beforeEach(() => {
  injected.length = 0;
  vi.mocked(getPlaces).mockReset();
  vi.mocked(getPlaces).mockResolvedValue(pins);
  vi.mocked(searchPlaces).mockResolvedValue([]);
});

describe('MapScreen (mapa OSM/Leaflet)', () => {
  it('mapa ocupa a tela toda, sem margem', async () => {
    const { r } = await render();
    expect(
      flat(r.root.findByProps({ testID: 'mapa-tela' }).props.style),
    ).toMatchObject({ flex: 1 });
    expect(flat(webview(r).props.style)).toMatchObject({
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
    });
  });

  it('reserva a área da navbar flutuante no rodapé do sheet', async () => {
    const { r } = await render();
    const sheet = flat(byID(r, 'mapa-sheet').props.style);
    // 64 de altura + 16 de respiro do pill + folga.
    expect(Number(sheet.paddingBottom)).toBeGreaterThanOrEqual(80);

    receive(r, JSON.stringify({ type: 'select-place', cnpj: '1' }));
    const styleProp = byID(r, 'mapa-preview-abrir').props.style;
    const open = flat(
      typeof styleProp === 'function'
        ? styleProp({ pressed: false })
        : styleProp,
    );
    expect(Number(open.minHeight)).toBeGreaterThanOrEqual(44);
  });

  it('injeta os pins da API no mapa, sem embutir no HTML', async () => {
    const { r } = await render();
    for (const pin of pins) expect(lastSetPins()).toContain(pin.id);
    for (const pin of pins) expect(html(r)).not.toContain(pin.nome);
  });

  it('source estável: nova resposta de /places não recarrega o WebView', async () => {
    vi.useFakeTimers();
    try {
      const { r } = await render();
      const before = html(r);
      vi.mocked(getPlaces).mockResolvedValue([
        {
          id: 'novo',
          nome: 'Novo',
          lat: -23.55,
          lng: -46.63,
          nota: 8,
          bairro: 'Centro',
          source: 'local',
        },
      ]);
      const bbox = {
        minLng: -46.7,
        minLat: -23.6,
        maxLng: -46.6,
        maxLat: -23.5,
      };
      receive(r, JSON.stringify({ type: 'bounds', bbox }));
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      await act(async () => {});
      expect(html(r)).toBe(before);
      expect(lastSetPins()).toContain('novo');
    } finally {
      vi.useRealTimers();
    }
  });

  it('não faz fitBounds antes do documento carregar', async () => {
    const { r } = await render();
    // Pins já chegaram, mas o Leaflet do CDN ainda não: não injeta fit.
    expect(setPinsCalls().length).toBeGreaterThan(0);
    expect(fitCalls()).toHaveLength(0);
    loadEnd(r);
    // onLoadEnd: primeiro enquadramento, uma única vez.
    expect(fitCalls()).toHaveLength(1);
  });

  it('faz fitBounds só uma vez, mesmo com nova lista de pins', async () => {
    vi.useFakeTimers();
    try {
      const { r } = await render();
      loadEnd(r);
      expect(fitCalls()).toHaveLength(1);
      vi.mocked(getPlaces).mockResolvedValue([
        {
          id: 'outro',
          nome: 'Outro',
          lat: -23.55,
          lng: -46.63,
          nota: 8,
          bairro: 'Centro',
          source: 'local',
        },
      ]);
      // bbox válida (span < 0.25°) para forçar um novo GET e novos pins.
      const bbox = {
        minLng: -46.7,
        minLat: -23.6,
        maxLng: -46.6,
        maxLat: -23.5,
      };
      receive(r, JSON.stringify({ type: 'bounds', bbox }));
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      await act(async () => {});
      expect(lastSetPins()).toContain('outro');
      // A segunda lista re-injeta os pins, mas nunca reenquadra.
      expect(fitCalls()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ponte: pin tocado mostra preview e só abre pelo botão', async () => {
    const { r, onOpenRestaurant } = await render();
    loadEnd(r);
    receive(r, JSON.stringify({ type: 'select-place', cnpj: '1' }));

    expect(onOpenRestaurant).not.toHaveBeenCalled();
    expect(byID(r, 'mapa-preview')).toBeTruthy();
    expect(allText(r)).toContain('Pizza X');
    expect(selectedCalls().some((js) => js.includes('"1"'))).toBe(true);

    act(() => byID(r, 'mapa-preview-abrir').props.onPress());
    expect(onOpenRestaurant).toHaveBeenCalledWith('1');
  });

  it('tocar de novo no pin selecionado abre a página do restaurante', async () => {
    const { r, onOpenRestaurant } = await render();

    receive(r, JSON.stringify({ type: 'select-place', cnpj: '1' }));
    expect(onOpenRestaurant).not.toHaveBeenCalled();

    receive(r, JSON.stringify({ type: 'select-place', cnpj: '1' }));
    expect(onOpenRestaurant).toHaveBeenCalledWith('1');
  });

  it('fechar o preview volta para o carrossel "nessa área"', async () => {
    const { r } = await render();
    receive(r, JSON.stringify({ type: 'select-place', cnpj: '1' }));
    act(() => byID(r, 'mapa-preview-fechar').props.onPress());

    expect(r.root.findAllByProps({ testID: 'mapa-preview' })).toHaveLength(0);
    expect(byID(r, 'mapa-card-1')).toBeTruthy();
    expect(selectedCalls().some((js) => js.includes('null'))).toBe(true);
  });

  it('busca centraliza o mapa no resultado e mostra preview', async () => {
    const hit = {
      id: 'osm:1',
      source: 'osm' as const,
      nome: 'Bar do Zé',
      endereco: 'Rua A',
      categoria: 'bar',
      bairro: 'Centro',
      lat: -23.5,
      lng: -46.6,
    };
    vi.mocked(searchPlaces).mockResolvedValue([hit]);
    const { r, onOpenRestaurant } = await render();
    loadEnd(r);

    act(() => {
      byID(r, 'mapa-busca-input').props.onChangeText('bar');
      byID(r, 'mapa-busca-input').props.onSubmitEditing({
        nativeEvent: { text: 'bar' },
      });
    });
    await act(async () => {});
    act(() => byID(r, 'mapa-busca-osm:1').props.onPress());

    expect(
      flyCalls().some((js) => js.includes('-23.5') && js.includes('-46.6')),
    ).toBe(true);
    expect(byID(r, 'mapa-preview')).toBeTruthy();
    expect(allText(r)).toContain('Bar do Zé');
    expect(onOpenRestaurant).not.toHaveBeenCalled();

    act(() => byID(r, 'mapa-preview-abrir').props.onPress());
    expect(onOpenRestaurant).toHaveBeenCalledWith('osm:1', hit);
  });

  it('busca envia o centro do mapa como viés (near)', async () => {
    vi.mocked(searchPlaces).mockResolvedValue([]);
    const { r } = await render();

    act(() => {
      byID(r, 'mapa-busca-input').props.onChangeText('pizza');
      byID(r, 'mapa-busca-input').props.onSubmitEditing({
        nativeEvent: { text: 'pizza' },
      });
    });
    await act(async () => {});

    expect(searchPlaces).toHaveBeenCalledWith('pizza', {
      lat: -23.560000000000002,
      lng: -46.655,
    });
  });

  it('resultado local sem coordenadas abre direto, sem preview', async () => {
    const hit = {
      id: '10',
      source: 'local' as const,
      nome: 'Cantina Sem Coordenada',
      endereco: null,
      categoria: 'Restaurante',
      bairro: null,
      lat: null,
      lng: null,
    };
    vi.mocked(searchPlaces).mockResolvedValue([hit]);
    const { r, onOpenRestaurant } = await render();

    act(() => {
      byID(r, 'mapa-busca-input').props.onChangeText('cantina');
      byID(r, 'mapa-busca-input').props.onSubmitEditing({
        nativeEvent: { text: 'cantina' },
      });
    });
    await act(async () => {});
    act(() => byID(r, 'mapa-busca-10').props.onPress());

    expect(flyCalls()).toHaveLength(0);
    expect(r.root.findAllByProps({ testID: 'mapa-preview' })).toHaveLength(0);
    expect(onOpenRestaurant).toHaveBeenCalledWith('10');
  });

  it('ignora mensagem inválida ou de outro tipo', async () => {
    const { r, onOpenRestaurant } = await render();
    receive(r, 'não é json');
    receive(r, JSON.stringify({ type: 'outra-coisa' }));
    receive(r, JSON.stringify({ type: 'select-place' }));
    expect(onOpenRestaurant).not.toHaveBeenCalled();
  });

  it('mostra os rótulos "perto de você" e "nessa área"', async () => {
    const { r } = await render();
    expect(allText(r)).toContain('perto de você');
    expect(allText(r)).toContain('nessa área');
  });

  it('bottom sheet: um card por pin e card abre o restaurante', async () => {
    const { r, onOpenRestaurant } = await render();
    for (const pin of pins) {
      expect(
        r.root.findByProps({ testID: `mapa-card-${pin.id}` }),
      ).toBeTruthy();
    }
    act(() => {
      r.root.findByProps({ testID: 'mapa-card-1' }).props.onPress();
    });
    expect(onOpenRestaurant).toHaveBeenCalledWith('1');
  });

  it('não permite que links de atribuição substituam o mapa', async () => {
    const { r } = await render();
    const shouldLoad = webview(r).props.onShouldStartLoadWithRequest;
    expect(shouldLoad({ url: 'about:blank' })).toBe(true);
    expect(shouldLoad({ url: 'https://www.openstreetmap.org/copyright' })).toBe(
      false,
    );
  });

  it('bounds do mapa refazem o GET com a bbox, após o debounce', async () => {
    vi.useFakeTimers();
    try {
      const { r } = await render();
      vi.mocked(getPlaces).mockClear();
      const bbox = {
        minLng: -46.7,
        minLat: -23.6,
        maxLng: -46.6,
        maxLat: -23.5,
      };
      receive(r, JSON.stringify({ type: 'bounds', bbox }));
      expect(getPlaces).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(699);
      });
      expect(getPlaces).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(getPlaces).toHaveBeenCalledWith(bbox);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignora bounds largos demais (span > 0.25°) sem 400', async () => {
    vi.useFakeTimers();
    try {
      const { r } = await render();
      vi.mocked(getPlaces).mockClear();
      // ~0.3° em ambos os eixos: acima do default da API.
      const bbox = {
        minLng: -46.8,
        minLat: -23.7,
        maxLng: -46.5,
        maxLat: -23.4,
      };
      receive(r, JSON.stringify({ type: 'bounds', bbox }));
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(getPlaces).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignora bounds com bbox inválida', async () => {
    vi.useFakeTimers();
    try {
      const { r } = await render();
      vi.mocked(getPlaces).mockClear();
      receive(
        r,
        JSON.stringify({ type: 'bounds', bbox: { minLng: 1, minLat: 2 } }),
      );
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(getPlaces).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rail social-first: nota != null antes da descoberta', async () => {
    vi.mocked(getPlaces).mockResolvedValue([
      {
        id: 'desc',
        nome: 'Descoberta',
        lat: -23.55,
        lng: -46.63,
        nota: null,
        bairro: null,
        source: 'overpass',
      },
      {
        id: 'social',
        nome: 'Social',
        lat: -23.56,
        lng: -46.64,
        nota: 8,
        bairro: 'Moema',
        source: 'local',
      },
    ]);
    const { r } = await render();
    const ids = r.root
      .findAll(
        (n) =>
          typeof n.props.testID === 'string' &&
          n.props.testID.startsWith('mapa-card-'),
      )
      .map((n) => n.props.testID);
    expect(ids).toEqual(['mapa-card-social', 'mapa-card-desc']);
  });

  it('erro do mapa com onBack: mostra botão voltar', async () => {
    vi.mocked(getPlaces).mockRejectedValue(new Error('offline'));
    const onBack = vi.fn();
    const { r } = await render({ onBack });
    expect(byID(r, 'mapa-voltar-erro')).toBeTruthy();
    act(() => byID(r, 'mapa-voltar-erro').props.onPress());
    expect(onBack).toHaveBeenCalled();
  });

  it('resultado OSM não mostra código na tela', async () => {
    vi.mocked(searchPlaces).mockResolvedValue([
      {
        id: 'osm:1',
        source: 'osm',
        nome: 'Bar do Zé',
        endereco: 'Rua A',
        categoria: 'bar',
        bairro: 'Centro',
        lat: -23.5,
        lng: -46.6,
      },
    ]);
    const { r } = await render();
    act(() => {
      byID(r, 'mapa-busca-input').props.onChangeText('bar');
    });
    act(() => {
      byID(r, 'mapa-busca-input').props.onSubmitEditing({
        nativeEvent: { text: 'bar' },
      });
    });
    await act(async () => {});
    expect(allText(r)).toContain('bar · Centro · osm');
    expect(allText(r)).not.toContain('hit.source');
  });

  it('sem onBack não renderiza seta de voltar', async () => {
    const { r } = await render();
    expect(r.root.findAllByProps({ testID: 'mapa-busca-voltar' })).toHaveLength(
      0,
    );
  });
});
