export type SatelliteId = keyof typeof SATELLITES;
export type SurveyId = 'beach' | 'micro' | 'seafloor' | 'chemicals' | 'discharges' | 'turbidity-samples' | 'suspended-matter-samples';
export type ThemeId = SatelliteId | SurveyId;
export interface Measurement { name: string; value: number; unit: string; qualifier?: string; definition?: string; category?: string; code?: string }
export interface Observation {
  id: string; title: string; observedAt: string; method: string; details: string;
  originator: string; sourceUrl: string; measurements: Measurement[];
  country?: string; bottles?: number | null; substance?: string; matrix?: string;
  region?: string; provider?: string;
  depth?: number | null; density?: number | null;
}
export interface ObservationFeature {
  type: 'Feature'; id: string; geometry: { type: 'Point'; coordinates: [number, number] }; properties: Observation;
}
export interface SurveyMetadata {
  edition: string; verifiedAt: string; observedFrom: string; observedTo: string;
  year: string; count: number; sourceUrl: string; sha256: string;
  years?: string[]; sources?: { provider: string; sourceUrl: string; count: number; verifiedAt?: string; license?: string; syncStatus?: string; lastAttemptAt?: string; syncWarning?: string }[];
  regionalCoverage?: { region: string; sourceUrl: string; status: string; reviewedAt: string; count: number; stations: number; years: string[] }[];
}
export interface SurveyData { type: 'FeatureCollection'; metadata: SurveyMetadata; features: ObservationFeature[] }
export type SurveyManifest = Record<SurveyId, SurveyMetadata>;
export interface SatelliteLegend { colors: string[]; min: number; max: number }
export type SatellitePeriod = 'day' | 'week' | 'month';
export interface SatelliteData { id: SatelliteId; observedAt: string; dates: string[]; history?: string[]; checkedAt: string; layer: string; unit: string; legend?: SatelliteLegend }
export interface SatelliteRaster { id: SatelliteId; layer: string; dates: string[]; style: string }
export const DAY_MS = 86400000;
export const WEEK_COUNT = 4;
export const MONTH_COUNT = 6;

