import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { DAY_MS, WEEK_COUNT, MONTH_COUNT, isCompletedSatelliteMonth, isSatelliteRecent, satelliteLayer, SATELLITES, type SatelliteData, type SatelliteId, type SatelliteLegend } from './data';

export function legendUrl(id: SatelliteId, monthly = false) {
  return `https://wmts.marine.copernicus.eu/teroWmts?${new URLSearchParams({ SERVICE: 'WMTS', REQUEST: 'GetLegend',
    LAYER: satelliteLayer(id, monthly), STYLE: SATELLITES[id].style, FORMAT: 'application/json' })}`;
}

export function parseSatelliteLegend(value: unknown, id: SatelliteId): SatelliteLegend {
  const continuous = (value as { continuous?: { logScale?: boolean; clamp?: boolean; valueMin?: number; valueMax?: number;
    variableId?: string; cmapName?: string; cmap?: { colorMap?: unknown } } })?.continuous;
  const config = SATELLITES[id];
  const [min, max] = config.style.split('range:')[1].split('/').map(Number);
  if (!continuous || continuous.logScale !== true || continuous.clamp !== true || continuous.valueMin !== min || continuous.valueMax !== max
    || continuous.variableId !== config.layer.split('/').at(-1) || continuous.cmapName !== config.style.split(',')[0].slice(5)) throw new Error('Unexpected legend style');
  const colors = continuous.cmap?.colorMap;
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 1024 || !colors.every(rgb => Array.isArray(rgb) && rgb.length === 3
    && rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255))) throw new Error('Invalid legend colors');
  return { min, max, colors: colors.map(rgb => `rgb(${rgb.join(',')})`) };
}

export function capabilitiesUrl(id: SatelliteId, monthly = false) {
  const layer = satelliteLayer(id, monthly);
  const dataset = layer.slice(0, layer.lastIndexOf('/'));
  return `https://wmts.marine.copernicus.eu/teroWmts/${dataset}?request=GetCapabilities&service=WMTS`;
}

export function parseSatelliteCapabilities(xml: string, now = Date.now(), id: SatelliteId = 'chlorophyll', monthly = false): SatelliteData {
  const config = SATELLITES[id];
  if (xml.length > 1000000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) throw new Error('Invalid capabilities');
  const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false, processEntities: false });
  const root = parser.parse(xml);
  const raw = root.Capabilities?.Contents?.Layer;
  const layers = Array.isArray(raw) ? raw : [raw];
  const layer = layers.find(l => l?.Identifier === satelliteLayer(id, monthly));
  if (!layer) throw new Error('Missing satellite variable');
  const dimensions = Array.isArray(layer.Dimension) ? layer.Dimension : [layer.Dimension];
  const time = dimensions.find((d: { Identifier?: string }) => d?.Identifier === 'time');
  const latest = time?.Default;
  if (typeof latest !== 'string' || !Number.isFinite(Date.parse(latest)) || Date.parse(latest) > now
    || (!monthly && !isSatelliteRecent(latest, now))) throw new Error('No recent satellite observations');
  const unit = layer.Metadata?.VariableInformation?.Unit;
  if (unit !== config.sourceUnit) throw new Error('Unexpected satellite unit');
  const ranges = Array.isArray(time.Value) ? time.Value : [time.Value];
  const end = Date.parse(latest);
  const start = end - (WEEK_COUNT * 7 - 1) * DAY_MS;
  const dates = new Set<string>();
  const add = (t: number) => {
    if (!Number.isFinite(t) || t > end || t % DAY_MS !== 0) return;
    const iso = new Date(t).toISOString();
    if (monthly ? isCompletedSatelliteMonth(iso, now) : t >= start) dates.add(iso);
  };
  for (const range of ranges) {
    if (typeof range !== 'string') continue;
    const [from, to, step] = range.split('/');
    if (!to) {
      add(Date.parse(from));
    } else if (!monthly && step === 'P1D') {
      for (let t = Math.max(Date.parse(from), start); t <= Math.min(Date.parse(to), end); t += DAY_MS) add(t);
    } else if (monthly && step === 'P1M') {
      const current = new Date(now);
      for (let i = 1; i <= MONTH_COUNT; i++) {
        const t = Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - i, 1);
        if (t >= Date.parse(from) && t <= Date.parse(to)) add(t);
      }
    }
  }
  add(end);
  const history = [...dates].sort().reverse();
  if (!history.length || (!monthly && history[0] !== new Date(end).toISOString())) throw new Error('Missing observation period');
  return { id, layer: layer.Identifier, observedAt: history[0], checkedAt: new Date(now).toISOString(), unit: config.unit,
    dates: monthly ? history : history.filter(d => isSatelliteRecent(d, now) && Date.parse(d) > end - 7 * DAY_MS),
    ...(!monthly && { history }) };
}
