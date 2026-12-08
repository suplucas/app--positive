import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, create } from 'react-test-renderer';
import { createElement, useState } from 'react';
import { usePlaceSearch } from './usePlaceSearch';
import { searchPlaces } from '../api/place';
import type { PlaceHit } from '../api/types';

vi.mock('../api/place', () => ({ searchPlaces: vi.fn() }));

const searchMock = vi.mocked(searchPlaces);
const hit: PlaceHit = {
  id: '1',
  source: 'local',
  nome: 'Pizza X',
  endereco: null,
  categoria: null,
  lat: null,
  lng: null,
};

function renderHook(initialQuery: string, near?: { lat: number; lng: number }) {
  let api: ReturnType<typeof usePlaceSearch>;
  let setQuery: (q: string) => void;
  function Probe() {
    const [query, set] = useState(initialQuery);
    setQuery = set;
    api = usePlaceSearch(query, near);
    return null;
  }
  act(() => {
    create(createElement(Probe));
  });
  return { get: () => api, setQuery: (q: string) => setQuery(q) };
}

beforeEach(() => {
  searchMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('usePlaceSearch', () => {
  it('texto curto não consulta a API', async () => {
    const h = renderHook('p');
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(searchMock).not.toHaveBeenCalled();
    expect(h.get().status).toBe('idle');
  });

  it('consulta depois do debounce e devolve os resultados', async () => {
    searchMock.mockResolvedValue([hit]);
    const h = renderHook('pizza');
    expect(h.get().status).toBe('loading');

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    await act(async () => {});

    expect(searchMock).toHaveBeenCalledWith('pizza', undefined);
    expect(h.get()).toMatchObject({ results: [hit], status: 'idle' });
  });

  it('mudar o texto antes do debounce só busca o último valor', async () => {
    searchMock.mockResolvedValue([hit]);
    const h = renderHook('pizza');

    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    act(() => h.setQuery('pizzaria'));
    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    await act(async () => {});

    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(searchMock).toHaveBeenCalledWith('pizzaria', undefined);
  });

  it('repassa a posição atual como viés da busca', async () => {
    searchMock.mockResolvedValue([hit]);
    renderHook('pizza', { lat: -23.56, lng: -46.65 });

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    await act(async () => {});

    expect(searchMock).toHaveBeenCalledWith('pizza', {
      lat: -23.56,
      lng: -46.65,
    });
  });

  it('falha da API vira status de erro, não lista vazia silenciosa', async () => {
    searchMock.mockRejectedValue(new Error('offline'));
    const h = renderHook('pizza');

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    await act(async () => {});

    expect(h.get().status).toBe('error');
    expect(h.get().error).toContain('offline');
  });
});