const COAST = {
  daily: 'OCEANCOLOUR_MED_BGC_HR_L3_NRT_009_205/cmems_obs_oc_med_bgc_tur-spm-chl_nrt_l3-hr-mosaic_P1D-m_202107',
  monthly: 'OCEANCOLOUR_MED_BGC_HR_L4_NRT_009_211/cmems_obs-oc_med_bgc-tur-spm-chl_nrt_l4-hr-mosaic_P1M-m_202511',
};
const GLOBAL_TRANSPARENCY = {
  daily: 'OCEANCOLOUR_GLO_BGC_L3_NRT_009_101/cmems_obs-oc_glo_bgc-transp_nrt_l3-multi-4km_P1D_202311',
  monthly: 'OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-transp_nrt_l4-multi-4km_P1M_202311',
};
const SPM_SCALE = { unit: 'g/m³', style: 'cmap:matter,logScale,range:0.1/100', range: '0,1–100' } as const;
export function satelliteLayer(id: SatelliteId, monthly: boolean) {
  return monthly ? SATELLITES[id].monthlyLayer : SATELLITES[id].layer;
}
export function satelliteProductUrl(id: SatelliteId, monthly: boolean) {
  return `https://data.marine.copernicus.eu/product/${satelliteLayer(id, monthly).split('/')[0]}/description`;
}
export const SATELLITES = {
  chlorophyll: { layer: 'OCEANCOLOUR_MED_BGC_L3_NRT_009_141/cmems_obs-oc_med_bgc-plankton_nrt_l3-multi-1km_P1D_202211/CHL',
    monthlyLayer: 'OCEANCOLOUR_MED_BGC_L4_NRT_009_142/cmems_obs-oc_med_bgc-plankton_nrt_l4-multi-1km_P1M_202207/CHL',
    sourceUnit: 'milligram m^-3', unit: 'mg/m³', resolution: '~1 km', style: 'cmap:algae,logScale,range:0.03/30', range: '0,03–30' },
  'coastal-chlorophyll': { layer: `${COAST.daily}/CHL`, monthlyLayer: `${COAST.monthly}/CHL`, sourceUnit: 'mg m-3', unit: 'mg/m³', resolution: '100 m · fascia costiera',
    style: 'cmap:algae,logScale,range:0.03/30', range: '0,03–30' },
  turbidity: { layer: `${COAST.daily}/TUR`, monthlyLayer: `${COAST.monthly}/TUR`, sourceUnit: 'FNU', unit: 'FNU', resolution: '100 m · fascia costiera',
    style: 'cmap:solar,logScale,range:0.1/100', range: '0,1–100' },
  'suspended-matter': { layer: `${COAST.daily}/SPM`, monthlyLayer: `${COAST.monthly}/SPM`,
    sourceUnit: 'g m-3', resolution: '100 m · fascia costiera', ...SPM_SCALE },
  'basin-suspended-matter': { layer: `${GLOBAL_TRANSPARENCY.daily}/SPM`, monthlyLayer: `${GLOBAL_TRANSPARENCY.monthly}/SPM`,
    sourceUnit: 'g/m3', resolution: '~4 km', ...SPM_SCALE },
  secchi: { layer: `${GLOBAL_TRANSPARENCY.daily}/ZSD`, monthlyLayer: `${GLOBAL_TRANSPARENCY.monthly}/ZSD`,
    sourceUnit: 'm', unit: 'm', resolution: '~4 km', style: 'cmap:viridis,logScale,range:1/80', range: '1–80' },
  kd490: { layer: 'OCEANCOLOUR_MED_BGC_L3_NRT_009_141/cmems_obs-oc_med_bgc-transp_nrt_l3-multi-1km_P1D_202207/KD490',
    monthlyLayer: 'OCEANCOLOUR_MED_BGC_L4_NRT_009_142/cmems_obs-oc_med_bgc-transp_nrt_l4-multi-1km_P1M_202207/KD490',
    sourceUnit: 'm^-1', unit: 'm⁻¹', resolution: '~1 km', style: 'cmap:dense,logScale,range:0.01/1', range: '0,01–1' },
} as const;
export function isSatelliteTheme(id: string): id is SatelliteId { return Object.hasOwn(SATELLITES, id); }

export function satelliteSources(theme: ThemeId): SatelliteId[] {
  if (theme === 'chlorophyll') return ['chlorophyll', 'coastal-chlorophyll'];
  if (theme === 'suspended-matter') return ['basin-suspended-matter', 'suspended-matter'];
  return isSatelliteTheme(theme) ? [theme] : [];
}

