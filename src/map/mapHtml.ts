import { MAP_CENTER, type MapPlace } from './mapMock';
import { palette } from '../common/theme';

// HTML do mapa (Leaflet + tiles OSM: MapTiler em produção, OSM padrão
// como fallback de dev) renderizado no WebView. Função pura de
// propósito: o layout/teste dos pins não depende do runtime nativo.
// Toque em pin → postMessage → onMessage no MapScreen.

export type MapThemeMode = 'light' | 'dark';

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export type MapPin = {
  cnpj: string;
  nome: string;
  lat: number;
  lng: number;
  desc: boolean;
  html: string;
  size: [number, number];
  anchor: [number, number];
};

// Duas camadas: pin social (com nota, número) e pin de descoberta
// (sem nota, bolinha neutra sem número). O markup é resolvido aqui,
// não no runtime: o app serializa esta lista e injeta via `setPins`,
// de modo que o documento HTML nunca embute os lugares ao vivo (sem
// reload do WebView a cada resposta de /places).
export function buildPinData(places: MapPlace[]): MapPin[] {
  return places.map((p) => {
    const desc = p.nota == null;
    // Contraste do número: tinta escura no mostarda, papel nos demais.
    const text = p.cor === palette.mostarda ? palette.berinjela : palette.papel;
    const html = desc
      ? '<div class="pin-desc"></div>'
      : `<div class="pin" style="--c:${p.cor};--ink-pin:${text}"><span>${p.nota!.toFixed(1)}</span></div>`;
    const size: [number, number] = desc ? [24, 24] : [38, 38];
    const anchor: [number, number] = desc ? [12, 12] : [19, 45];
    return {
      cnpj: p.cnpj,
      nome: p.nome,
      lat: p.lat,
      lng: p.lng,
      desc,
      html,
      size,
      anchor,
    };
  });
}

