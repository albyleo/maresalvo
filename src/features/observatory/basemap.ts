import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';

export const LAND_SOURCE = 'observatory-land';
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

// Keep data, AMP and camera intact across switches. The ocean and labels
// layers stay in the style as ordering anchors for the satellite raster.
const name: ExpressionSpecification = ['coalesce', ['get', 'name:it'], ['get', 'name:latin'], ['get', 'name:en'], ['get', 'name']];
const land: LayerSpecification[] = [
  { id: 'land-paper', type: 'background', paint: { 'background-color': '#f5f2e9' } },
  { id: 'land-woods', type: 'fill', source: LAND_SOURCE, 'source-layer': 'landcover',
    filter: ['in', 'class', 'wood', 'grass'], paint: { 'fill-color': '#dbe6d6', 'fill-opacity': 0.75 } },
  { id: 'land-towns', type: 'fill', source: LAND_SOURCE, 'source-layer': 'landuse', minzoom: 5,
    filter: ['in', 'class', 'residential', 'industrial', 'commercial'], paint: { 'fill-color': '#e5e0d9' } },
  { id: 'land-water', type: 'fill', source: LAND_SOURCE, 'source-layer': 'water', paint: { 'fill-color': '#acd6e4' } },
  { id: 'land-rivers', type: 'line', source: LAND_SOURCE, 'source-layer': 'waterway', minzoom: 7,
    filter: ['==', 'class', 'river'], paint: { 'line-color': '#94c9de', 'line-width': 1.3 } },
  { id: 'land-borders', type: 'line', source: LAND_SOURCE, 'source-layer': 'boundary',
    filter: ['all', ['==', 'admin_level', 2], ['!=', 'maritime', 1]],
    paint: { 'line-color': '#a18e88', 'line-dasharray': [4, 2], 'line-width': 1.1 } },
  { id: 'land-streets', type: 'line', source: LAND_SOURCE, 'source-layer': 'transportation', minzoom: 9,
    filter: ['in', 'class', 'secondary', 'tertiary', 'minor'], paint: { 'line-color': '#ffffff', 'line-width': 1.4 } },
  { id: 'land-roads', type: 'line', source: LAND_SOURCE, 'source-layer': 'transportation', minzoom: 6,
    filter: ['in', 'class', 'motorway', 'trunk', 'primary'], paint: {
      'line-color': '#dcbd8a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.45, 12, 2.8],
    } },
];

const places: LayerSpecification[] = [
  { id: 'land-countries', type: 'symbol', source: LAND_SOURCE, 'source-layer': 'place', minzoom: 3.5, maxzoom: 5.5,
    filter: ['==', 'class', 'country'], layout: {
      'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-transform': 'uppercase',
      'text-letter-spacing': 0.14, 'text-size': 11, 'text-padding': 8,
    }, paint: { 'text-color': '#705d55', 'text-halo-color': '#fffdf8', 'text-halo-width': 1.5 } },
  ...(['village', 'town', 'city'] as const).map((kind, i): LayerSpecification => ({
    id: 'land-' + kind, type: 'symbol', source: LAND_SOURCE, 'source-layer': 'place', minzoom: [10, 7, 0][i],
    filter: ['==', 'class', kind],
    layout: {
      'text-field': name, 'text-font': [kind === 'city' ? 'Noto Sans Bold' : 'Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10 + i, 11, 12 + i * 2],
      'text-padding': ['interpolate', ['linear'], ['zoom'], 4, 9, 8, 4],
      'symbol-sort-key': ['to-number', ['get', 'rank'], 99], 'text-max-width': 10,
      'text-variable-anchor': ['bottom', 'top', 'right', 'left', 'bottom-left', 'bottom-right'], 'text-radial-offset': 0.6,
    },
    paint: { 'text-color': '#203d51', 'text-halo-color': '#fffefa', 'text-halo-width': 1.7 },
  })),
  // Circles do not participate in MapLibre label collisions. Reserve their
  // space with an invisible symbol above the place labels in placement order.
  { id: 'land-observation-space', type: 'symbol', source: 'observations',
    layout: { 'text-field': '●', 'text-font': ['Noto Sans Regular'], 'text-size': 14,
      'text-padding': 2, 'text-allow-overlap': true, 'text-ignore-placement': false },
    paint: { 'text-color': 'rgba(0,0,0,0)' } },
];

export type Basemap = 'marine' | 'land' | 'fallback';

export function syncBasemap(map: Map, mode: Basemap) {
  const terrestrial = mode === 'land';
  if (!map.getSource(LAND_SOURCE)) {
    if (!terrestrial) return;
    map.addSource(LAND_SOURCE, { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
    for (const layer of land) map.addLayer(layer, 'ocean');
    for (const layer of places) map.addLayer(layer, 'observations');
  }
  for (const layer of [...land, ...places]) map.setLayoutProperty(layer.id, 'visibility', terrestrial ? 'visible' : 'none');
  for (const id of ['ocean', 'labels']) map.setLayoutProperty(id, 'visibility', terrestrial ? 'none' : 'visible');
  if (mode === 'fallback') {
    for (const layer of [...places, ...land]) map.removeLayer(layer.id);
    map.removeSource(LAND_SOURCE);
  }
}
