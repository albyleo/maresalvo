import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function compiled(path, replacements = {}) {
  let source = await readFile(new URL(path, import.meta.url), 'utf8');
  for (const [from, to] of Object.entries(replacements)) source = source.replaceAll(`from '${from}'`, `from '${to}'`);
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
}
const dataUrl = await compiled('../src/features/observatory/data.ts');
const protectedUrl = await compiled('../src/features/observatory/protected-areas.ts', {
  '../marine-map/config': await compiled('../src/features/marine-map/config.ts'),
  '../marine-map/zones': await compiled('../src/features/marine-map/zones.ts'),
});
const { syncProtectedLayers, protectedHit } = await import(protectedUrl);
const { LAND_SOURCE, syncBasemap } = await import(await compiled('../src/features/observatory/basemap.ts'));
const { MARKERS, MAX_ZOOM, markerProperties, expandGroup, observationLayer, observationSource } =
  await import(await compiled('../src/features/observatory/markers.ts', { './data': dataUrl }));

test('all point datasets have different symbols and preserve seafloor density classes', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/data/observatory/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(MARKERS).sort(), Object.keys(manifest).sort());
  assert.equal(new Set(Object.values(MARKERS).map(m => m.path)).size, Object.keys(manifest).length);
  assert.equal(observationLayer.type, 'symbol');
  assert.equal(observationSource.clusterMaxZoom, MAX_ZOOM);
  assert.equal(new Set(Object.keys(manifest).map(s => markerProperties('a', s).kind)).size, Object.keys(manifest).length);
  const pins = [null, 0, 20, 200, 500].map(density => markerProperties('a', 'seafloor', density));
  assert.equal(new Set(pins.map(pin => pin.icon)).size, 5);
  assert.equal(new Set(pins.map(pin => pin.site)).size, 5);
  assert.ok(pins.every(pin => pin.id === 'a' && pin.kind === pins[0].kind));
});

test('nearby markers zoom to the split, observations at the same position open together', async () => {
  const source = {
    getClusterExpansionZoom: async id => id === 8 ? 7 : MAX_ZOOM + 1,
    getClusterLeaves: async (id, count, offset) => {
      assert.deepEqual([id, count, offset], [9, 2, 0]);
      return [{ properties: { id: 's-1' } }, { properties: { id: 's-2' } }];
    },
  };
  assert.deepEqual(await expandGroup(source, 8, 24), { zoom: 7 });
  assert.deepEqual(await expandGroup(source, 9, 2), { ids: new Set(['s-1', 's-2']) });
});

test('land cartography loads on demand, keeps data above the base and recovers after an outage', () => {
  const order = ['ocean', 'satellite-0', 'labels', 'observatory-amp-wms', 'sample-sites', 'observations'];
  const layers = new Map(order.map(id => [id, { id }]));
  const sources = new Map();
  let requests = 0;
  const map = {
    getSource: id => sources.get(id),
    getLayer: id => layers.get(id),
    addSource(id, spec) { sources.set(id, spec); requests++; },
    addLayer(layer, before) {
      assert.ok(!layers.has(layer.id) && layers.has(before));
      layers.set(layer.id, structuredClone(layer));
      order.splice(order.indexOf(before), 0, layer.id);
    },
    setLayoutProperty(id, key, value) { (layers.get(id).layout ??= {})[key] = value; },
    removeLayer(id) { layers.delete(id); order.splice(order.indexOf(id), 1); },
    removeSource(id) { sources.delete(id); },
  };
  syncBasemap(map, 'marine');
  assert.equal(requests, 0);
  syncBasemap(map, 'land');
  assert.equal(sources.get(LAND_SOURCE).url, 'https://tiles.openfreemap.org/planet');
  assert.ok(order.indexOf('land-water') < order.indexOf('satellite-0'));
  assert.ok(order.indexOf('land-city') > order.indexOf('satellite-0'));
  assert.ok(order.indexOf('land-city') > order.indexOf('observatory-amp-wms'));
  assert.ok(order.indexOf('land-city') < order.indexOf('sample-sites'));
  assert.equal(order.at(-1), 'observations');
  assert.equal(layers.get('labels').layout.visibility, 'none');
  assert.equal(layers.get('ocean').layout.visibility, 'none');
  assert.equal(layers.get('land-city').layout['text-field'][1][1], 'name:it');
  syncBasemap(map, 'marine');
  assert.equal(layers.get('land-city').layout.visibility, 'none');
  syncBasemap(map, 'land');
  assert.equal(requests, 1);
  syncBasemap(map, 'fallback');
  assert.equal(layers.get('ocean').layout.visibility, 'visible');
  assert.equal(layers.get('labels').layout.visibility, 'visible');
  assert.deepEqual(order, ['ocean', 'satellite-0', 'labels', 'observatory-amp-wms', 'sample-sites', 'observations']);
  syncBasemap(map, 'land');
  assert.equal(requests, 2);
});