export const THEMES: { id: ThemeId; label: string; subtitle: string; description: string; note: string; source: string; url: string }[] = [
  { id: 'micro', label: 'Microplastiche', subtitle: 'Campioni di microlitter',
    description: 'Campionamenti superficiali EMODnet e ARPA, distribuiti da ISPRA. È mantenuta l’ultima campagna disponibile per fonte e regione, con la data di ciascun prelievo.',
    note: 'Le unità restano quelle originali: conteggi per frazione nei dati EMODnet, oggetti/m² nei dati ARPA. Non sono direttamente confrontabili. Microlitter e plastica non sono sinonimi; nessuna superficie è interpolata tra i campioni.',
    source: 'EMODnet · ISPRA / ARPA', url: 'https://strategiamarina.isprambiente.it/sic-sistema-informativo-centralizzato/' },
  { id: 'chemicals', label: 'Metalli e pesticidi', subtitle: 'Analisi di laboratorio',
    description: 'Misure dell’ultima campagna disponibile, selezionabili per sostanza e matrice. Acqua, sedimento e organismi conservano unità e definizioni distinte.',
    note: 'Il simbolo < indica un valore sotto il limite dichiarato: la scheda distingue rilevazione e quantificazione. Acqua, sedimento e biota, così come peso secco e umido, richiedono confronti separati. Non sono applicate soglie di sicurezza o interpolazioni tra stazioni.',
    source: 'EMODnet · ISPRA / ARPA', url: 'https://strategiamarina.isprambiente.it/sic-sistema-informativo-centralizzato/' },
  { id: 'discharges', label: 'Scarichi costieri', subtitle: 'Infrastrutture censite',
    description: 'Punti di scarico operativi censiti in acque costiere nell’ultima edizione pubblica EEA integrata. Sono escluse acque interne e punti fuori dall’area di studio.',
    note: 'Il censimento descrive infrastrutture: non misura la portata attuale, la dispersione o la qualità microbiologica e non identifica scarichi illeciti.',
    source: 'EEA · Waterbase UWWTD', url: 'https://www.eea.europa.eu/en/datahub/datahubitem-view/21874828-fa7a-4e7e-8a0a-52ec7d92f99f' },
  { id: 'beach', label: 'Rifiuti spiaggiati', subtitle: 'Monitoraggio dei rifiuti',
    description: 'Ultimo rilievo per spiaggia nelle campagne integrate: raccolta mediterranea EMODnet e monitoraggi regionali ARPA pubblicati da ISPRA. Anni e coperture possono differire; i filtri permettono di selezionare fonte, regione e anno.',
    note: 'Il filtro bottiglie include solo categorie specifiche: esclude tappi e categorie miste. Zero significa conteggio nullo; un dato mancante resta non disponibile.',
    source: 'EMODnet · ISPRA / ARPA', url: 'https://strategiamarina.isprambiente.it/sic-sistema-informativo-centralizzato/' },
  { id: 'seafloor', label: 'Rifiuti sul fondale', subtitle: 'Rilievi sul campo · EMODnet',
    description: 'Ogni punto indica l’inizio di una trainata o di un rilievo in immersione. Di default è visibile l’anno più recente. Lo storico include l’ultima annualità per Paese, ente e attrezzo fra i dati pubblici disponibili.',
    note: 'La densità è il numero totale di oggetti diviso per la superficie campionata, stimata moltiplicando la distanza percorsa per l’apertura della rete. I colori sono classi descrittive. I metodi di raccolta influenzano il risultato. Una rete raccolta durante un rilievo non indica una rete ancora presente.',
    source: 'EMODnet Chemistry · OGS', url: 'https://doi.org/10.13120/daf1f1d1-2346-485a-8ecd-5d923cb71400' },
  { id: 'turbidity', label: 'Torbidità', subtitle: 'Satellite · dettaglio a 100 m',
    description: 'Stima della torbidità dell’acqua nella fascia di circa 20 km dalla costa. La scala mostra la diffusione della luce associata alle particelle presenti in acqua.',
    note: 'Una torbidità elevata può avere cause naturali o antropiche. Il colore non identifica scarichi, plastica o batteri. Le aree trasparenti non hanno una stima valida per il periodo selezionato.',
    source: 'Copernicus Marine · Sentinel-2', url: satelliteProductUrl('turbidity', false) },
  { id: 'suspended-matter', label: 'Materiale sospeso', subtitle: 'Satellite · bacino e costa',
    description: 'Concentrazione stimata di particelle in sospensione, tra cui sedimenti e materia organica. Un grammo per metro cubo equivale a un milligrammo per litro.',
    note: 'Dove disponibile, il dato Sentinel-2 a 100 m ha la precedenza nella fascia costiera di circa 20 km. GlobColour a 4 km copre il resto del bacino e colma i vuoti. Le differenze di risoluzione e di metodo possono rendere visibili i passaggi tra prodotti. La misura non identifica la fonte delle particelle.',
    source: 'Copernicus Marine', url: satelliteProductUrl('basin-suspended-matter', false) },
  { id: 'secchi', label: 'Trasparenza (Secchi)', subtitle: 'Satellite · profondità di Secchi',
    description: 'Profondità stimata in metri alla quale un disco bianco immerso in acqua smetterebbe di essere visibile dalla superficie. Valori più alti indicano acqua più trasparente.',
    note: 'Copernicus GlobColour stima la profondità di Secchi da osservazioni satellitari. La stima può differire da una misura sul posto e non indica la profondità del fondale.',
    source: 'Copernicus Marine · GlobColour', url: satelliteProductUrl('secchi', false) },
  { id: 'kd490', label: 'Luce (KD490)', subtitle: 'Satellite · attenuazione della luce a 490 nm',
    description: 'Il coefficiente KD490 indica quanto rapidamente la luce blu-verde diminuisce con la profondità. Più è alto, meno la luce penetra in mare.',
    note: 'Si esprime in metri inversi (m⁻¹). Riguarda la luce a 490 nanometri e ha una scala distinta sia dalla profondità di Secchi sia dalla torbidità in FNU.',
    source: 'Copernicus Marine · Mediterraneo', url: satelliteProductUrl('kd490', false) },
  { id: 'chlorophyll', label: 'Clorofilla', subtitle: 'Osservazioni satellitari',
    description: 'La clorofilla superficiale indica la presenza di fitoplancton. Il prodotto del bacino ha una risoluzione di circa 1 km, quello costiero di 100 m. A parità di data o di mese, il dettaglio costiero ha priorità. La scala di colori è la stessa.',
    note: 'Le aree trasparenti possono essere prive di osservazioni valide, anche per nuvole. La clorofilla non identifica specie tossiche e non determina la balneabilità.',
    source: 'Copernicus Marine', url: 'https://data.marine.copernicus.eu/product/OCEANCOLOUR_MED_BGC_L3_NRT_009_141/description' },
];

