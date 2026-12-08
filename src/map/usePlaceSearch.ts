import { useEffect, useRef, useState } from 'react';
import { searchPlaces } from '../api/place';
import type { PlaceHit } from '../api/types';

export const SEARCH_DEBOUNCE_MS = 250;
export const SEARCH_MIN_LENGTH = 2;

export type PlaceSearchStatus = 'idle' | 'loading' | 'error';

export type PlaceSearchOptions = {
  debounceMs?: number;
  minLength?: number;
};

// Busca de lugares única do app: espera o usuário parar de digitar,
// ignora texto curto e descarta respostas fora de ordem. As telas só
// renderizam `results`/`status`; nenhuma reimplementa o debounce.
export function usePlaceSearch(
  query: string,
  near?: { lat: number; lng: number },
  options: PlaceSearchOptions = {},
) {
  const { debounceMs = SEARCH_DEBOUNCE_MS, minLength = SEARCH_MIN_LENGTH } =
    options;
  const [results, setResults] = useState<PlaceHit[]>([]);
  const [status, setStatus] = useState<PlaceSearchStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const lat = near?.lat;
  const lng = near?.lng;

  useEffect(() => {
    const q = query.trim();
    if (q.length < minLength) {
      // Invalida qualquer request em voo da consulta anterior.
      requestId.current += 1;
      setResults([]);
      setStatus('idle');
      setError(null);
      return;
    }

    setStatus('loading');
    setError(null);
    const id = ++requestId.current;
    const timer = setTimeout(() => {
      void searchPlaces(
        q,
        lat != null && lng != null ? { lat, lng } : undefined,
      )
        .then((hits) => {
          if (id !== requestId.current) return;
          setResults(hits);
          setStatus('idle');
        })
        .catch((e: unknown) => {
          if (id !== requestId.current) return;
          setResults([]);
          setError(e instanceof Error ? e.message : String(e));
          setStatus('error');
        });
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [query, lat, lng, debounceMs, minLength]);

  return { results, status, error };
}