export function buildMapHtml({
  mode,
  tileKey,
}: {
  mode: MapThemeMode;
  tileKey?: string;
}): string {
  const dark = mode === 'dark';
  const useMaptiler = Boolean(tileKey && tileKey.trim());
  const styleId = dark ? 'backdrop-v4-dark' : 'backdrop-v4';
  const key = tileKey?.trim();
  // Produção: MapTiler (OSM). Sem key, OSM padrão só para dev — a
  // política do OSM não cobre uso comercial/pesado.
  const tileUrl = useMaptiler
    ? `https://api.maptiler.com/maps/${styleId}/256/{z}/{x}/{y}.png?key=${encodeURIComponent(key!)}`
    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const attribution = useMaptiler
    ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a>'
    : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  const bg = dark ? '#121212' : palette.papel;
  const ink = dark ? '#F2F0EF' : palette.berinjela;
  const sub = dark ? 'rgba(242,240,239,0.55)' : 'rgba(36,26,34,0.58)';
  const line = dark ? 'rgba(242,240,239,0.12)' : 'rgba(36,26,34,0.12)';
  const attributionBg = dark ? 'rgba(18,18,18,0.90)' : 'rgba(251,242,228,0.94)';
  // Cartografia quieta: no claro, puxa para o papel; no escuro, só
  // reduz o contraste dos tiles escuros. Sem key (OSM claro), o modo
  // escuro inverte os tiles para não estourar a tela.
  const tileFilter = dark
    ? useMaptiler
      ? 'saturate(0.8) brightness(0.95)'
      : 'invert(1) hue-rotate(180deg) brightness(0.85) saturate(0.65)'
    : 'sepia(0.22) saturate(0.72) brightness(1.03) contrast(0.96)';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&family=Instrument+Sans:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  :root { --bg:${bg}; --ink:${ink}; --sub:${sub}; --line:${line}; }
  html, body { height:100%; margin:0; background:var(--bg); }
  body { overflow:hidden; font-family:'Instrument Sans',system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
  #map { position:absolute; inset:0; background:var(--bg); }
  .leaflet-container { background:var(--bg); font-family:inherit; }
  .leaflet-tile-pane { filter:${tileFilter}; }
  .pin-wrap { background:transparent; border:0; }
  .pin {
    width:38px; height:38px;
    border-radius:12px 12px 12px 2px;
    transform:rotate(-45deg);
    background:var(--c);
    display:flex; align-items:center; justify-content:center;
    border:2px solid rgba(251,242,228,0.92);
    box-shadow:0 6px 14px rgba(0,0,0,0.28);
  }
  .pin span {
    transform:rotate(45deg);
    font-family:'Bricolage Grotesque',system-ui,sans-serif;
    font-weight:800; font-size:12px; line-height:1;
    color:var(--ink-pin);
  }
  .pin-desc {
    width:24px; height:24px; box-sizing:border-box;
    border-radius:50%;
    background:${palette.berinjela};
    border:3px solid rgba(251,242,228,0.92);
    box-shadow:0 3px 8px rgba(0,0,0,0.28);
  }
  .pin-wrap.pin-selected .pin {
    transform:rotate(-45deg) scale(1.16);
    box-shadow:0 8px 20px rgba(0,0,0,0.38);
  }
  .pin-wrap.pin-selected .pin-desc {
    box-shadow:0 0 0 5px rgba(36,26,34,0.18), 0 3px 8px rgba(0,0,0,0.28);
  }
  .voce {
    width:22px; height:22px; box-sizing:border-box;
    border-radius:50%;
    background:var(--ink);
    border:4px solid var(--bg);
    box-shadow:0 0 0 6px rgba(36,26,34,0.14), 0 4px 12px rgba(0,0,0,0.25);
  }
  .leaflet-control-attribution {
    background:${attributionBg} !important;
    color:${ink} !important;
    font-size:10px; line-height:1.4;
    padding:3px 8px; border-radius:999px;
    box-shadow:0 2px 8px rgba(0,0,0,0.12);
    margin:10px !important;
  }
  .leaflet-control-attribution a { color:${palette.lambeLambe} !important; }
  .leaflet-control-zoom { display:none; }
  .fallback {
    height:100%; display:flex; align-items:center; justify-content:center;
    color:var(--sub); font-size:13px; text-align:center; padding:24px;
  }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function () {
  var center = ${jsonForScript(MAP_CENTER)};
  var map = null;
  var markerLayer = null;
  var pendingPins = null;
  var pendingFit = null;
  var pendingView = null;
  var markers = {};

  function post(message) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  }

  function applyPins() {
    if (!map || !markerLayer || !pendingPins) return;
    markerLayer.clearLayers();
    markers = {};
    pendingPins.forEach(function (p) {
      var icon = L.divIcon({
        className: 'pin-wrap',
        html: p.html,
        iconSize: p.size,
        iconAnchor: p.anchor,
      });
      markers[p.cnpj] = L.marker([p.lat, p.lng], {
        icon: icon,
        title: p.nome,
        keyboard: false,
      })
        .on('click', function () {
          // O preview é resolvido no app; a navegação só acontece no
          // botão "abrir" do card.
          post({ type: 'select-place', cnpj: p.cnpj });
        })
        .addTo(markerLayer);
    });
  }

  function fitNow(list) {
    var points = [[center.lat, center.lng]];
    (list || []).forEach(function (p) {
      points.push([p.lat, p.lng]);
    });
    map.fitBounds(L.latLngBounds(points), {
      // Reserva topo (chip) e rodapé (bottom sheet) para nenhum pin
      // nascer escondido atrás da folha.
      paddingTopLeft: [44, 76],
      paddingBottomRight: [44, 224],
      maxZoom: 15,
    });
  }

  // A fonte do WebView é estável (sem os lugares embutidos): o app
  // injeta os pins quando /places responde, sem recarregar o documento.
  window.setPins = function (list) {
    pendingPins = Array.isArray(list) ? list : [];
    applyPins();
  };

  // O fit só acontece por chamada explícita (primeira carga com pins),
  // nunca a cada resposta — senão o mapa volta ao centro ao arrastar.
  window.fitToBounds = function (list) {
    if (!map) {
      pendingFit = list || [];
      return;
    }
    fitNow(list);
  };

  // Centraliza no lugar escolhido na busca (sem reenquadrar a área toda).
  window.flyTo = function (lat, lng, zoom) {
    if (!map) {
      pendingView = [lat, lng, zoom || 16];
      return;
    }
    map.flyTo([lat, lng], zoom || 16, { duration: 0.8 });
  };

  // Destaca o pin do lugar selecionado; null limpa o destaque.
  window.setSelected = function (cnpj) {
    Object.keys(markers).forEach(function (key) {
      var el = markers[key].getElement();
      if (el) el.classList.toggle('pin-selected', key === cnpj);
    });
  };

  function init() {
    if (!window.L) {
      document.body.innerHTML =
        '<div class="fallback">mapa indisponível sem conexão.</div>';
      return;
    }

    map = L.map('map', {
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    });

    L.control.attribution({ position: 'topright', prefix: false })
      .addTo(map)
      .addAttribution(${jsonForScript(attribution)});

    L.tileLayer(${jsonForScript(tileUrl)}, {
      maxZoom: 19,
      detectRetina: false,
    }).addTo(map);

    L.marker([center.lat, center.lng], {
      icon: L.divIcon({
        className: '',
        html: '<div class="voce"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
      interactive: false,
      keyboard: false,
    }).addTo(map);

    markerLayer = L.layerGroup().addTo(map);
    map.setView([center.lat, center.lng], 14);
    if (pendingView) {
      map.flyTo([pendingView[0], pendingView[1]], pendingView[2], {
        duration: 0.8,
      });
      pendingView = null;
    }
    map.invalidateSize();
    applyPins();
    if (pendingFit) {
      fitNow(pendingFit);
      pendingFit = null;
    }

    // A cada movimento, o app refaz o GET /places pela bbox visível.
    function postBounds() {
      var b = map.getBounds();
      post({
        type: 'bounds',
        bbox: {
          minLng: b.getWest(),
          minLat: b.getSouth(),
          maxLng: b.getEast(),
          maxLat: b.getNorth(),
        },
      });
    }
    map.on('moveend', postBounds);
    postBounds();
  }

  if (document.readyState === 'complete') init();
  else window.addEventListener('load', init);
})();
</script>
</body>
</html>`;
}
