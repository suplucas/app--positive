import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { buildMapHtml, buildPinData, jsonForScript } from './mapHtml';
import { pinColor, type MapPlace } from './mapMock';
import {
  fonts,
  palette,
  radius,
  spacing,
  type,
  useTheme,
} from '../common/theme';
import { layout } from '../common/layout';
import { PageTitle } from '../common/PageTitle';
import { usePlaces, DEFAULT_BBOX, type Bbox } from './usePlaces';
import { searchPlaces } from '../api/place';
import type { PlaceHit } from '../api/types';

// Aba Mapa (docs/16): mapa real OSM/CARTO via WebView + Leaflet,
// full-bleed (sem margem) entre o header e a navbar. O HTML e os pins
// vivem em `mapHtml.ts` (função pura); toque em pin vira postMessage e
// chega aqui em `onMessage`. O bottom sheet "nessa área" flutua sobre o
// mapa e é o caminho acessível (os pins do WebView não são lidos por
// leitores de tela).
type MapMessage = { type?: unknown; cnpj?: unknown; bbox?: unknown };

// O preview unifica pin (dados do /places) e resultado da busca (hit).
// `hit` só existe na busca e vira fallback do RestaurantScreen para POIs
// OSM que ainda não foram persistidos no catálogo.
type SelectedPlace = {
  id: string;
  nome: string;
  nota: number | null;
  bairro: string | null;
  categoria: string | null;
  endereco: string | null;
  lat: number | null;
  lng: number | null;
  hit?: PlaceHit;
};

// Acompanha o mapa: o WebView emite `bounds` a cada `moveend`; a bbox
// só vira requisição depois do usuário parar de arrastar (debounce).
const BBOX_DEBOUNCE_MS = 700;

// O GET /places rejeita bbox com span acima do default da API (0.25°).
// Acima disso, ignoramos o novo enquadramento e mantemos os pins atuais
// (degradação suave em vez de um 400 silencioso). Zooms menores que o
// limite ainda se comportam normalmente.
const MAX_BBOX_SPAN_DEG = 0.25;

// A navbar é um pill absoluto (64 de altura + 16 de respiro). O sheet
// precisa reservar esse espaço para o botão principal não ficar atrás
// dela — o mapa continua visível atrás do pill.
const NAVBAR_CLEARANCE = 88;

function isBbox(value: unknown): value is Bbox {
  if (typeof value !== 'object' || value === null) return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.minLng === 'number' &&
    Number.isFinite(b.minLng) &&
    typeof b.minLat === 'number' &&
    Number.isFinite(b.minLat) &&
    typeof b.maxLng === 'number' &&
    Number.isFinite(b.maxLng) &&
    typeof b.maxLat === 'number' &&
    Number.isFinite(b.maxLat)
  );
}