export function displayDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return date;
  const value = new Date(date.slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(value.getTime()) ? 'Data non disponibile' : new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(value);
}

export const FLOOR_DENSITY = [
  { label: '0', color: '#64748b' }, { label: '>0 e <100', color: '#087d8b' },
  { label: '100–<500', color: '#e69520' }, { label: '≥500', color: '#b5285a' },
  { label: 'Non stimata', color: '#7054a0' },
] as const;

export function floorColor(value: number | null | undefined) {
  return FLOOR_DENSITY[value == null ? 4 : value === 0 ? 0 : value < 100 ? 1 : value < 500 ? 2 : 3].color;
}

export function seafloorScopes(features: ObservationFeature[]) {
  if (!features.length) return [];
  const countries = new Intl.DisplayNames('it', { type: 'region' });
  const group = (key: string, name: string, items: ObservationFeature[]) => {
    const years = [...new Set(items.map(f => f.properties.observedAt.slice(0, 4)))].sort().reverse();
    const period = years.length === 1 ? years[0] : `${years.at(-1)}–${years[0]}`;
    return { key, label: `${name} · ${period} (${items.length})`, years, items };
  };
  const all = group('all', 'Tutti i rilievi', features);
  const latest = group('latest', 'Ultima campagna', features.filter(f => f.properties.observedAt.startsWith(all.years[0])));
  const codes = [...new Set(features.map(f => f.properties.country).filter((code): code is string => !!code))];
  return [latest, all, ...codes.map(code => group(code, countries.of(code) ?? code, features.filter(f => f.properties.country === code)))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'))];
}

export function filterObservations(features: ObservationFeature[], filters: { bottles: boolean; substance: string; matrix: string; region?: string; provider?: string; year?: string; category?: string; depth?: string }) {
  return features.filter(f => (!filters.bottles || typeof f.properties.bottles === 'number')
    && (!filters.category || f.properties.measurements.some(m => m.category === filters.category && m.value > 0))
    && (!filters.depth || (f.properties.depth != null && (filters.depth === 'shallow' ? f.properties.depth < 50
      : filters.depth === 'shelf' ? f.properties.depth >= 50 && f.properties.depth < 200 : f.properties.depth >= 200)))
    && (!filters.substance || f.properties.substance === filters.substance)
    && (!filters.matrix || f.properties.matrix === filters.matrix)
    && (!filters.region || f.properties.region === filters.region)
    && (!filters.provider || f.properties.provider === filters.provider)
    && (!filters.year || f.properties.observedAt.startsWith(filters.year)));
}

export function surveyForTheme(theme: ThemeId, fieldMeasurements: boolean): SurveyId | null {
  if (fieldMeasurements && (theme === 'turbidity' || theme === 'suspended-matter')) return `${theme}-samples`;
  return isSatelliteTheme(theme) ? null : theme;
}

export function isSatelliteRecent(date: string, now = Date.now()) {
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && timestamp <= now && timestamp >= now - 7 * 86400000;
}

export function isCompletedSatelliteMonth(date: string, now = Date.now()) {
  const time = Date.parse(date);
  const today = new Date(now);
  const year = today.getUTCFullYear(), month = today.getUTCMonth();
  return Number.isFinite(time) && new Date(time).toISOString().endsWith('-01T00:00:00.000Z')
    && time >= Date.UTC(year, month - MONTH_COUNT, 1) && time < Date.UTC(year, month, 1);
}

export function periodLabel(date: string, period: SatellitePeriod) {
  if (period === 'day') return displayDate(date);
  if (period === 'month') return new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date));
  return `${displayDate(new Date(Date.parse(date) - 6 * DAY_MS).toISOString())} – ${displayDate(date)}`;
}

