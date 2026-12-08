import { beforeEach, describe, expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaceHit } from '../api/types';
import {
  RECENT_LIMIT,
  RECENT_PLACES_KEY,
  getRecentPlace,
  loadRecentPlaces,
  saveRecentPlace,
} from './recentPlaces';

function hit(id: string, over: Partial<PlaceHit> = {}): PlaceHit {
  return {
    id,
    source: 'osm',
    nome: `Lugar ${id}`,
    endereco: null,
    categoria: 'restaurant',
    lat: -23.5,
    lng: -46.6,
    ...over,
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('recentPlaces', () => {
  it('salva e lê o hit, mantendo os campos de referência', async () => {
    const place = hit('osm:node/1', { bairro: 'Pinheiros', nota: 8.2 });
    await saveRecentPlace(place);
    expect(await loadRecentPlaces()).toEqual([place]);
    expect(await getRecentPlace('osm:node/1')).toEqual(place);
  });

  it('mais recente fica no topo e não duplica id', async () => {
    await saveRecentPlace(hit('osm:node/1'));
    await saveRecentPlace(hit('osm:node/2'));
    await saveRecentPlace(hit('osm:node/1', { nome: 'Atualizado' }));
    const list = await loadRecentPlaces();
    expect(list.map((p) => p.id)).toEqual(['osm:node/1', 'osm:node/2']);
    expect(list[0]!.nome).toBe('Atualizado');
  });

  it(`limita a ${RECENT_LIMIT} itens`, async () => {
    for (let i = 0; i < RECENT_LIMIT + 5; i++) {
      await saveRecentPlace(hit(`osm:node/${i}`));
    }
    expect(await loadRecentPlaces()).toHaveLength(RECENT_LIMIT);
  });

  it('retorna null quando o id não está no cache', async () => {
    expect(await getRecentPlace('osm:node/404')).toBeNull();
  });

  it('JSON corrompido vira lista vazia (não quebra a tela)', async () => {
    await AsyncStorage.setItem(RECENT_PLACES_KEY, '{not json');
    expect(await loadRecentPlaces()).toEqual([]);
  });
});