test('AMP overlays load on demand, stay below observations and preserve environmental layers', () => {
  const sources = new Map([['observations', {}], ['satellite-0', { date: '2026-11-19' }]]);
  const layers = new Map([['satellite-0', { id: 'satellite-0' }], ['labels', { id: 'labels' }], ['sample-sites', { id: 'sample-sites' }], ['observations', { id: 'observations' }]]);
  const order = [...layers.keys()];
  let sourceLoads = 0;
  const map = {
    getSource: id => sources.get(id),
    getLayer: id => layers.get(id),
    addSource: (id, source) => { assert.ok(!sources.has(id)); sources.set(id, source); sourceLoads++; },
    addLayer: (layer, before) => { assert.ok(order.includes(before)); layers.set(layer.id, structuredClone(layer)); order.splice(order.indexOf(before), 0, layer.id); },
    setLayoutProperty: (id, key, value) => { const layer = layers.get(id); (layer.layout ??= {})[key] = value; },
    setPaintProperty: (id, key, value) => { const layer = layers.get(id); (layer.paint ??= {})[key] = value; },
  };
  const satellite = sources.get('satellite-0');
  syncProtectedLayers(map, { enabled: false, zones: true, opacity: 0.2 });
  assert.equal(sourceLoads, 0);
  syncProtectedLayers(map, { enabled: true, zones: true, opacity: 0.2 });
  assert.equal(sourceLoads, 2);
  assert.equal(order.at(-1), 'observations');
  assert.ok(order.indexOf('observatory-amp-wms') > order.indexOf('satellite-0'));
  assert.ok(order.indexOf('observatory-amp-wms') < order.indexOf('sample-sites'));
  assert.equal(layers.get('observatory-amp-zones').paint['fill-opacity'], 0.2);
  syncProtectedLayers(map, { enabled: true, zones: false, opacity: 0 });
  assert.equal(layers.get('observatory-amp-zones').layout.visibility, 'none');
  assert.equal(layers.get('observatory-amp-zone-lines').layout.visibility, 'none');
  assert.equal(layers.get('observatory-amp-outlines').layout.visibility, 'visible');
  assert.equal(layers.get('observatory-amp-wms').paint['raster-opacity'], 0);
  syncProtectedLayers(map, { enabled: false, zones: true, opacity: 0.6 });
  for (const [id, layer] of layers) if (id.startsWith('observatory-amp-')) assert.equal(layer.layout.visibility, 'none');
  syncProtectedLayers(map, { enabled: true, zones: true, opacity: 0.3 });
  assert.equal(sourceLoads, 2);
  assert.equal(sources.get('satellite-0'), satellite);
  assert.equal(layers.get('observatory-amp-zones').layout.visibility, 'visible');
});

test('AMP selection prefers a specific zone over an overlapping perimeter', () => {
  const perimeter = { properties: { kind: 'boundary', area_id: 'EUAP0950' } };
  const zone = { properties: { kind: 'zone', area_id: 'EUAP0950', zone: 'A' } };
  assert.equal(protectedHit([perimeter, zone]), zone);
  assert.equal(protectedHit([perimeter]), perimeter);
  assert.equal(protectedHit([]), undefined);
});
const { surveyForTheme, satelliteView, isSatelliteRecent, isSatelliteTheme, SATELLITES, satelliteTileUrl, satelliteLayer,
  filterObservations, seafloorScopes, floorColor } = await import(dataUrl);
