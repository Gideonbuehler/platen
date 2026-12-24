/**
 * The Places map, as a small web page for a WebView: Leaflet with photo pins
 * that gather into clusters, each showing its newest photo and how many it
 * holds. Tapping one sends the photos there back to the app.
 *
 * Tiles are OpenStreetMap's own, which need no account or key; in dark mode
 * they are darkened with a filter, as OpenStreetMap has no dark style. Kept
 * free of React Native imports so it can be unit-tested.
 */

export interface PlacesMapOptions {
  dark: boolean;
  /** The colour behind the tiles while they load. */
  background: string;
  accent: string;
  /** A picture of the map: nothing on it moves or answers a touch. */
  still?: boolean;
}

/** Messages the page sends to the app. */
export type PlacesMapMessage = { type: 'loaded' } | { type: 'open'; ids: string[] };

export function parsePlacesMessage(data: string): PlacesMapMessage | null {
  try {
    const message = JSON.parse(data) as { type?: unknown; ids?: unknown };
    if (message.type === 'loaded') return { type: 'loaded' };
    if (message.type === 'open' && Array.isArray(message.ids) && message.ids.every((id) => typeof id === 'string')) {
      return { type: 'open', ids: message.ids as string[] };
    }
  } catch {
    // Not one of ours.
  }
  return null;
}

/** The call that hands the page its points: `showPlaces(points, base, token)`. */
export function showPlacesScript(points: unknown, base: string, token: string): string {
  return `window.showPlaces(${JSON.stringify(points)}, ${JSON.stringify(base)}, ${JSON.stringify(token)}); true;`;
}

export function placesMapHtml({ dark, background, accent, still = false }: PlacesMapOptions): string {
  const tiles = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const darken = dark ? '.leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.85); }' : '';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<link rel="stylesheet" href="https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css">
<style>
  html, body, #map { height: 100%; margin: 0; background: ${background}; }
  .leaflet-container { background: ${background}; font: 12px system-ui, sans-serif; }
  .pin { position: relative; width: 52px; height: 52px; border-radius: 18px; overflow: visible;
         box-shadow: 0 2px 8px rgba(0,0,0,0.35); border: 2px solid #fff; background: #333; }
  .pin img { width: 100%; height: 100%; object-fit: cover; border-radius: 16px; display: block; }
  .pin span { position: absolute; top: -8px; right: -8px; min-width: 20px; height: 20px; padding: 0 5px;
              box-sizing: border-box; border-radius: 10px; background: ${accent}; color: #fff;
              font-weight: 700; font-size: 11px; line-height: 20px; text-align: center; }
  .leaflet-control-attribution { background: rgba(0,0,0,0.35) !important; color: #ddd !important; }
  .leaflet-control-attribution a { color: #fff !important; }
  ${darken}
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script src="https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"></script>
<script>
  var send = function (message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); };
  var map = L.map('map', { zoomControl: false, worldCopyJump: true${still ? ', dragging: false, touchZoom: false, doubleClickZoom: false, tap: false, keyboard: false' : ''} }).setView([20, 0], 2);
  L.tileLayer(${JSON.stringify(tiles)}, {
    maxZoom: 19,
    // OpenStreetMap turns away tile requests that do not say where they come from.
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  var thumb = function () { return ''; };
  var pin = function (marker, count) {
    var o = marker.options;
    return L.divIcon({
      className: '', iconSize: [52, 52], iconAnchor: [26, 26],
      html: '<div class="pin"><img src="' + thumb(o.photoId, o.version) + '">' +
            (count > 1 ? '<span>' + (count > 999 ? '999+' : count) + '</span>' : '') + '</div>'
    });
  };
  var newestFirst = function (a, b) { return a.options.order - b.options.order; };

  var clusters = L.markerClusterGroup({
    showCoverageOnHover: false, zoomToBoundsOnClick: false, spiderfyOnMaxZoom: false,
    maxClusterRadius: 64, chunkedLoading: true,
    iconCreateFunction: function (cluster) {
      var markers = cluster.getAllChildMarkers().sort(newestFirst);
      return pin(markers[0], cluster.getChildCount());
    }
  });
  clusters.on('clusterclick', function (event) {
    send({ type: 'open', ids: event.layer.getAllChildMarkers().sort(newestFirst).map(function (m) { return m.options.photoId; }) });
  });
  clusters.on('click', function (event) { send({ type: 'open', ids: [event.layer.options.photoId] }); });
  map.addLayer(clusters);

  window.showPlaces = function (points, base, token) {
    thumb = function (id, version) {
      return base + '/api/assets/' + id + '/thumbnail?token=' + encodeURIComponent(token) + '&v=' + encodeURIComponent(version || '');
    };
    clusters.clearLayers();
    var markers = points.map(function (p, i) {
      var marker = L.marker([p.lat, p.lng], { photoId: p.id, version: p.updatedAt, order: i });
      marker.setIcon(pin(marker, 1));
      return marker;
    });
    clusters.addLayers(markers);
    if (markers.length > 0) map.fitBounds(clusters.getBounds(), { padding: [48, 48], maxZoom: 13 });
  };

  send({ type: 'loaded' });
</script>
</body>
</html>`;
}