export function satelliteTileUrl(layer: string, date: string, style: string = SATELLITES.chlorophyll.style, doubleSize = false) {
  const query = new URLSearchParams({ service: 'WMTS', version: '1.0.0', request: 'GetTile', layer,
    tilematrixset: doubleSize ? 'EPSG:3857@2x' : 'EPSG:3857', time: date, style, format: 'image/png' });
  return `https://wmts.marine.copernicus.eu/teroWmts?${query}&tilematrix={z}&tilerow={y}&tilecol={x}`;
}

/** Weekly windows end on the latest published day and never overlap. */
export function satelliteView(theme: ThemeId, data: Partial<Record<SatelliteId, SatelliteData>>, requestedDate: string, period: SatellitePeriod = 'day') {
  const ids = satelliteSources(theme);
  const datesFor = (id: SatelliteId) => {
    const item = data[id];
    if (!item || item.layer !== satelliteLayer(id, period === 'month')) return [];
    return period === 'week' ? item.history ?? item.dates : item.dates;
  };
  const available = [...new Set(ids.flatMap(datesFor))].sort().reverse();
  const withinWeek = (day: string, end: string) => {
    const delta = Date.parse(end) - Date.parse(day);
    return delta >= 0 && delta < 7 * DAY_MS;
  };
  const dates = period === 'week' && available.length
    ? Array.from({ length: WEEK_COUNT }, (_, i) => new Date(Date.parse(available[0]) - i * 7 * DAY_MS).toISOString())
      .filter(end => available.some(day => withinWeek(day, end)))
    : available;
  const preferCommon = period === 'day' || (theme === 'suspended-matter' && period === 'month');
  const commonDate = preferCommon && ids.length > 1 ? dates.find(d => ids.every(id => datesFor(id).includes(d))) : undefined;
  const date = dates.includes(requestedDate) ? requestedDate : commonDate ?? dates[0];
  const rasters = ids.flatMap(id => {
    const item = data[id];
    const days = datesFor(id).filter(day => period === 'week' ? withinWeek(day, date) : day === date);
    return item && days.length ? [{ id, layer: item.layer, dates: days, style: SATELLITES[id].style }] : [];
  });
  return { dates, date, rasters };
}
