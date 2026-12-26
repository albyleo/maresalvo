import type { GeoJSONSource, GeoJSONSourceSpecification, LayerSpecification } from 'maplibre-gl';
import { floorColor, FLOOR_DENSITY, type SurveyId } from './data';

// Shared 24 × 24 line drawings for the map textures and the HTML legend.
export const MARKERS = {
  micro: {
    label: 'Campione di microlitter', color: '#006d73',
    path: 'M16.5 16.5 22 22 M18.5 10.5a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M7 10h.5 M12 7l1 1 M11 13l1.5.5',
  },
  chemicals: {
    label: 'Campione per analisi chimiche', color: '#6841a7',
    path: 'M8 2.5h8 M9 3v6l-6 10a1.8 1.8 0 0 0 1.6 2.5h14.8A1.8 1.8 0 0 0 21 19L15 9V3 M6 14h12 M11 18h.5',
  },
  discharges: {
    label: 'Punto di scarico censito', color: '#a34226',
    path: 'M2 3h10a6 6 0 0 1 6 6v2 M2 8h9q2 0 2 2v1 M11 11h9 M6 2v7 M14 14v1 M18 14v2 M2 20q2.5-2.5 5 0t5 0 5 0 5 0',
  },
  beach: {
    label: 'Rilievo sulla spiaggia', color: '#965409',
    path: 'M14 2l5 3 M15 3l-2 3-4 1-5 8 7 4 5-8-1-2 3-4 M8 10l6 3.5 M2 22h20 M17 18h.5 M21 15h.5',
  },
  seafloor: {
    label: 'Rilievo sul fondale', color: '#183f59',
    path: 'M15 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M12 8v14 M7.5 11h9 M2 15q1 5 10 7 9-2 10-7 M2 18v-4l4 2 M18 16l4-2v4',
  },
  'turbidity-samples': {
    label: 'Misura di torbidità', color: '#125ba0',
    path: 'M12 2C10 5 4 11 4 15a8 7 0 0 0 16 0C20 11 14 5 12 2Z M5 14q3.5-2.5 7 0t7 0 M10 18h3',
  },
  'suspended-matter-samples': {
    label: 'Campione di solidi sospesi', color: '#815034',
    path: 'M2 5q2.5-2.5 5 0t5 0 5 0 5 0 M2 20q2.5-2.5 5 0t5 0 5 0 5 0 M5 11h1 M10 14h1 M14 10h1 M18 14h1',
  },
} as const satisfies Record<SurveyId, { label: string; color: string; path: string }>;

export const PIN = 'M9 2H21Q28 2 28 9V19Q28 26 21 26H20L15 32 10 26H9Q2 26 2 19V9Q2 2 9 2Z';
export const MAX_ZOOM = 12;
export const MARKER_SCALE = 2;
const kinds = Object.keys(MARKERS) as SurveyId[];

export function markerInk(color: string) {
  return color === '#e69520' ? '#30200c' : '#fff';
}

export function markerProperties(id: string, survey: SurveyId, density?: number | null) {
  const color = survey === 'seafloor' ? floorColor(density) : MARKERS[survey].color;
  return { id, kind: kinds.indexOf(survey), icon: `pin:${survey}:${color}`, site: `site:${survey}:${color}` };
}

// A source always contains one survey theme. Carry its index into clusters
// so switching datasets also switches their icons in the same worker update.
export const observationSource: GeoJSONSourceSpecification = {
  type: 'geojson', data: { type: 'FeatureCollection', features: [] },
  cluster: true, clusterRadius: 36, clusterMaxZoom: MAX_ZOOM,
  clusterProperties: { kind: ['max', ['get', 'kind']] },
};

// A cluster's centre can be inland. Preserve the observed coordinates at
// every zoom, including the individual density classes for seafloor hauls.
export const stationLayer: LayerSpecification = {
  id: 'sample-sites', type: 'symbol', source: 'sample-sites',
  layout: {
    'icon-image': ['get', 'site'], 'icon-allow-overlap': true,
    'icon-ignore-placement': true, 'icon-padding': 0,
  },
};

export const observationLayer: LayerSpecification = {
  id: 'observations', type: 'symbol', source: 'observations',
  layout: {
    'icon-image': ['case', ['has', 'point_count'],
      ['concat', 'group:', ['to-string', ['get', 'kind']], ':', ['to-string', ['get', 'point_count']]],
      ['get', 'icon']],
    'icon-anchor': ['case', ['has', 'point_count'], 'center', 'bottom'],
    'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-padding': 2,
    'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.9, 7, 1, 12, 1.1],
  },
};

/** Render the few requested image variants locally. Group labels need no font service. */
export function markerImage(key: string) {
  const [type, identity, value] = key.split(':');
  if (type !== 'pin' && type !== 'group' && type !== 'site') return;
  const group = type === 'group';
  const id = group ? kinds[Number(identity)] : identity as SurveyId;
  if (!Object.hasOwn(MARKERS, id)) return;
  const marker = MARKERS[id];
  if (group && !/^[1-9]\d{0,6}$/.test(value)) return;
  if (!group && value !== marker.color && !(id === 'seafloor' && FLOOR_DENSITY.some(bin => bin.color === value))) return;
  const color = group ? marker.color : value;
  const width = type === 'site' ? 9 : group ? 36 + value.length * 8 : 30;
  const canvas = document.createElement('canvas');
  canvas.width = width * MARKER_SCALE;
  canvas.height = (type === 'site' ? 9 : group ? 30 : 34) * MARKER_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(MARKER_SCALE, MARKER_SCALE);
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  const shape = new Path2D(group ? undefined : type === 'site' ? 'M4.5 .8 8.2 4.5 4.5 8.2 .8 4.5Z' : PIN);
  if (group) shape.roundRect(2, 2, width - 4, 26, 9);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  if (type === 'site') {
    ctx.lineWidth = 1.2;
    ctx.fill(shape);
    ctx.stroke(shape);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  ctx.shadowColor = '#06243788';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fill(shape);
  ctx.shadowColor = 'transparent';
  ctx.stroke(shape);
  if (group) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.roundRect(25, 4, width - 29, 22, 6);
    ctx.fill();
    ctx.fillStyle = '#102f45';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, (width + 21) / 2, 15.8);
  }
  ctx.translate(group ? 4 : 5, group ? 6 : 4);
  ctx.scale(group ? 0.75 : 5 / 6, group ? 0.75 : 5 / 6);
  ctx.strokeStyle = markerInk(color);
  ctx.lineWidth = 2.3;
  ctx.stroke(new Path2D(marker.path));
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export async function expandGroup(source: Pick<GeoJSONSource, 'getClusterExpansionZoom' | 'getClusterLeaves'>,
  cluster: number, count: number) {
  const zoom = await source.getClusterExpansionZoom(cluster);
  if (zoom <= MAX_ZOOM) return { zoom };
  // Identical coordinates (e.g. multiple substances) cannot be separated
  // by zooming. Keep every measurement accessible in the details panel.
  const features = await source.getClusterLeaves(cluster, count, 0);
  return { ids: new Set(features.map(f => String(f.properties?.id))) };
}