const { orderedScenes, fillSatelliteGaps, mediterraneanTileRects, needsMosaic } = await import(await compiled('../src/features/observatory/satellite-mosaic.ts', { './data': dataUrl }));
const satelliteUrl = await compiled('../src/features/observatory/satellite.ts', {
  './data': dataUrl, 'fast-xml-parser': import.meta.resolve('fast-xml-parser'),
});
const { parseSatelliteCapabilities, parseSatelliteLegend } = await import(satelliteUrl);
const now = Date.parse('2026-11-20T12:00:00Z');
const layer = 'OCEANCOLOUR_MED_BGC_L3_NRT_009_141/cmems_obs-oc_med_bgc-plankton_nrt_l3-multi-1km_P1D_202211/CHL';
function capabilities(date = '2026-11-19T00:00:00Z', unit = 'milligram m^-3') {
  return `<Capabilities><Contents><Layer><ows:Identifier>${layer}</ows:Identifier><Dimension><ows:Identifier>time</ows:Identifier><Default>${date}</Default><Value>2026-11-06T00:00:00.000000000Z/${date}/P1D</Value></Dimension><ows:Metadata><VariableInformation><Unit>${unit}</Unit></VariableInformation></ows:Metadata></Layer></Contents></Capabilities>`;
}
test('satellite date is observation time, never retrieval time; stale/future data are rejected', () => {
  const parsed = parseSatelliteCapabilities(capabilities(), now);
  assert.equal(parsed.observedAt, '2026-11-19T00:00:00.000Z');
  assert.equal(parsed.checkedAt, '2026-11-20T12:00:00.000Z');
  assert.ok(parsed.dates.every(d => isSatelliteRecent(d, now)));
  assert.throws(() => parseSatelliteCapabilities(capabilities('2026-11-01T00:00:00Z'), now));
  assert.throws(() => parseSatelliteCapabilities(capabilities('2026-11-21T00:00:00Z'), now));
  assert.throws(() => parseSatelliteCapabilities(capabilities('2026-11-19T00:00:00Z', 'wrong'), now));
  assert.throws(() => parseSatelliteCapabilities('<!DOCTYPE x><x/>', now));
  assert.throws(() => parseSatelliteCapabilities('<ServiceException>Unavailable</ServiceException>', now));
});
test('satellite tiles pin the verified date, projection and chlorophyll style', () => {
  const url = new URL(satelliteTileUrl(layer, '2026-11-19T00:00:00Z'));
  assert.equal(url.searchParams.get('time'), '2026-11-19T00:00:00Z');
  assert.equal(url.searchParams.get('tilematrixset'), 'EPSG:3857');
  assert.equal(url.searchParams.get('tilematrix'), '{z}');
  assert.equal(url.searchParams.get('style'), 'cmap:algae,logScale,range:0.03/30');
});
test('a stale catalogue is refreshed once and stale results never reach the map', async t => {
  const { GET } = await import(await compiled('../src/app/api/osservatorio/satellite/route.ts', {
    '@/features/observatory/data': dataUrl, '@/features/observatory/satellite': satelliteUrl, 'next/server': import.meta.resolve('next/server.js'),
  }));
  const observed = new Date(Date.now() - 86400000).toISOString().slice(0, 10) + 'T00:00:00Z';
  const bad = capabilities('2020-01-01T00:00:00Z');
  const request = new Request('https://example.test/api/osservatorio/satellite?theme=chlorophyll');
  const calls = [];
  let upstream = capabilities(observed);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('GetLegend')) return Response.json({ continuous: {
      logScale: true, clamp: true, valueMin: 0.03, valueMax: 30, variableId: 'CHL', cmapName: 'algae',
      cmap: { colorMap: [[0, 0, 0], [255, 255, 255]] },
    } });
    calls.push(options.cache);
    return new Response(options.cache === 'no-store' ? upstream : bad);
  });
  const result = await GET(request);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).observedAt, new Date(observed).toISOString());
  assert.deepEqual(calls, [undefined, 'no-store']);
  upstream = bad;
  assert.equal((await GET(request)).status, 503);
  assert.equal(calls.length, 4);
});
test('four rolling weeks use disjoint UTC dates across month boundaries and skip gaps in the catalogue', () => {
  const xml = capabilities().replace('2026-11-06', '2026-09-01');
  const parsed = parseSatelliteCapabilities(xml, now);
  assert.equal(parsed.history.length, 28);
  assert.equal(parsed.dates.length, 6, 'daily dates still have the original freshness check');
  const data = { chlorophyll: parsed };
  const view = satelliteView('chlorophyll', data, '', 'week');
  assert.deepEqual(view.dates.map(d => d.slice(0, 10)), ['2026-11-19', '2026-11-12', '2026-11-05', '2026-10-29']);
  const covered = view.dates.flatMap(end => {
    const days = satelliteView('chlorophyll', data, end, 'week').rasters[0].dates;
    assert.equal(days.length, 7);
    return days;
  });
  assert.deepEqual(covered, parsed.history);
  const sparse = parseSatelliteCapabilities(xml.replace(/<Value>.*<\/Value>/, '<Value>2026-11-17T00:00:00Z</Value><Value>2026-11-17T00:00:00Z</Value><Value>2026-11-02T00:00:00Z</Value>'), now);
  const sparseView = satelliteView('chlorophyll', { chlorophyll: sparse }, '', 'week');
  assert.deepEqual(sparseView.dates.map(d => d.slice(0, 10)), ['2026-11-19', '2026-11-05']);
  assert.deepEqual(sparseView.rasters[0].dates.map(d => d.slice(0, 10)), ['2026-11-19', '2026-11-17']);
});
test('one valid colour per pixel, newest first, coastal detail wins ties, gaps stay transparent', () => {
  const date = '2026-11-19T00:00:00.000Z', older = '2026-11-18T00:00:00.000Z';
  const basin = { layer, history: [date, older] };
  const coast = { layer: satelliteLayer('coastal-chlorophyll', false), history: [older, older, date] };
  const { rasters } = satelliteView('chlorophyll', { chlorophyll: basin, 'coastal-chlorophyll': coast }, '', 'week');
  const scenes = orderedScenes(rasters);
  assert.deepEqual(scenes.map(s => [s.date, s.layer]), [[date, coast.layer], [date, layer], [older, coast.layer], [older, layer]]);
  const empty = [0, 0, 0, 0], blue = [0, 40, 100, 255], yellow = [255, 255, 0, 255], green = [4, 120, 55, 255];
  const out = new Uint8ClampedArray(16);
  const apply = (...pixels) => fillSatelliteGaps(out, new Uint8ClampedArray(pixels.flat()));
  assert.equal(apply(blue, empty, empty, empty), 1);
  assert.equal(apply(yellow, green, empty, empty), 1);
  assert.equal(apply(yellow, yellow, blue, empty), 1);
  assert.equal(apply(yellow, yellow, yellow, empty), 0);
  assert.deepEqual([...out], [blue, green, blue, empty].flat());
  assert.throws(() => apply(blue));
});
test('SPM keeps the latest valid coastal detail within the selected window and fills only gaps from GlobColour', () => {
  const recent = '2026-11-19T00:00:00.000Z', older = '2026-11-17T00:00:00.000Z', outside = '2026-11-12T00:00:00.000Z';
  const basin = { layer: satelliteLayer('basin-suspended-matter', false), dates: [recent, older] };
  const coast = { layer: satelliteLayer('suspended-matter', false), dates: [older, outside] };
  const data = { 'basin-suspended-matter': basin, 'suspended-matter': coast };
  const daily = satelliteView('suspended-matter', data, '');
  assert.equal(daily.date, older);
  assert.deepEqual(orderedScenes(daily.rasters).map(s => s.layer), [coast.layer, basin.layer]);
  assert.equal(daily.rasters[0].style, daily.rasters[1].style);
  const weekly = satelliteView('suspended-matter', data, '', 'week');
  const scenes = orderedScenes(weekly.rasters);
  assert.deepEqual(scenes.map(s => [s.layer, s.date]), [[coast.layer, older], [basin.layer, recent], [basin.layer, older]]);
  const out = new Uint8ClampedArray(8);
  for (const scene of scenes) fillSatelliteGaps(out, new Uint8ClampedArray(scene.layer === coast.layer
    ? [11, 0, 0, 255, 0, 0, 0, 0] : [22, 0, 0, 255, scene.date === recent ? 33 : 44, 0, 0, 255]));
  assert.deepEqual([...out], [11, 0, 0, 255, 33, 0, 0, 255]);
  assert.deepEqual(satelliteView('suspended-matter', data, recent).rasters.map(r => r.layer), [basin.layer]);
  for (const [id, source] of Object.entries(data)) {
    assert.deepEqual(satelliteView('suspended-matter', { [id]: source }, '').rasters.map(r => r.layer), [source.layer]);
  }
  const month = '2026-10-01T00:00:00.000Z';
  const months = Object.fromEntries(Object.keys(data).map(id => [id, { layer: satelliteLayer(id, true), dates: [month] }]));
  const monthly = orderedScenes(satelliteView('suspended-matter', months, '', 'month').rasters);
  assert.deepEqual(monthly.map(s => s.id), ['suspended-matter', 'basin-suspended-matter']);
  assert.ok(monthly.every(s => s.date === month && s.layer.includes('P1M') && s.layer.endsWith('/SPM')));
});
test('Secchi, KD490, SPM and turbidity validate provider units and stay distinct in each period', () => {
  const variables = [
    ['secchi', 'ZSD', 'm', 'm', 'GLO'],
    ['kd490', 'KD490', 'm^-1', 'm⁻¹', 'MED'],
    ['basin-suspended-matter', 'SPM', 'g/m3', 'g/m³', 'GLO'],
    ['turbidity', 'TUR', 'FNU', 'FNU', 'MED'],
  ];
  for (const [id, variable, providerUnit, unit, region] of variables) {
    const config = SATELLITES[id];
    const xml = capabilities('2026-11-19T00:00:00Z', providerUnit).replace(layer, config.layer);
    const parsed = parseSatelliteCapabilities(xml, now, id);
    assert.equal(parsed.unit, unit);
    assert.throws(() => parseSatelliteCapabilities(xml.replace(`<Unit>${providerUnit}`, '<Unit>wrong'), now, id));
    for (const monthly of [false, true]) {
      const path = satelliteLayer(id, monthly);
      assert.ok(path.startsWith(`OCEANCOLOUR_${region}_`) && path.endsWith(`/${variable}`));
      assert.ok(path.includes(monthly ? '_P1M' : '_P1D'));
    }
    const daily = satelliteView(id, { [id]: parsed }, '').rasters;
    assert.equal(needsMosaic(daily), region === 'GLO');
    assert.equal(needsMosaic(satelliteView(id, { [id]: parsed }, '', 'week').rasters), true);
    if (id === 'secchi' || id === 'kd490') {
      assert.equal(surveyForTheme(id, true), null);
      assert.deepEqual(satelliteView('turbidity', { [id]: parsed }, '').rasters, []);
      assert.deepEqual(satelliteView('suspended-matter', { [id]: parsed }, '').rasters, []);
    }
  }
});
test('global tiles are clipped to the Mediterranean study envelope at different zoom levels', () => {
  function included(lon, lat, zoom) {
    const x = (lon + 180) / 360 * 2 ** zoom;
    const y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** zoom;
    const col = Math.floor((x % 1) * 512), row = Math.floor((y % 1) * 512);
    return mediterraneanTileRects(zoom, Math.floor(x), Math.floor(y))
      .some(r => col >= r.x && col < r.x + r.width && row >= r.y && row < r.y + r.height);
  }
  for (const zoom of [2, 4, 10]) {
    for (const [lon, lat] of [[-5, 36], [0, 39], [10.5, 34], [13, 45], [26, 36], [34, 33]]) assert.ok(included(lon, lat, zoom));
    for (const [lon, lat] of [[-10, 36], [-3, 43.4], [0, 45], [28, 40.6], [30, 43], [34, 27], [40, 35]]) assert.ok(!included(lon, lat, zoom));
  }
});
test('monthly view accepts only published completed L4 months and does not mix in daily layers', () => {
  for (const [id, config] of Object.entries(SATELLITES)) {
    const monthly = satelliteLayer(id, true);
    const xml = capabilities('2026-11-01T00:00:00Z', config.sourceUnit).replace(layer, monthly)
      .replace(/<Value>.*<\/Value>/, '<Value>2025-01-01T00:00:00Z/2026-11-01T00:00:00Z/P1M</Value>');
    const parsed = parseSatelliteCapabilities(xml, now, id, true);
    assert.equal(parsed.dates.length, 6);
    assert.equal(parsed.observedAt, '2026-10-01T00:00:00.000Z');
    assert.equal(parsed.dates.at(-1), '2026-05-01T00:00:00.000Z');
    assert.throws(() => parseSatelliteCapabilities(xml, now, id));
    assert.throws(() => parseSatelliteCapabilities(xml.replace(monthly, config.layer), now, id, true));
    const item = { [id]: parsed };
    assert.equal(satelliteView(id, item, '', 'week').rasters.length, 0);
    assert.equal(satelliteView(id, item, '', 'day').rasters.length, 0);
    const month = satelliteView(id, item, parsed.dates[1], 'month');
    assert.deepEqual(month.rasters[0].dates, ['2026-09-01T00:00:00.000Z']);
    assert.equal(month.rasters[0].layer, monthly);
    const sparse = xml.replace(/<Value>.*<\/Value>/, '<Value>2026-07-01T00:00:00Z</Value><Value>2026-09-01T00:00:00Z</Value>');
    assert.deepEqual(parseSatelliteCapabilities(sparse, now, id, true).dates.map(d => d.slice(0, 7)), ['2026-09', '2026-07']);
  }
});
test('coastal variables keep independent dates, units and styles and never fall back to another layer', () => {
  const ids = ['coastal-chlorophyll', 'turbidity', 'suspended-matter'];
  const xml = '<Capabilities><Contents>' + ids.map((id, i) => capabilities(`2026-11-${19-i}T00:00:00Z`, SATELLITES[id].sourceUnit)
    .replace(layer, SATELLITES[id].layer).replace('<Capabilities><Contents>', '').replace('</Contents></Capabilities>', '')).join('') + '</Contents></Capabilities>';
  for (const [i, id] of ids.entries()) {
    const config = SATELLITES[id];
    const parsed = parseSatelliteCapabilities(xml, now, id);
    assert.equal(parsed.id, id);
    assert.equal(parsed.layer, config.layer);
    assert.equal(parsed.unit, config.unit);
    assert.equal(parsed.observedAt, `2026-11-${19-i}T00:00:00.000Z`);
    const url = new URL(satelliteTileUrl(parsed.layer, parsed.observedAt, config.style));
    assert.equal(url.searchParams.get('style'), config.style);
    assert.equal(url.searchParams.get('layer'), config.layer);
    assert.equal(url.searchParams.get('time'), parsed.observedAt);
    assert.throws(() => parseSatelliteCapabilities(capabilities(), now, id));
    assert.throws(() => parseSatelliteCapabilities(capabilities('2026-11-19T00:00:00Z', 'wrong').replace(layer, config.layer), now, id));
    assert.throws(() => parseSatelliteCapabilities(capabilities('2026-11-01T00:00:00Z', config.sourceUnit).replace(layer, config.layer), now, id));
  }
  assert.equal(new Set(ids.map(id => SATELLITES[id].style)).size, 3);
  assert.equal(isSatelliteTheme('turbidity'), true);
  assert.equal(isSatelliteTheme('__proto__'), false);
  assert.equal(isSatelliteTheme('beach'), false);
});
test('missing bottles stay missing, zero remains a real observation, chemical matrices stay separate', () => {
  const f = p => ({ properties: p });
  const all = [f({ bottles: 0 }), f({ bottles: null }), f({}), f({ bottles: 2 })];
  assert.deepEqual(filterObservations(all, { bottles: true, substance: '', matrix: '' }), [all[0], all[3]]);
  const chemical = [f({ substance: 'Mercurio totale', matrix: 'acqua' }), f({ substance: 'Mercurio totale', matrix: 'sedimento' })];
  assert.deepEqual(filterObservations(chemical, { bottles: false, substance: 'Mercurio totale', matrix: 'acqua' }), [chemical[0]]);
});
test('legend rejects silent provider style fallbacks and malformed colors', () => {
  for (const [id, config] of Object.entries(SATELLITES)) {
    const [valueMin, valueMax] = config.style.split('range:')[1].split('/').map(Number);
    const continuous = { valueMin, valueMax, variableId: config.layer.split('/').at(-1), cmapName: config.style.split(',')[0].slice(5),
      logScale: true, clamp: true, cmap: { colorMap: [[0, 20, 40], [200, 240, 255]] } };
    assert.deepEqual(parseSatelliteLegend({ continuous }, id), { min: valueMin, max: valueMax, colors: ['rgb(0,20,40)', 'rgb(200,240,255)'] });
    for (const invalid of [{ logScale: false }, { cmapName: 'invalid' }, { valueMin: -1 }, { variableId: 'wrong' }, { cmap: { colorMap: [[999, 0, 0], [0, 0, 0]] } }]) {
      assert.throws(() => parseSatelliteLegend({ continuous: { ...continuous, ...invalid } }, id));
    }
  }
});
test('published collections retain source/date/unit and declared campaigns, with unique ids and no contact fields', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/data/observatory/manifest.json', import.meta.url), 'utf8'));
  for (const [key, meta] of Object.entries(manifest)) {
    const raw = await readFile(new URL(`../public/data/observatory/${key}.json`, import.meta.url), 'utf8');
    const data = JSON.parse(raw);
    assert.equal(data.features.length, meta.count);
    assert.equal(new Set(data.features.map(f => f.id)).size, meta.count, `duplicate ids: ${key}`);
    assert.doesNotMatch(raw, /Surveyor|FillingMail|FillingPhone|FillingName/);
    for (const f of data.features) {
      assert.equal(f.geometry.type, 'Point');
      assert.ok(f.geometry.coordinates.every(Number.isFinite));
      assert.ok((meta.years ?? [meta.year]).some(y => f.properties.observedAt.startsWith(y)));
      assert.match(f.properties.sourceUrl, /^https:\/\//);
      for (const m of f.properties.measurements) { assert.ok(Number.isFinite(m.value) && m.value >= 0); assert.ok(m.unit); }
      if (key === 'chemicals') assert.ok(['1', '2', '6', 'provider'].includes(f.properties.quality));
      if (f.properties.provider === 'ISPRA / ARPA') {
        assert.ok(f.properties.region);
        assert.match(f.properties.sourceUrl, /^https:\/\/strategiamarina\.isprambiente\.it\//);
        assert.ok(f.properties.sourceArchive.endsWith('.zip'));
      }
    }
  }
});

test('seafloor separates the latest year, country records, presence and depth, including zero vs unavailable density', async () => {
  const { features, metadata } = JSON.parse(await readFile(new URL('../public/data/observatory/seafloor.json', import.meta.url), 'utf8'));
  const [latest, all, ...countries] = seafloorScopes(features);
  assert.ok(latest.items.every(f => f.properties.observedAt.startsWith(metadata.years[0])));
  assert.equal(all.items.length, metadata.count);
  assert.equal(countries.reduce((sum, group) => sum + group.items.length, 0), metadata.count);
  const italy = countries.find(g => g.key === 'IT');
  assert.ok(italy.items.length && italy.items.every(f => f.properties.country === 'IT'));
  for (const { properties: p } of all.items) {
    assert.equal(p.measurements[0].value, p.measurements.filter(m => m.category).reduce((sum, m) => sum + m.value, 0));
    assert.equal(p.measurements.find(m => m.unit === 'oggetti/km²')?.value ?? null, p.density);
  }
  const nets = filterObservations(italy.items, { category: 'Reti da pesca' });
  assert.ok(nets.length && nets.every(f => f.properties.measurements.some(m => ['L1f', 'G51'].includes(m.code) && m.value > 0)));
  assert.notEqual(floorColor(null), floorColor(0));
  const depths = [null, 49, 50, 199, 200].map(depth => ({ properties: { depth } }));
  assert.deepEqual(['shallow', 'shelf', 'deep'].map(depth => filterObservations(depths, { depth }).length), [1, 2, 1]);
});

test('regional campaigns can be filtered independently without dropping older sources globally', () => {
  const features = [
    { properties: { provider: 'EMODnet', observedAt: '2023-07-04' } },
    { properties: { provider: 'ISPRA / ARPA', region: 'Puglia', observedAt: '2024-10-10' } },
    { properties: { provider: 'ISPRA / ARPA', region: 'Veneto', observedAt: '2024-06-10' } },
  ];
  const filters = { bottles: false, substance: '', matrix: '' };
  assert.equal(filterObservations(features, filters).length, 3);
  assert.deepEqual(filterObservations(features, { ...filters, region: 'Puglia' }), [features[1]]);
  assert.deepEqual(filterObservations(features, { ...filters, year: '2023' }), [features[0]]);
  assert.deepEqual(filterObservations(features, { ...filters, provider: 'ISPRA / ARPA', region: 'Veneto' }), [features[2]]);
});

test('field measurements use independent collections and never replace a satellite variable silently', () => {
  assert.equal(surveyForTheme('turbidity', false), null);
  assert.equal(surveyForTheme('turbidity', true), 'turbidity-samples');
  assert.equal(surveyForTheme('suspended-matter', true), 'suspended-matter-samples');
  assert.equal(surveyForTheme('chlorophyll', true), null);
  assert.equal(surveyForTheme('beach', false), 'beach');
});

test('Italian coverage includes all coastal regions overall and field units remain explicit', async () => {
  const report = JSON.parse(await readFile(new URL('../public/data/observatory/italian-sources.json', import.meta.url), 'utf8'));
  assert.equal(new Set(Object.values(report.ispra.coverage).flatMap(c => Object.keys(c))).size, 15);
  for (const id of ['turbidity-samples', 'suspended-matter-samples']) {
    const data = JSON.parse(await readFile(new URL(`../public/data/observatory/${id}.json`, import.meta.url), 'utf8'));
    assert.ok(data.features.length > 0);
    for (const f of data.features) {
      assert.equal(f.properties.measurements[0].unit, id === 'suspended-matter-samples' ? 'mg/L' : f.properties.region === 'Lazio' ? 'NTU' : 'FTU');
      const [lon, lat] = f.geometry.coordinates;
      assert.ok(lon > 9 && lon < 16 && lat > 39 && lat < 46);
      if (id === 'turbidity-samples' && f.properties.depth !== undefined) assert.ok(f.properties.depth <= 1);
    }
    const regions = [...new Set(data.features.map(f => f.properties.region))].sort();
    assert.deepEqual(regions, id === 'turbidity-samples' ? ['Campania', 'Lazio', 'Veneto'] : ['Abruzzo', 'Toscana', 'Veneto']);
    assert.equal(data.metadata.regionalCoverage.length, 15);
    assert.equal(data.metadata.regionalCoverage.reduce((n, r) => n + r.count, 0), data.features.length);
    assert.equal(new Set(data.features.map(f => f.id)).size, data.features.length);
    assert.deepEqual(data.metadata.years, [...new Set(data.features.map(f => f.properties.observedAt.slice(0, 4)))].sort().reverse());
  }
});

test('combined chlorophyll uses one date and scale, coastal overlay last, and handles partial outages', () => {
  const basin = { layer: SATELLITES.chlorophyll.layer, dates: ['2026-11-20', '2026-11-19'] };
  const coast = { layer: SATELLITES['coastal-chlorophyll'].layer, dates: ['2026-11-19', '2026-11-18'] };
  const data = { chlorophyll: basin, 'coastal-chlorophyll': coast };
  const combined = satelliteView('chlorophyll', data, '');
  assert.equal(combined.date, '2026-11-19');
  assert.deepEqual(combined.rasters.map(r => r.layer), [basin.layer, coast.layer]);
  assert.equal(new Set(combined.rasters.map(r => r.style)).size, 1);
  assert.equal(satelliteView('chlorophyll', data, '2026-11-20').rasters.length, 1);
  assert.equal(satelliteView('chlorophyll', { 'coastal-chlorophyll': coast }, '').rasters[0].layer, coast.layer);
  assert.deepEqual(satelliteView('chlorophyll', {}, '').rasters, []);
  assert.deepEqual(satelliteView('beach', data, '').rasters, []);
});