function isExternal(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

// Guarda contra bbox larga demais: a API responde 400 para span > limite.
function isTooLarge(b: Bbox): boolean {
  return (
    b.maxLng - b.minLng > MAX_BBOX_SPAN_DEG ||
    b.maxLat - b.minLat > MAX_BBOX_SPAN_DEG
  );
}

export function MapScreen({
  onOpenRestaurant,
  onBack,
}: {
  onOpenRestaurant: (cnpj: string, place?: PlaceHit) => void;
  onBack?: () => void;
}) {
  const t = useTheme();
  const [bbox, setBbox] = useState<Bbox>(DEFAULT_BBOX);
  const [pendingBbox, setPendingBbox] = useState<Bbox | null>(null);
  const { pins, status, refresh } = usePlaces(bbox);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceHit[]>([]);
  const [searchStatus, setSearchStatus] = useState<
    'idle' | 'loading' | 'error'
  >('idle');
  const [selected, setSelected] = useState<SelectedPlace | null>(null);

  // A fonte do WebView é estável (não embute os lugares): os pins são
  // injetados via `window.setPins`, então uma nova resposta de /places
  // não recarrega o documento nem reseta o viewport do usuário.
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  // Fit só na carga: o primeiro resultado não-vazio enquadra o mapa;
  // depois disso o enquadramento é do usuário.
  const hasFitRef = useRef(false);
  // O documento do WebView carrega o Leaflet de um CDN; `injectJavaScript`
  // não enfileira, então um fit injetado antes de `window.fitToBounds`
  // existir vira no-op. Só enquadramos depois do `onLoadEnd`.
  const loadedRef = useRef(false);

  // Um drag dispara muitos `bounds`; só o último (após a pausa) vale.
  useEffect(() => {
    if (pendingBbox === null) return;
    const id = setTimeout(() => setBbox(pendingBbox), BBOX_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [pendingBbox]);

  // Se a busca for escolhida antes do Leaflet carregar, guarda o foco
  // para injetar no onLoadEnd.
  const pendingFocusRef = useRef<{
    lat: number;
    lng: number;
    id: string;
  } | null>(null);

  const sendFocus = useCallback(
    (focus: { lat: number; lng: number; id: string }) => {
      webRef.current?.injectJavaScript(
        `window.flyTo && window.flyTo(${focus.lat}, ${focus.lng}, 16); window.setSelected && window.setSelected(${jsonForScript(focus.id)}); true;`,
      );
    },
    [],
  );

  const highlight = useCallback((id: string | null) => {
    webRef.current?.injectJavaScript(
      `window.setSelected && window.setSelected(${jsonForScript(id)}); true;`,
    );
  }, []);

  const focusOnMap = useCallback(
    (place: SelectedPlace) => {
      if (place.lat == null || place.lng == null) return;
      const focus = { lat: place.lat, lng: place.lng, id: place.id };
      if (!loadedRef.current) {
        pendingFocusRef.current = focus;
        return;
      }
      sendFocus(focus);
    },
    [sendFocus],
  );

  const handleSearch = async (q: string) => {
    if (!q.trim()) {
      setSearchResults([]);
      setSearchStatus('idle');
      return;
    }
    setSearchStatus('loading');
    try {
      // Enviesa a busca para o centro do que está visível: sem isso o
      // Nominatim pode devolver uma pizzaria de outro estado e o mapa
      // "teleporta".
      const near = {
        lat: (bbox.minLat + bbox.maxLat) / 2,
        lng: (bbox.minLng + bbox.maxLng) / 2,
      };
      const results = await searchPlaces(q, near);
      setSearchResults(results);
      setSearchStatus('idle');
    } catch {
      setSearchResults([]);
      setSearchStatus('error');
    }
  };

  const selectResult = (hit: PlaceHit) => {
    setSearchQuery('');
    setSearchResults([]);
    setSearchStatus('idle');
    const place: SelectedPlace = {
      id: hit.id,
      nome: hit.nome,
      nota: hit.nota ?? null,
      bairro: hit.bairro ?? null,
      categoria: hit.categoria,
      endereco: hit.endereco,
      lat: hit.lat,
      lng: hit.lng,
      hit,
    };

    // Sem coordenada não há como voar nem mostrar o pin. Restaurante
    // local abre direto (comportamento antigo); OSM fica no preview,
    // que usa o próprio hit como fallback.
    if (hit.lat == null || hit.lng == null) {
      if (hit.source === 'local') onOpenRestaurant(hit.id);
      else setSelected(place);
      return;
    }

    setSelected(place);
    setBbox({
      minLng: hit.lng - 0.01,
      minLat: hit.lat - 0.01,
      maxLng: hit.lng + 0.01,
      maxLat: hit.lat + 0.01,
    });
    focusOnMap(place);
  };

  const openSelected = () => {
    if (!selected) return;
    if (selected.hit) onOpenRestaurant(selected.id, selected.hit);
    else onOpenRestaurant(selected.id);
  };

  const closeSelected = () => {
    setSelected(null);
    highlight(null);
  };

  const places = useMemo<MapPlace[]>(() => {
    const toPlace = (pin: (typeof pins)[number]): MapPlace => ({
      cnpj: pin.id,
      nome: pin.nome,
      nota: pin.nota,
      bairro: pin.bairro ?? '',
      distanciaKm: 0,
      x: 0,
      y: 0,
      lat: pin.lat,
      lng: pin.lng,
      cor: pin.nota == null ? palette.berinjela : pinColor(pin.nota),
    });
    // Rail social-first: quem tem nota (avaliação) vem antes da
    // descoberta (pins neutros sem número).
    return [
      ...pins.filter((p) => p.nota != null).map(toPlace),
      ...pins.filter((p) => p.nota == null).map(toPlace),
    ];
  }, [pins]);

  const tileKey = process.env.EXPO_PUBLIC_MAP_TILES_KEY;
  const html = useMemo(
    () => buildMapHtml({ mode: t.mode, tileKey }),
    [t.mode, tileKey],
  );

  const applyPins = useCallback(
    (fit: boolean) => {
      const list = buildPinData(places);
      const wv = webRef.current;
      if (!wv) return;
      wv.injectJavaScript(
        `window.setPins && window.setPins(${jsonForScript(list)}); window.setSelected && window.setSelected(${jsonForScript(selected?.id ?? null)}); true;`,
      );
      if (fit && loadedRef.current && !hasFitRef.current && list.length > 0) {
        hasFitRef.current = true;
        wv.injectJavaScript(
          `window.fitToBounds && window.fitToBounds(${jsonForScript(list)}); true;`,
        );
      }
    },
    [places, selected?.id],
  );

  // Novo documento (tema/tiles): o mapa recarrega, então o fit inicial
  // pode acontecer de novo — mas nunca a cada atualização de `places`.
  useEffect(() => {
    hasFitRef.current = false;
    loadedRef.current = false;
  }, [html]);

  useEffect(() => {
    applyPins(true);
  }, [applyPins, html]);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as MapMessage;
        if (data.type === 'select-place' && typeof data.cnpj === 'string') {
          // Segundo toque no pin já selecionado abre a página; o
          // primeiro só mostra o preview.
          if (selected?.id === data.cnpj) {
            if (selected.hit) onOpenRestaurant(selected.id, selected.hit);
            else onOpenRestaurant(selected.id);
            return;
          }
          const pin = pins.find((p) => p.id === data.cnpj);
          if (!pin) return;
          setSelected({
            id: pin.id,
            nome: pin.nome,
            nota: pin.nota,
            bairro: pin.bairro ?? null,
            categoria: null,
            endereco: null,
            lat: pin.lat,
            lng: pin.lng,
          });
          highlight(pin.id);
        } else if (data.type === 'bounds' && isBbox(data.bbox)) {
          // Zoom-out grande: mantém a bbox atual (e os pins) em vez de
          // disparar uma requisição que a API rejeitaria.
          if (isTooLarge(data.bbox)) return;
          setPendingBbox(data.bbox);
        }
      } catch {
        // Mensagem de terceiros/HTML inválido: não derruba o mapa.
      }
    },
    [pins, selected, highlight, onOpenRestaurant],
  );

  // Links de atribuição (OSM/CARTO) não devem substituir o mapa dentro
  // do WebView; o conteúdo inicial (about:blank/data:) é permitido.
  const shouldLoad = useCallback(
    (request: { url: string }) => !isExternal(request.url),
    [],
  );

  return (
    <View testID="mapa-tela" style={[s.root, { backgroundColor: t.bg }]}>
      {/* Header: título + busca na mesma linha */}
      <View style={[layout.topbar, { justifyContent: 'space-between' }]}>
        <PageTitle>explorar</PageTitle>
        <View style={s.searchWrap}>
          {onBack ? (
            <Pressable
              testID="mapa-busca-voltar"
              onPress={onBack}
              style={layout.backHit}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="voltar"
            >
              <Text style={[layout.backIcon, { color: t.sub }]}>‹</Text>
            </Pressable>
          ) : null}
          <TextInput
            testID="mapa-busca-input"
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={(e) => {
              const text = e.nativeEvent.text;
              setSearchQuery(text);
              handleSearch(text);
            }}
            placeholder="buscar restaurante, bairro…"
            placeholderTextColor={t.sub}
            underlineColorAndroid="transparent"
            style={[s.searchInput, { backgroundColor: t.bg, color: t.ink }]}
            accessibilityLabel="buscar restaurante no mapa"
          />
          {searchQuery.trim() !== '' && (
            <Pressable
              testID="mapa-busca-limpar"
              onPress={() => {
                setSearchQuery('');
                setSearchResults([]);
                setSearchStatus('idle');
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="limpar busca"
            >
              <Text style={[s.searchClear, { color: t.sub }]}>×</Text>
            </Pressable>
          )}
          {searchStatus === 'loading' ? (
            <Text style={[s.searchLoading, { color: t.sub }]}>buscando…</Text>
          ) : null}
        </View>
      </View>
      {searchStatus === 'error' ? (
        <View style={s.searchErrorWrap}>
          <Text style={[s.searchError, { color: t.sub }]}>
            Não consegui buscar agora. Tente de novo.
          </Text>
        </View>
      ) : null}
      {searchResults.length > 0 && searchQuery.trim() !== '' ? (
        <View style={s.resultsWrap}>
          {searchResults.map((hit) => (
            <Pressable
              key={hit.id}
              testID={`mapa-busca-${hit.id}`}
              onPress={() => selectResult(hit)}
              style={s.resultRow}
              accessibilityRole="button"
              accessibilityLabel={`abrir ${hit.nome}`}
            >
              <Text style={[s.resultName, { color: t.ink }]}>{hit.nome}</Text>
              <Text style={[s.resultMeta, { color: t.sub }]}>
                {[hit.categoria, hit.bairro ?? hit.endereco]
                  .filter(Boolean)
                  .join(' · ') +
                  (hit.source === 'local' ? '' : ` · ${hit.source}`)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <WebView
        ref={webRef}
        testID="mapa-webview"
        style={s.map}
        source={{ html }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        onMessage={onMessage}
        onLoadEnd={() => {
          loadedRef.current = true;
          applyPins(true);
          const focus = pendingFocusRef.current;
          if (focus) {
            pendingFocusRef.current = null;
            sendFocus(focus);
          }
        }}
        onShouldStartLoadWithRequest={shouldLoad}
        accessibilityLabel="mapa de restaurantes por perto"
      />

      <View pointerEvents="none" style={s.chipWrap}>
        <View style={[s.chip, { backgroundColor: t.bg, borderColor: t.line }]}>
          <Text style={[s.chipText, { color: t.sub }]}>perto de você</Text>
        </View>
      </View>

      <View
        testID="mapa-sheet"
        style={[s.sheet, { backgroundColor: t.bg, borderTopColor: t.line }]}
      >
        <View style={[s.handle, { backgroundColor: t.line }]} />
        <View style={s.sheetHead}>
          <Text style={[s.sheetTitle, { color: t.ink }]}>
            {selected ? 'selecionado' : 'nessa área'}
          </Text>
          {status === 'error' ? (
            <View style={s.actions}>
              <Pressable
                testID="mapa-voltar-erro"
                onPress={onBack}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="voltar"
              >
                <Text style={s.sheetMeta}>voltar</Text>
              </Pressable>
              <Pressable
                testID="mapa-retry"
                onPress={() => void refresh()}
                hitSlop={8}
                accessibilityRole="button"
                style={[s.retry, { backgroundColor: palette.lambeLambe }]}
              >
                <Text style={s.sheetMeta}>tentar de novo</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={[s.sheetMeta, { color: t.sub }]}>
              {status === 'loading' ? 'carregando…' : 'posições aproximadas'}
            </Text>
          )}
        </View>

        {selected ? (
          <View testID="mapa-preview" style={s.preview}>
            <View style={s.previewTop}>
              <View
                style={[
                  s.previewCover,
                  {
                    backgroundColor:
                      selected.nota != null
                        ? pinColor(selected.nota)
                        : palette.berinjela,
                  },
                ]}
              >
                <Text style={s.previewNote}>
                  {selected.nota != null ? selected.nota.toFixed(1) : '—'}
                </Text>
              </View>
              <View style={s.previewInfo}>
                <Text
                  style={[s.previewMeta, { color: t.sub }]}
                  numberOfLines={1}
                >
                  {[selected.categoria, selected.bairro ?? selected.endereco]
                    .filter(Boolean)
                    .join(' · ') || 'posição aproximada'}
                </Text>
                <Text
                  testID="mapa-preview-nome"
                  style={[s.previewName, { color: t.ink }]}
                  numberOfLines={2}
                >
                  {selected.nome}
                </Text>
                <Text style={[s.previewHint, { color: t.sub }]}>
                  toque no pin de novo para abrir
                </Text>
              </View>
            </View>
            <View style={s.previewActions}>
              <Pressable
                testID="mapa-preview-abrir"
                onPress={openSelected}
                accessibilityRole="button"
                accessibilityLabel={`abrir ${selected.nome}`}
                style={({ pressed }) => [
                  s.previewOpen,
                  { backgroundColor: t.ink },
                  pressed && s.previewOpenPressed,
                ]}
              >
                <Text style={[s.previewOpenText, { color: t.bg }]}>
                  abrir restaurante
                </Text>
              </Pressable>
              <Pressable
                testID="mapa-preview-fechar"
                onPress={closeSelected}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="fechar preview"
                style={s.previewCloseHit}
              >
                <Text style={[s.previewClose, { color: t.sub }]}>fechar</Text>
              </Pressable>
            </View>
          </View>
        ) : places.length === 0 && status === 'idle' ? (
          <Text style={[s.empty, { color: t.sub }]}>
            nenhum restaurante com review nesta área.
          </Text>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.rail}
          >
            {places.map((p) => (
              <Pressable
                key={p.cnpj}
                testID={`mapa-card-${p.cnpj}`}
                onPress={() => onOpenRestaurant(p.cnpj)}
                style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }]}
                accessibilityRole="button"
                accessibilityLabel={`abrir ${p.nome}`}
              >
                <View style={[s.cardPhoto, { backgroundColor: p.cor }]}>
                  <View style={s.cardNote}>
                    <Text style={s.cardNoteText}>
                      {p.nota != null && p.nota > 0 ? p.nota.toFixed(1) : '—'}
                    </Text>
                  </View>
                </View>
                <Text style={[s.cardName, { color: t.ink }]} numberOfLines={1}>
                  {p.nome}
                </Text>
                <Text style={[s.cardMeta, { color: t.sub }]} numberOfLines={1}>
                  {p.bairro || 'região'}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  // Full-bleed: encosta nas quatro bordas da área entre header/navbar.
  map: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  chipWrap: {
    marginRight: spacing.interno,
  },
  chip: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.medio,
    paddingVertical: spacing.micro,
    shadowColor: palette.berinjela,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  chipText: {
    fontFamily: fonts.corpo600,
    fontWeight: '600',
    fontSize: 11.5,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.interno,
    // Reserva o pill da navbar: sem isso o rodapé do sheet (e o botão
    // "abrir restaurante") fica coberto por ela.
    paddingBottom: NAVBAR_CLEARANCE,
    shadowColor: palette.berinjela,
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 12,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: spacing.interno,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.padrao,
    marginBottom: spacing.medio,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.interno,
    marginTop: spacing.interno,
  },
  sheetTitle: { fontFamily: fonts.display700, fontSize: 15 },
  sheetMeta: { fontSize: 10.5 },
  empty: {
    fontSize: type.small,
    paddingHorizontal: spacing.padrao,
    paddingBottom: spacing.padrao,
  },
  rail: {
    gap: spacing.interno,
    paddingHorizontal: spacing.padrao,
  },
  card: { width: 150 },
  cardPhoto: {
    width: '100%',
    height: 92,
    borderRadius: radius.card,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    padding: spacing.micro,
  },
  cardNote: {
    backgroundColor: palette.overlayStrong,
    borderRadius: radius.chip,
    paddingHorizontal: spacing.micro,
    paddingVertical: 1,
  },
  cardNoteText: {
    color: palette.papel,
    fontFamily: fonts.display800,
    fontSize: 10.5,
  },
  cardName: {
    fontFamily: fonts.display700,
    fontSize: 12.5,
    marginTop: spacing.interno,
  },
  cardMeta: { fontSize: type.caption, marginTop: 1 },
  preview: {
    paddingHorizontal: spacing.padrao,
    paddingTop: spacing.micro,
  },
  previewTop: {
    flexDirection: 'row',
    gap: spacing.medio,
    alignItems: 'stretch',
  },
  previewCover: {
    width: 84,
    height: 84,
    borderRadius: radius.card,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    padding: spacing.micro,
  },
  previewNote: {
    color: palette.papel,
    fontFamily: fonts.display800,
    fontSize: 12,
    backgroundColor: palette.overlayStrong,
    borderRadius: radius.chip,
    paddingHorizontal: spacing.micro,
    paddingVertical: 1,
  },
  previewInfo: { flex: 1, justifyContent: 'center', gap: 2 },
  previewName: { fontFamily: fonts.display700, fontSize: 18, lineHeight: 21 },
  previewMeta: { fontSize: type.caption },
  previewHint: { fontSize: 10.5 },
  previewActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.medio,
    marginTop: spacing.medio,
  },
  previewOpen: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.padrao,
  },
  previewOpenPressed: { opacity: 0.88 },
  previewOpenText: {
    fontFamily: fonts.corpo600,
    fontWeight: '600',
    fontSize: 13,
  },
  previewCloseHit: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.interno,
  },
  previewClose: { fontSize: type.small },
  retry: {
    borderRadius: 14,
    paddingHorizontal: spacing.padrao,
    paddingVertical: spacing.medio,
  },
  // Barra de busca ao lado do título no header (seta + input + × em linha).
  searchWrap: {
    flex: 1,
    maxWidth: 260,
    marginLeft: spacing.secao,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.interno,
  },
  searchInput: {
    flex: 1,
    fontSize: type.bodyLarge,
    fontFamily: fonts.corpo,
  },
  searchClear: { fontSize: type.heading },
  searchLoading: { fontSize: type.small },
  searchErrorWrap: {
    alignItems: 'center',
    paddingHorizontal: spacing.padrao,
    paddingBottom: spacing.interno,
  },
  searchError: { fontSize: type.small },
  resultsWrap: {
    maxHeight: 260,
    paddingHorizontal: spacing.padrao,
    paddingBottom: spacing.interno,
  },
  resultRow: {
    flexDirection: 'row',
    gap: spacing.interno,
    paddingVertical: spacing.interno,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultName: {
    fontSize: type.bodyLarge,
    fontFamily: fonts.corpo500,
    flex: 1,
  },
  resultMeta: {
    fontSize: type.small,
  },
});
