import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaceHit } from '../api/types';

// Cache local dos lugares abertos recentemente. É interno: serve para
// reabrir um restaurante OSM com os dados já vistos quando a API não
// responde. Não é fonte de verdade — a API continua mandando.
export const RECENT_PLACES_KEY = 'tim.recent-places.v1';
export const RECENT_LIMIT = 20;

function isPlaceHit(value: unknown): value is PlaceHit {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return typeof p.id === 'string' && typeof p.nome === 'string';
}

// Leitura tolerante: storage indisponível ou JSON corrompido vira lista
// vazia, nunca quebra a abertura da tela.
export async function loadRecentPlaces(): Promise<PlaceHit[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_PLACES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPlaceHit).slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

export async function getRecentPlace(id: string): Promise<PlaceHit | null> {
  const list = await loadRecentPlaces();
  return list.find((p) => p.id === id) ?? null;
}

// Coloca no topo, remove duplicado por id e mantém no máximo
// RECENT_LIMIT itens. Best-effort: falha de storage é ignorada.
export async function saveRecentPlace(place: PlaceHit): Promise<void> {
  try {
    const list = await loadRecentPlaces();
    const next = [place, ...list.filter((p) => p.id !== place.id)].slice(
      0,
      RECENT_LIMIT,
    );
    await AsyncStorage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
  } catch {
    // best-effort
  }
}
