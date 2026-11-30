import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Asset, PlacePoint } from '@platen/shared';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { IconClose, IconMap, IconSpinner } from '../components/Icons';
import { Lightbox } from '../components/Lightbox';
import { PhotoGrid } from '../components/PhotoGrid';
import { useTheme } from '../hooks/useTheme';
import { api, assetThumbnailUrl } from '../lib/api';
import './Places.css';

/**
 * Places: a map of where the photos were taken. Photos gather into pins
 * showing the newest one and how many are there; clicking one lists the
 * photos there below the map. Tiles are OpenStreetMap's own (no key needed),
 * darkened with a filter in dark mode.
 */

interface PinOptions extends L.MarkerOptions {
  photoId: string;
  version: string;
  order: number;
}

const BATCH = 2000;

function pinIcon(marker: L.Marker, count: number): L.DivIcon {
  const { photoId, version } = marker.options as PinOptions;
  const badge = count > 1 ? `<span>${count > 999 ? '999+' : count}</span>` : '';
  return L.divIcon({
    className: '',
    iconSize: [52, 52],
    iconAnchor: [26, 26],
    html: `<div class="places-pin"><img src="${assetThumbnailUrl(photoId, version)}" alt="">${badge}</div>`,
  });
}

const newestFirst = (a: L.Marker, b: L.Marker) => (a.options as PinOptions).order - (b.options as PinOptions).order;

export function PlacesPage() {
  const { resolved } = useTheme();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const mapElement = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loadingChosen, setLoadingChosen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());

  // The map, built once the points are here, and again if the theme flips.
  useEffect(() => {
    const element = mapElement.current;
    const points: PlacePoint[] = places.data ?? [];
    if (!element || points.length === 0) return;

    const map = L.map(element, { worldCopyJump: true }).setView([20, 0], 2);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      // OpenStreetMap turns away tile requests that do not say which site
      // they are for, and the server tells browsers to send no Referer at
      // all; the tiles are the one exception, and get the site's origin.
      referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '&copy; OpenStreetMap contributors',
      className: resolved === 'dark' ? 'places-tiles-dark' : '',
    }).addTo(map);

    const clusters = L.markerClusterGroup({
      showCoverageOnHover: false,
      zoomToBoundsOnClick: false,
      spiderfyOnMaxZoom: false,
      maxClusterRadius: 64,
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        const markers = cluster.getAllChildMarkers().sort(newestFirst);
        return pinIcon(markers[0]!, cluster.getChildCount());
      },
    });
    clusters.on('clusterclick', (event) => {
      const cluster = (event as unknown as { layer: L.MarkerCluster }).layer;
      setChosen(cluster.getAllChildMarkers().sort(newestFirst).map((m) => (m.options as PinOptions).photoId));
    });
    clusters.on('click', (event) => {
      const marker = (event as unknown as { layer: L.Marker }).layer;
      setChosen([(marker.options as PinOptions).photoId]);
    });

    const markers = points.map((point, order) => {
      const options: PinOptions = { photoId: point.id, version: point.updatedAt, order };
      const marker = L.marker([point.lat, point.lng], options);
      marker.setIcon(pinIcon(marker, 1));
      return marker;
    });
    clusters.addLayers(markers);
    map.addLayer(clusters);
    map.fitBounds(clusters.getBounds(), { padding: [48, 48], maxZoom: 13 });

    return () => {
      map.remove();
    };
  }, [places.data, resolved]);

  // The photos at the place chosen on the map.
  useEffect(() => {
    if (!chosen) return;
    let cancelled = false;
    setLoadingChosen(true);
    void (async () => {
      try {
        const found: Asset[] = [];
        for (let start = 0; start < chosen.length; start += BATCH) {
          found.push(...(await api.lookupAssets(chosen.slice(start, start + BATCH))));
        }
        if (!cancelled) setAssets(found.sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt)));
      } finally {
        if (!cancelled) setLoadingChosen(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chosen]);

  const count = places.data?.length ?? 0;

  return (
    <>
      <header className="places-header">
        <div>
          <h1>Places</h1>
          <p className="places-subtitle">
            {places.isLoading ? 'Finding where your photos were taken…' : `${count.toLocaleString()} located photos and videos`}
          </p>
        </div>
      </header>

      {places.isLoading ? (
        <div className="places-loading">
          <IconSpinner size={24} />
        </div>
      ) : count === 0 ? (
        <div className="places-empty">
          <IconMap size={40} />
          <h2>No places yet</h2>
          <p>Photos taken with location turned on show up here.</p>
        </div>
      ) : (
        <div className="places-map" ref={mapElement} />
      )}

      {chosen && (
        <>
          <div className="places-selection-header">
            <h2>{loadingChosen ? 'Loading…' : `${assets.length} ${assets.length === 1 ? 'photo' : 'photos'} here`}</h2>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setChosen(null);
                setAssets([]);
              }}
              aria-label="Close"
            >
              <IconClose size={18} />
            </button>
          </div>
          <PhotoGrid
            assets={assets}
            onOpen={(asset) => setLightboxIndex(assets.findIndex((a) => a.id === asset.id))}
            selection={selection}
            onSelectionChange={setSelection}
          />
        </>
      )}

      {lightboxIndex !== null && assets[lightboxIndex] && (
        <Lightbox
          assets={assets}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
