'use client';

import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import { satelliteTileUrl, type ObservationFeature, type SatelliteRaster, type SurveyId } from './data';
import { expandGroup, markerImage, markerProperties, MARKER_SCALE, MAX_ZOOM, observationLayer, observationSource, stationLayer } from './markers';
import { mosaicLoader, needsMosaic, TILE_SIZE } from './satellite-mosaic';
import { GLYPHS, LAND_SOURCE, syncBasemap, type Basemap } from './basemap';
import { PROTECTED_HIT_LAYERS, PROTECTED_SOURCES, protectedHit, syncProtectedLayers, type ProtectedLayers, type ProtectedAreaSelection } from './protected-areas';

let protocolId = 0;

export default function ObservatoryMap({ features, surveyId, floorScope, satellite, basemap, onLandError, onSelect, onStatus, resetKey, protectedLayers, onProtectedSelect, onProtectedError, dismissProtectedKey }: {
  features: ObservationFeature[]; surveyId: SurveyId | null; floorScope?: string; satellite: SatelliteRaster[];
  basemap: Basemap; onLandError: () => void;
  onSelect: (features: ObservationFeature[]) => void;
  onStatus: (status: 'loading' | 'ready' | 'error') => void; resetKey: number;
  protectedLayers: ProtectedLayers; onProtectedSelect: (selection: ProtectedAreaSelection | null) => void; onProtectedError: (message: string) => void;
  dismissProtectedKey: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const latest = useRef({ features, surveyId, floorScope, satellite, basemap, onLandError, onSelect, onStatus, protectedLayers, onProtectedSelect, onProtectedError });
  useEffect(() => { latest.current = { features, surveyId, floorScope, satellite, basemap, onLandError, onSelect, onStatus, protectedLayers, onProtectedSelect, onProtectedError }; }, [features, surveyId, floorScope, satellite, basemap, onLandError, onSelect, onStatus, protectedLayers, onProtectedSelect, onProtectedError]);

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    const status = (value: 'loading' | 'ready' | 'error') => latest.current.onStatus(value);
    try {
      map = new maplibregl.Map({
        container: container.current, center: [15, 38], zoom: 4, minZoom: 2.5, maxZoom: MAX_ZOOM,
        cooperativeGestures: true, attributionControl: false,
        locale: {
          'NavigationControl.ZoomIn': 'Ingrandisci', 'NavigationControl.ZoomOut': 'Riduci',
          'CooperativeGesturesHandler.WindowsHelpText': 'Usa Ctrl + rotellina per ingrandire la mappa',
          'CooperativeGesturesHandler.MacHelpText': 'Usa ⌘ + rotellina per ingrandire la mappa',
          'CooperativeGesturesHandler.MobileHelpText': 'Usa due dita per spostare la mappa',
        },
        style: { version: 8, glyphs: GLYPHS, sources: {
          ocean: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 10, attribution: 'Basemap © Esri, GEBCO, NOAA' },
          labels: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 10 },
          observations: observationSource,
          'sample-sites': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        }, layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#0b2e42' } },
          { id: 'ocean', type: 'raster', source: 'ocean', paint: { 'raster-opacity': 0.85 } },
          { id: 'labels', type: 'raster', source: 'labels' },
          stationLayer, observationLayer,
        ] },
      });
    } catch { status('error'); return; }
    mapRef.current = map;
    let sourceFailed = false;
    let protocol = '';
    let previousSatellite = '';
    let previousScope: string | undefined;
    let scopeBounds: maplibregl.LngLatBounds | undefined;
    let ready = false;
    let userMoved = false;
    let identifyRequest: AbortController | undefined;
    let lastWidth = container.current.clientWidth;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('styleimagemissing', ({ id }) => {
      const image = markerImage(id);
      if (image && !map.hasImage(id)) map.addImage(id, image, { pixelRatio: MARKER_SCALE });
    });
    map.on('error', event => {
      const sourceId = 'sourceId' in event ? event.sourceId : undefined;
      if (sourceId === LAND_SOURCE || event.error?.message?.includes('tiles.openfreemap.org')) {
        if (latest.current.basemap === 'land') latest.current.onLandError();
        return;
      }
      if ((sourceId === 'ocean' || sourceId === 'labels') && latest.current.basemap === 'land') return;
      if (typeof sourceId === 'string' && PROTECTED_SOURCES.includes(sourceId)) {
        latest.current.onProtectedError('Copertura AMP parziale: un livello non è disponibile. I dati ambientali restano consultabili.');
        return;
      }
      sourceFailed = true; status('error');
    });
    map.on('sourcedataloading', event => {
      if (event.sourceId === LAND_SOURCE && latest.current.basemap === 'land' && !sourceFailed) status('loading');
    });
    map.on('idle', () => { if (!sourceFailed) status('ready'); });
    const fitView = () => {
      if (scopeBounds) map.fitBounds(scopeBounds, { padding: 46, maxZoom: 10, duration: 0 });
      else map.fitBounds([[-5.7, 30], [36.5, 46]], { padding: 30, duration: 0 });
    };
    const update = () => {
      if (!ready) return;
      const current = latest.current;
      const signature = JSON.stringify(current.satellite);
      if (current.satellite.length && signature === previousSatellite) return;
      previousSatellite = signature;
      sourceFailed = false;
      status('loading');
      // Only the ID is needed to look up full survey details on click.
      const survey = current.surveyId;
      const points = survey ? current.features.map(({ id, geometry, properties }) => ({
        type: 'Feature' as const, geometry, properties: markerProperties(id, survey, properties.density),
      })) : [];
      for (const id of ['sample-sites', 'observations']) {
        (map.getSource(id) as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features: points });
      }
      if (current.floorScope !== previousScope) {
        previousScope = current.floorScope;
        scopeBounds = undefined;
        if (current.floorScope && points.length) {
          scopeBounds = new maplibregl.LngLatBounds();
          for (const point of points) scopeBounds.extend(point.geometry.coordinates);
        }
        userMoved = false;
        fitView();
      }
      const id = 'satellite-0';
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      if (protocol) { maplibregl.removeProtocol(protocol); protocol = ''; }
      if (current.satellite.length) {
        const [first] = current.satellite;
        let tile = satelliteTileUrl(first.layer, first.dates[0], first.style, true);
        if (needsMosaic(current.satellite)) {
          protocol = `maresalvo${++protocolId}`;
          maplibregl.addProtocol(protocol, mosaicLoader(current.satellite));
          tile = `${protocol}://mosaic/{z}/{x}/{y}`;
        }
        map.addSource(id, { type: 'raster', tiles: [tile],
          tileSize: TILE_SIZE, maxzoom: 10, bounds: [-6, 30, 37, 46], attribution: 'Dati © Copernicus Marine Service' });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 1, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, 'labels');
      }
    };
    const updateBasemap = () => {
      if (ready) syncBasemap(map, latest.current.basemap);
    };
    const updateProtected = () => {
      if (!ready) return;
      if (!latest.current.protectedLayers.enabled) identifyRequest?.abort();
      syncProtectedLayers(map, latest.current.protectedLayers);
    };
    map.on('load', () => {
      ready = true;
      fitView();
      update();
      updateBasemap();
      updateProtected();
    });
    map.on('observatory:update', update);
    map.on('observatory:basemap', updateBasemap);
    map.on('observatory:reset', () => {
      scopeBounds = undefined;
      userMoved = false;
      map.fitBounds([[-5.7, 30], [36.5, 46]], { padding: 30, duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450 });
    });
    map.on('observatory:protected', updateProtected);
    map.on('observatory:cancel-identify', () => identifyRequest?.abort());
    map.on('click', async event => {
      identifyRequest?.abort();
      const icons = map.queryRenderedFeatures(event.point, { layers: ['observations'] });
      const hits = icons.length ? icons : map.queryRenderedFeatures(event.point, { layers: ['sample-sites'] });
      const hitGroup = hits[0];
      let ids = new Set(hits.filter(f => !f.properties.cluster).map(f => String(f.properties.id)));
      if (hitGroup?.properties.cluster && hitGroup.geometry.type === 'Point') {
        const controller = new AbortController();
        identifyRequest = controller;
        const active = latest.current.features;
        try {
          const result = await expandGroup(map.getSource('observations') as maplibregl.GeoJSONSource,
            hitGroup.properties.cluster_id, hitGroup.properties.point_count);
          if (controller.signal.aborted || active !== latest.current.features) return;
          if (result.zoom !== undefined) {
            map.easeTo({ center: hitGroup.geometry.coordinates as [number, number],
              zoom: Math.min(MAX_ZOOM, Math.max(map.getZoom() + 1.5, result.zoom)),
              duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 360 });
            return;
          }
          ids = result.ids;
        } catch {
          if (!controller.signal.aborted && active === latest.current.features) status('error');
          return;
        }
      }
      const selected = latest.current.features.filter(f => ids.has(f.id));
      if (selected.length) { latest.current.onSelect(selected.sort((a, b) => b.properties.observedAt.localeCompare(a.properties.observedAt))); return; }
      if (!latest.current.protectedLayers.enabled) return;
      const hit = protectedHit(map.queryRenderedFeatures(event.point, { layers: PROTECTED_HIT_LAYERS.filter(id => map.getLayer(id)) }));
      if (hit) { latest.current.onProtectedSelect({ areaId: String(hit.properties.area_id), zone: String(hit.properties.zone || '') }); return; }
      const controller = new AbortController(); identifyRequest = controller;
      latest.current.onProtectedSelect({ message: 'Ricerca area protetta…' });
      try {
        const params = new URLSearchParams({ lng: String(event.lngLat.lng), lat: String(event.lngLat.lat), zoom: String(map.getZoom()) });
        const response = await fetch(`/api/marine-areas/identify?${params}`, { signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.features)) throw new Error('Scheda AMP non disponibile. Riprova tra poco.');
        if (!controller.signal.aborted) latest.current.onProtectedSelect(result.features.length ? { features: result.features } : { message: 'Nessuna scheda trovata in questo punto. Non implica assenza di vincoli.' });
      } catch { if (!controller.signal.aborted) latest.current.onProtectedSelect({ message: 'Scheda AMP non disponibile. Riprova tra poco.' }); }
    });
    map.on('mousemove', event => {
      const layers = ['observations', 'sample-sites', ...(latest.current.protectedLayers.enabled ? PROTECTED_HIT_LAYERS : [])].filter(id => map.getLayer(id));
      map.getCanvas().style.cursor = map.queryRenderedFeatures(event.point, { layers }).length ? 'pointer' : '';
    });
    map.on('movestart', event => { if (event.originalEvent) userMoved = true; });
    const resize = new ResizeObserver(() => {
      map.resize();
      const width = container.current?.clientWidth ?? lastWidth;
      if (ready && !userMoved && Math.abs(width - lastWidth) > 40) fitView();
      lastWidth = width;
    });
    resize.observe(container.current);
    return () => {
      identifyRequest?.abort(); resize.disconnect(); map.remove(); mapRef.current = null;
      if (protocol) maplibregl.removeProtocol(protocol);
    };
  }, []);

  useEffect(() => { mapRef.current?.fire('observatory:update'); }, [features, surveyId, floorScope, satellite]);
  useEffect(() => { mapRef.current?.fire('observatory:basemap'); }, [basemap]);
  useEffect(() => { mapRef.current?.fire('observatory:protected'); }, [protectedLayers]);
  useEffect(() => { mapRef.current?.fire('observatory:cancel-identify'); }, [dismissProtectedKey]);
  useEffect(() => {
    if (resetKey) mapRef.current?.fire('observatory:reset');
  }, [resetKey]);
  return <div ref={container} className="observatory-map" aria-label="Mappa ambientale del Mediterraneo" />;
}
