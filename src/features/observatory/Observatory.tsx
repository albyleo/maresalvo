'use client';

import { InfoDisclosure } from '@/components/ui/InfoDisclosure';
import { MapCredits } from '@/components/map/MapCredits';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LocateFixed, RefreshCw, X, SlidersHorizontal, ChevronDown } from 'lucide-react';
import { ProtectedAreaDetails } from './ProtectedAreaDetails';
import type { ProtectedAreaSelection } from './protected-areas';
import type { Basemap } from './basemap';
import { MARKERS, markerInk, PIN } from './markers';
import { displayDate, periodLabel, satelliteLayer, satelliteProductUrl, satelliteSources, satelliteView, surveyForTheme, filterObservations, isCompletedSatelliteMonth,
  isSatelliteRecent, isSatelliteTheme, seafloorScopes, FLOOR_DENSITY, SATELLITES, THEMES, type ObservationFeature, type SatellitePeriod, type SatelliteId,
  type SatelliteData, type SurveyData, type SurveyManifest, type ThemeId } from './data';

const Map = dynamic(() => import('./ObservatoryMap'), { ssr: false,
  loading: () => <div className="observatory-map flex items-center justify-center text-sky-100/70">Caricamento mappa…</div> });
const NO_FEATURES: ObservationFeature[] = [];
const numberFormat = new Intl.NumberFormat('it-IT', { maximumSignificantDigits: 6 });
const PERIODS = { day: 'Giorno', week: '7 giorni', month: 'Mese' } as const;
const DEPTH_LABELS: Record<string, string> = { shallow: 'Meno di 50 m', shelf: 'Da 50 a meno di 200 m', deep: 'Da 200 m' };
const PERIOD_DESCRIPTIONS = { day: 'Osservazione giornaliera', week: 'Ultimo dato per punto', month: 'Media mensile Copernicus' };

function MarkerKey({ id, color }: { id: keyof typeof MARKERS; color?: string }) {
  const marker = MARKERS[id];
  return <svg aria-hidden="true" viewBox="0 0 30 34" width={color ? 20 : 26} className="shrink-0" strokeLinecap="round" strokeLinejoin="round">
    <path d={PIN} fill={color ?? marker.color} stroke="white" strokeWidth="2"/>
    <path d={marker.path} transform="translate(5 4) scale(.83333)" fill="none" stroke={markerInk(color ?? marker.color)} strokeWidth="2.3"/>
  </svg>;
}

export function Observatory({ manifest }: { manifest: SurveyManifest }) {
  const [theme, setTheme] = useState<ThemeId>(THEMES[0].id);
  const [survey, setSurvey] = useState<{ id: ThemeId; data: SurveyData } | null>(null);
  const [surveyError, setSurveyError] = useState<{ id: ThemeId; message: string } | null>(null);
  const [satelliteResult, setSatellite] = useState<Partial<Record<SatelliteId, SatelliteData>>>({});
  const [satelliteFailure, setSatelliteError] = useState<{ id: ThemeId; monthly: boolean; message: string } | null>(null);
  const [period, setPeriod] = useState<SatellitePeriod>('week');
  const monthly = period === 'month';
  const [date, setDate] = useState('');
  const [bottles, setBottles] = useState(false);
  const [substance, setSubstance] = useState('');
  const [matrix, setMatrix] = useState('');
  const [region, setRegion] = useState('');
  const [provider, setProvider] = useState('');
  const [year, setYear] = useState('');
  const [floorScope, setFloorScope] = useState('latest');
  const [category, setCategory] = useState('');
  const [depth, setDepth] = useState('');
  const [fieldMeasurements, setFieldMeasurements] = useState(false);
  const [visibleRows, setVisibleRows] = useState(100);
  const [selection, setSelection] = useState<ObservationFeature[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [basemap, setBasemap] = useState<Basemap>('marine');
  const onLandError = useCallback(() => setBasemap('fallback'), []);
  const [showProtected, setShowProtected] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [protectedOpacity, setProtectedOpacity] = useState(0.2);
  const [protectedSelection, setProtectedSelection] = useState<ProtectedAreaSelection | null>(null);
  const [protectedError, setProtectedError] = useState('');
  const [dismissProtectedKey, setDismissProtectedKey] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const protectedLayers = useMemo(() => ({ enabled: showProtected, zones: showZones, opacity: protectedOpacity }), [showProtected, showZones, protectedOpacity]);
  const definition = THEMES.find(t => t.id === theme)!;
  const surveyId = surveyForTheme(theme, fieldMeasurements);
  const satelliteTheme = surveyId === null;
  const sources = satelliteTheme ? satelliteSources(theme) : [];
  const hasFieldData = theme === 'turbidity' || theme === 'suspended-matter';
  const config = isSatelliteTheme(theme) ? SATELLITES[theme] : null;
  const satelliteError = satelliteFailure?.id === theme && satelliteFailure.monthly === monthly ? satelliteFailure.message : '';
  const meta = surveyId ? manifest[surveyId] : null;
  const dataset = survey?.id === surveyId ? survey.data : null;

  useEffect(() => {
    if (!surveyId) return;
    const controller = new AbortController();
    fetch(`/data/observatory/${surveyId}.json`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Dati non disponibili. Riprova tra poco.');
      const data: SurveyData = await response.json();
      if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.metadata?.year) throw new Error('La raccolta non è leggibile.');
      if (!controller.signal.aborted) { setSurvey({ id: surveyId, data }); setSurveyError(null); }
    }).catch(error => { if (!controller.signal.aborted) setSurveyError({ id: surveyId, message: error.message }); });
    return () => controller.abort();
  }, [surveyId, attempt]);

  useEffect(() => {
    if (!satelliteTheme || !isSatelliteTheme(theme)) return;
    const controller = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      const ids = satelliteSources(theme);
      const results = await Promise.allSettled(ids.map(async id => {
        const response = await fetch(`/api/osservatorio/satellite?v=4&theme=${encodeURIComponent(id)}&period=${monthly ? 'month' : 'day'}`, { signal: controller.signal });
        const data: SatelliteData & { error?: string } = await response.json();
        const expected = SATELLITES[id];
        const [min, max] = expected.style.split('range:')[1].split('/').map(Number);
        const validDate = monthly ? isCompletedSatelliteMonth(data.observedAt) : isSatelliteRecent(data.observedAt);
        if (!response.ok || !data.legend || data.legend.min !== min || data.legend.max !== max || data.id !== id || data.unit !== expected.unit
          || data.layer !== satelliteLayer(id, monthly) || !validDate || !data.dates?.length) throw new Error(data.error || 'Periodo satellitare non verificabile.');
        return data;
      }));
      pending = false;
      if (controller.signal.aborted) return;
      const available: Partial<Record<SatelliteId, SatelliteData>> = {};
      for (const result of results) if (result.status === 'fulfilled') available[result.value.id] = result.value;
      setSatellite(available);
      setSatelliteError(Object.keys(available).length ? null : { id: theme, monthly, message: monthly
        ? 'Medie mensili non disponibili. Riprova o scegli un altro periodo.'
        : 'Nessuna osservazione satellitare recente verificabile. Riprova o consulta la fonte ufficiale.' });
    };
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 300000);
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [theme, satelliteTheme, monthly, attempt]);

  const scopes = useMemo(() => theme === 'seafloor' && dataset ? seafloorScopes(dataset.features) : [], [dataset, theme]);
  const scope = scopes.find(item => item.key === floorScope);
  const years = scope?.years ?? meta?.years ?? [];
  const categories = useMemo(() => [...new Set(scope?.items.flatMap(f => f.properties.measurements
    .map(m => m.category).filter((value): value is string => !!value)))].sort((a, b) => a.localeCompare(b, 'it')), [scope]);
  const features = useMemo(() => dataset ? filterObservations(scope?.items ?? dataset.features, {
    bottles: theme === 'beach' && bottles, substance: theme === 'chemicals' ? substance : '', matrix: theme === 'chemicals' ? matrix : '',
    region, provider, year, category, depth,
  }) : NO_FEATURES, [dataset, scope, theme, bottles, substance, matrix, region, provider, year, category, depth]);
  const substances = useMemo(() => [...new Set(dataset?.features.map(f => f.properties.substance).filter((s): s is string => !!s))].sort(), [dataset]);
  const regions = useMemo(() => [...new Set(dataset?.features.map(f => f.properties.region).filter((s): s is string => !!s))].sort(), [dataset]);
  const providers = useMemo(() => [...new Set(dataset?.features.map(f => f.properties.provider).filter((s): s is string => !!s))].sort(), [dataset]);
  const { dates: availableDates, date: satelliteDate, rasters: raster } = useMemo(
    () => satelliteView(satelliteTheme ? theme : 'beach', satelliteResult, date, period), [theme, satelliteTheme, satelliteResult, date, period]);
  const satellite = raster.length ? satelliteResult[raster[0].id] : undefined;
  const satelliteSource = sources.length ? satelliteProductUrl(satellite?.id ?? sources[0], monthly) : definition.url;
  const satelliteResolution = raster.map(item => SATELLITES[item.id].resolution).join(' + ');
  const subtitle = fieldMeasurements ? 'Misure sul campo · ARPA regionali'
    : sources.length > 1 && raster.length === 1
      ? raster[0].id === sources[0] ? 'Satellite · solo dato di bacino' : 'Satellite · solo fascia costiera'
      : definition.subtitle;
  const selected = selection.find(f => f.id === selectedId) ?? selection[0];
  const error = satelliteTheme ? satelliteError : surveyError?.id === surveyId ? surveyError.message : '';
  const loading = !error && (satelliteTheme ? !satellite : !dataset);
  const select = useCallback((items: ObservationFeature[]) => { setSelection(items); setSelectedId(items[0].id); setProtectedSelection(null); setDismissProtectedKey(k => k + 1); }, []);
  const selectProtected = useCallback((item: ProtectedAreaSelection | null) => { setProtectedSelection(item); setSelection([]); setSelectedId(''); }, []);
  const closeProtected = () => { setProtectedSelection(null); setDismissProtectedKey(k => k + 1); };
  const clearSelection = () => { setSelection([]); setSelectedId(''); };
  const resetFilters = () => { setRegion(''); setProvider(''); setYear(''); setSubstance(''); setMatrix(''); setCategory(''); setDepth(''); setVisibleRows(100); clearSelection(); };
  const choose = (id: ThemeId) => { setTheme(id); setFloorScope('latest'); setFieldMeasurements(false); setDate(''); resetFilters(); setSurveyError(null); setMapStatus('loading'); };

  return <>
    <label className="observatory-theme-select">Esplora un tema<select value={theme} onChange={event => choose(event.target.value as ThemeId)}>{THEMES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <nav aria-label="Temi dell’osservatorio" className="observatory-themes">
      {THEMES.map(item => <button key={item.id} type="button" aria-pressed={theme === item.id} onClick={() => choose(item.id)}>{item.label}</button>)}
    </nav>

    <section aria-label={definition.label} className="observatory-workspace">
      <div className="observatory-map-column">
        <div className="observatory-map-heading">
          <div><p className="text-sm text-sky-100/60">{subtitle}</p><h2 className="mt-1 text-2xl text-white">{definition.label}</h2></div>
          {satelliteTheme ? <div className="observatory-period-options" role="group" aria-label="Intervallo satellitare">
            {(Object.keys(PERIODS) as SatellitePeriod[]).map(id => <button key={id} type="button" aria-pressed={period === id}
              onClick={() => { if (id !== period) { setPeriod(id); setDate(''); } }}>{PERIODS[id]}</button>)}
          </div> : scope ? <div className="observatory-period floor-scope">
            <label>Campagna e Paese<select value={floorScope} onChange={event => {
              setFloorScope(event.target.value); resetFilters(); closeProtected();
            }}>
              {scopes.slice(0, 2).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
              <optgroup label="Ultimi rilievi per Paese">{scopes.slice(2).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</optgroup>
            </select></label>
          </div> : <div className="text-right text-sm"><span className="block text-sky-100/60">Campagna disponibile</span>
            <strong className="font-medium text-white">{meta?.year}</strong></div>}
        </div>
        {satelliteTheme && <div className="observatory-period">
          <span>{theme === 'suspended-matter' && period === 'week' && raster.length > 1 ? 'Priorità al dettaglio costiero' : PERIOD_DESCRIPTIONS[period]}</span>
          {satelliteDate && <label><span className="sr-only">Seleziona {period === 'day' ? 'il giorno' : monthly ? 'il mese' : 'la settimana'}</span>
            <select value={satelliteDate} onChange={event => setDate(event.target.value)}>
              {availableDates.map(d => <option key={d} value={d}>{periodLabel(d, period)}</option>)}
            </select>
          </label>}
        </div>}
        <div className="observatory-map-stage">
          <Map key={attempt} features={features} surveyId={surveyId} floorScope={scope?.key} satellite={raster} basemap={basemap} onLandError={onLandError} onSelect={select} onStatus={setMapStatus} resetKey={resetKey} protectedLayers={protectedLayers} onProtectedSelect={selectProtected} onProtectedError={setProtectedError} dismissProtectedKey={dismissProtectedKey}/>
          <div className="observatory-basemap" role="group" aria-label="Carta di base">
            <button type="button" aria-pressed={basemap !== 'land'} onClick={() => setBasemap('marine')}>Mare</button>
            <button type="button" aria-pressed={basemap === 'land'} onClick={() => setBasemap('land')} title="Carta terrestre con nomi delle città">Terra</button>
          </div>
          {(basemap === 'land' || (satelliteTheme && satelliteDate)) && mapStatus === 'loading' && <div role="status" className="observatory-period-loading">Caricamento mappa…</div>}
          <button type="button" className="observatory-map-reset" aria-label="Inquadra il Mediterraneo" title="Inquadra il Mediterraneo" onClick={() => setResetKey(k => k + 1)}><LocateFixed size={20}/></button>
        </div>
        <MapCredits terrestrial={basemap === 'land'}/>
        {basemap === 'fallback' && <div role="status" className="observatory-map-message">Carta terrestre non disponibile. È attiva la carta marina. <button type="button" className="underline" onClick={() => setBasemap('land')}>Riprova</button></div>}
          {(loading || error || mapStatus === 'error') && <div className="observatory-map-message" role="status">
            {loading ? 'Caricamento delle osservazioni…' : error || (satelliteTheme ? 'Mappa incompleta. Alcune tessere non sono state caricate.' : 'Alcuni livelli cartografici non sono disponibili. Le schede dei dati restano consultabili.')}
            {!loading && <button type="button" onClick={() => { setSurveyError(null); setSatelliteError(null); setAttempt(n => n + 1); setResetKey(n => n + 1); }} className="mt-3 flex items-center gap-2 underline underline-offset-4"><RefreshCw size={16}/>Riprova</button>}
          </div>}
          {!loading && !error && !satelliteTheme && !features.length && <div className="observatory-map-message" role="status">Nessuna osservazione con questi filtri. {scope && <button type="button" className="underline" onClick={resetFilters}>Azzera filtri</button>}</div>}
        {scope && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 text-xs text-sky-100">
          <strong className="font-medium">Totale · oggetti/km²</strong>
          {FLOOR_DENSITY.map(bin => <span className="flex items-center gap-1.5" key={bin.label}>
            <MarkerKey id="seafloor" color={bin.color}/>{bin.label}
          </span>)}
        </div>}
        <div className="observatory-map-caption">
          <span>{satelliteTheme ? [definition.label, config?.unit, satelliteResolution].filter(Boolean).join(' · ')
            : scope ? [features.length === 1 ? '1 rilievo' : `${features.length} rilievi`, year, category, DEPTH_LABELS[depth]].filter(Boolean).join(' · ')
            : `${features.length} osservazioni visualizzate`}{surveyId && ' · seleziona un simbolo'}</span>
          <a href={fieldMeasurements ? '#fonti-campionamenti' : satelliteSource} target={fieldMeasurements ? undefined : '_blank'} rel="noreferrer">{fieldMeasurements ? 'Fonti ARPA e copertura' : definition.source}</a>
        </div>
        {protectedSelection && <button type="button" className="mb-4 text-sm text-sky-200 underline" onClick={() => document.querySelector('.observatory-detail')?.scrollIntoView({ block: 'start', behavior: 'instant' })}>Vedi dettagli dell’area selezionata →</button>}
        {selected && <button type="button" className="mb-4 text-sm text-sky-200 underline" onClick={() => document.querySelector('.observatory-detail')?.scrollIntoView({ block: 'start', behavior: 'instant' })}>Vedi il campionamento selezionato →</button>}
        <div className="observatory-amp-controls flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-white/15 py-3">
          <button type="button" aria-pressed={showProtected} onClick={() => { setShowProtected(value => !value); closeProtected(); }} className={`min-h-11 border px-4 py-2 text-sm ${showProtected ? 'border-sky-200 bg-sky-200/10 text-sky-100' : 'border-white/25 text-white/75'}`}>Aree marine protette</button>
          {showProtected && <>
            <label className="flex min-h-11 items-center gap-2 text-sm text-sky-100"><input type="checkbox" checked={showZones} onChange={e => { setShowZones(e.target.checked); closeProtected(); }} className="h-4 w-4 accent-sky-200"/>Zonazioni</label>
            <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm text-sky-100">Opacità AMP <input type="range" aria-label="Opacità delle aree marine protette" min="0" max="60" step="5" value={Math.round(protectedOpacity * 100)} onChange={e => setProtectedOpacity(Number(e.target.value) / 100)} className="w-28 accent-sky-200"/><span className="w-9 tabular-nums">{Math.round(protectedOpacity * 100)}%</span></label>
          </>}
        </div>
        {showProtected && protectedError && <div role="status" className="mb-3 text-sm text-amber-200">{protectedError} <button type="button" className="underline" onClick={() => { setProtectedError(''); closeProtected(); setAttempt(k => k + 1); }}>Riprova AMP</button></div>}
      </div>

      <aside className="observatory-sidebar" aria-label="Dati e dettagli">
        {(!satelliteTheme || hasFieldData) && <div className="observatory-filter-panel">
        <button type="button" className="observatory-filter-toggle" aria-expanded={filtersOpen} aria-controls="observatory-filters" onClick={() => setFiltersOpen(open => !open)}><SlidersHorizontal size={18}/>Filtri<ChevronDown size={18} className={filtersOpen ? 'rotate-180' : ''}/></button>
        <div id="observatory-filters" className="observatory-filters" data-mobile-open={filtersOpen}>
          {loading && <p role="status" className="text-sm text-sky-100/70">Caricamento dei filtri disponibili…</p>}
          {hasFieldData && <label>Tipo di osservazione<select value={fieldMeasurements ? 'samples' : 'satellite'} onChange={e => { setFieldMeasurements(e.target.value === 'samples'); resetFilters(); setSurveyError(null); }}><option value="satellite">Satellite · Copernicus</option><option value="samples">Misure sul campo · ARPA regionali</option></select></label>}
          {!satelliteTheme && dataset && <>
            {providers.length > 1 && <label>Fonte<select value={provider} onChange={e => { setProvider(e.target.value); clearSelection(); }}><option value="">Tutte le fonti</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label>}
            {regions.length > 0 && <label>Regione italiana<select value={region} onChange={e => { setRegion(e.target.value); clearSelection(); }}><option value="">{fieldMeasurements ? 'Tutte le regioni disponibili' : 'Tutto il Mediterraneo'}</option>{regions.map(r => <option key={r}>{r}</option>)}</select></label>}
            {years.length > 1 && <label>Anno della campagna<select value={year} onChange={e => { setYear(e.target.value); clearSelection(); }}><option value="">{scope ? 'Tutte le annualità disponibili' : 'Ultime campagne per fonte'}</option>{years.map(y => <option key={y}>{y}</option>)}</select></label>}
            {scope && <>
              <label>Rilievi con presenza di<select value={category} onChange={e => { setCategory(e.target.value); clearSelection(); }}>
                <option value="">Tutti i rilievi, inclusi gli zeri</option>{categories.map(c => <option key={c}>{c}</option>)}
              </select></label>
              <label>Profondità<select value={depth} onChange={e => { setDepth(e.target.value); clearSelection(); }}>
                <option value="">Tutte le profondità</option>{Object.entries(DEPTH_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
              {(year || category || depth) && <button type="button" className="text-left text-sm text-sky-200 underline" onClick={resetFilters}>Azzera filtri</button>}
            </>}
          </>}
          {theme === 'beach' && <label>Tipologia<select value={bottles ? 'bottles' : 'all'} onChange={e => { setBottles(e.target.value === 'bottles'); clearSelection(); }}><option value="all">Tutti i rifiuti censiti</option><option value="bottles">Bottiglie · categorie specifiche</option></select></label>}
          {theme === 'chemicals' && <><label>Sostanza<select value={substance} onChange={e => { setSubstance(e.target.value); clearSelection(); }}><option value="">Tutte le sostanze</option>{substances.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Matrice<select value={matrix} onChange={e => { setMatrix(e.target.value); clearSelection(); }}><option value="">Tutte le matrici</option><option value="acqua">Acqua</option><option value="sedimento">Sedimento</option><option value="organismi">Organismi</option></select></label></>}
        </div>
        </div>}
        <div className="observatory-detail" tabIndex={-1}>
        {showProtected && protectedSelection && <ProtectedAreaDetails selection={protectedSelection} onClose={closeProtected}/>}
        {sources.length > 1 && satelliteDate && <div className="mb-5 space-y-2 text-xs text-sky-100/75" aria-live="polite">
          {sources.map((id, index) => {
            const source = raster.find(item => item.id === id);
            return <p key={id}>{index === 0 ? `Bacino · ${SATELLITES[id].resolution}` : 'Costa · 100 m'} · {source
              ? period === 'week' ? `${source.dates.length}/7 date pubblicate` : periodLabel(satelliteDate, period) : 'non disponibile nel periodo'}</p>;
          })}
        </div>}
        {selected ? <div className="observatory-selection" aria-live="polite">
          <div className="flex items-start justify-between gap-3"><h3 className="text-xl text-white">{selected.properties.title}</h3><button type="button" onClick={clearSelection} aria-label="Chiudi dettagli" className="p-2"><X size={20}/></button></div>
          {selection.length > 1 && <label className="mt-3 block text-sm">{selection.length} osservazioni nel gruppo<select value={selected.id} onChange={e => setSelectedId(e.target.value)}>{selection.map((f, i) => <option key={f.id} value={f.id}>{displayDate(f.properties.observedAt)} · {f.properties.measurements[0]?.name ?? f.properties.title} · {i + 1}</option>)}</select></label>}
          <p className="mt-3 text-sm text-[var(--color-aqua)]">{displayDate(selected.properties.observedAt)} · {selected.properties.method}</p>
          <InfoDisclosure key={selected.id} label="Info sull’osservazione"><p>{selected.properties.details}</p></InfoDisclosure>
          <div className="observatory-measurements">{selected.properties.measurements.filter(m => !bottles || theme !== 'beach' || m.name.startsWith('Bottiglie')).map((m, i) => <div key={i}>
            <p className={m.category && m.category === category ? 'text-sm font-bold text-sky-200' : 'text-sm text-sky-100/80'}>{m.name}{m.code && ` · ${m.code}`}</p><p className="mt-1 text-xl text-white">{m.qualifier}{numberFormat.format(m.value)} <span className="text-sm text-sky-100/60">{m.unit}</span></p>
            {m.definition && <details className="mt-2 text-xs text-sky-100/60"><summary>Definizione della misura</summary><p className="mt-2">{m.definition}</p></details>}
          </div>)}</div>
          <p className="mt-4 text-xs text-sky-100/60">{selected.properties.originator}</p>
          <a className="mt-3 inline-block text-sm underline underline-offset-4" href={selected.properties.sourceUrl} target="_blank" rel="noreferrer">Consulta la raccolta originale</a>
        </div> : <div className="observatory-explanation">

          {satelliteTheme && satellite && config && <div className="mt-5"><p className="mb-2 text-sm text-sky-100/70">Scala logaritmica · {config.unit} · {config.range}</p>
            {satellite.legend && <div role="img" aria-label={`Scala ${definition.label}: ${config.range} ${config.unit}`}>
              <div className="h-4 w-full border border-white/20" style={{ background: `linear-gradient(to right, ${satellite.legend.colors.join(',')})` }}/>
              <div className="mt-2 flex justify-between text-sm tabular-nums text-sky-100/80">{[satellite.legend.min, Math.sqrt(satellite.legend.min * satellite.legend.max), satellite.legend.max].map(value => <span key={value}>{new Intl.NumberFormat('it-IT', { maximumSignificantDigits: 3 }).format(value)}</span>)}</div>
              {(theme === 'secchi' || theme === 'kd490') && <div className="mt-1 flex justify-between text-xs text-sky-100/75">
                <span>{theme === 'secchi' ? 'Meno trasparente' : 'Più luce in profondità'}</span>
                <span>{theme === 'secchi' ? 'Più trasparente' : 'Meno luce in profondità'}</span>
              </div>}
            </div>}
            </div>}
          {surveyId && <div className="mb-4 flex items-center gap-3 text-sm text-sky-100/80">
            <MarkerKey id={surveyId}/>
            <div><p className="text-white">{MARKERS[surveyId].label}</p>
              <p className="mt-1 text-xs">Il rombo indica la posizione del rilievo. Il numero indica quante osservazioni sono raggruppate.</p></div>
          </div>}
        </div>}
        <InfoDisclosure key={`${theme}-${fieldMeasurements}`} label="Info sul livello">{fieldMeasurements ? <><p>Ultima campagna integrata per ciascuna fonte regionale. I punti indicano prelievi o misure con sonda, con date indipendenti dal satellite. La copertura italiana è ancora parziale.</p><p>{theme === 'turbidity' ? 'Veneto e Campania: misura più vicina alla superficie entro 1 m, in FTU. Lazio: punti di prelievo superficiali in NTU. Le unità originali non sono convertite né equiparate alle FNU satellitari.' : 'Solidi sospesi in mg/L misurati su campioni d’acqua. Le schede indicano le profondità dove disponibili. Toscana e Abruzzo: dati estratti dai rapporti 2024 e verificati sulle tabelle originali, con revisione richiesta per le nuove edizioni.'} Nessuna interpolazione o soglia di rischio.</p></> : <><p>{definition.description}</p><p>{definition.note}</p></>}
          {scope && <p>Il filtro per tipo seleziona i rilievi in cui compare almeno un oggetto della categoria. Il colore indica sempre la densità complessiva. I rilievi in immersione restano separati dalle stime per km². <a className="underline" href="https://podaci.ribarstvo.hr/wp-content/uploads/2025/03/Medits_Handbook_2017_version_9.pdf#page=100" target="_blank" rel="noreferrer">Codici MEDITS</a> · <a className="underline" href="https://publications.jrc.ec.europa.eu/repository/bitstream/JRC104308/lbna28317enn.pdf#page=87" target="_blank" rel="noreferrer">Codici TSG-ML</a></p>}
          {sources.length > 1 && <div className="flex flex-wrap gap-x-4">
            {sources.map((id, index) => <a key={id} className="underline" href={satelliteProductUrl(id, monthly)} target="_blank" rel="noreferrer">{index === 0 ? 'Fonte del bacino' : 'Fonte costiera'}</a>)}
          </div>}
          {satelliteTheme && <>
            {period === 'week' && <p>{theme === 'suspended-matter'
              ? 'Per ogni punto scegliamo il dato costiero valido più recente dei sette giorni. Se manca, usiamo il dato di bacino più recente nello stesso intervallo.'
              : 'Per ciascun punto mostriamo il dato valido più recente nei sette giorni indicati. I giorni precedenti riempiono solo i vuoti.'} I colori non si sommano e punti vicini possono riferirsi a giorni diversi.</p>}
            {monthly && <p>Media mensile calcolata da Copernicus sulle osservazioni disponibili. Il numero di osservazioni valide può variare da punto a punto.</p>}
            <p>I valori oltre gli estremi usano il colore limite. La scala non indica soglie di rischio.</p>
          </>}
        </InfoDisclosure>
        </div>
      </aside>
    </section>

    {dataset && <details className="observatory-data-list"><summary>Esplora le osservazioni anche senza mappa ({features.length})</summary>
      <div className="observatory-table-scroll"><table><thead><tr><th>Luogo / stazione</th><th>Data</th><th>Misura</th><th>Valore</th><th>Dettagli</th></tr></thead><tbody>{features.slice(0, visibleRows).map(f => {
        const measurement = theme === 'beach' && bottles ? f.properties.measurements.find(m => m.name.startsWith('Bottiglie')) : f.properties.measurements[0];
        return <tr key={f.id}><td data-label="Luogo / stazione">{f.properties.title}</td><td data-label="Data">{displayDate(f.properties.observedAt)}</td><td data-label="Misura">{measurement?.name ?? 'Infrastruttura censita'}</td>
          <td data-label="Valore">{measurement ? `${measurement.qualifier ?? ''}${numberFormat.format(measurement.value)} ${measurement.unit}` : '—'}</td>
          <td data-label="Dettagli"><button type="button" onClick={() => { select([f]); document.querySelector('.observatory-detail')?.scrollIntoView({ block: 'start', behavior: 'instant' }); }}>Apri<span className="sr-only"> {f.properties.title} del {displayDate(f.properties.observedAt)}</span></button></td></tr>;
      })}</tbody></table></div>
      {features.length > visibleRows && <button type="button" onClick={() => setVisibleRows(n => n + 100)} className="mt-4 underline underline-offset-4">Mostra altre osservazioni ({visibleRows} di {features.length})</button>}
    </details>}

    <div id="fonti-campionamenti" className="observatory-provenance scroll-mt-24">
      {meta && <p className="text-sm text-sky-100/65">{meta.edition} · {displayDate(meta.observedFrom)} – {displayDate(meta.observedTo)} · Verificata il {displayDate(meta.verifiedAt)}</p>}
      <InfoDisclosure label="Info sulla copertura"><p>Le aree senza osservazioni non indicano assenza di inquinamento. La copertura dipende dalle campagne e dalle condizioni di acquisizione, incluse nuvole e passaggi del satellite.</p><p>Il calendario segue le date pubblicate da Copernicus. Sono disponibili fino a sette giorni singoli, quattro intervalli consecutivi di sette giorni a partire dall’ultima data disponibile e le medie pubblicate degli ultimi sei mesi conclusi. Le date disponibili per un prodotto non garantiscono copertura in ogni punto.</p></InfoDisclosure>
      {fieldMeasurements && meta?.regionalCoverage && <InfoDisclosure key={surveyId} label="Info · Copertura delle regioni italiane">
        <p>Stato dell’integrazione di {definition.label.toLowerCase()}. Le regioni senza punti non sono considerate prive del fenomeno. Le date delle campagne restano distinte dalle date di verifica delle fonti.</p>
        <div className="observatory-table-scroll"><table><thead><tr><th>Regione</th><th>Dati sulla mappa</th><th>Stato della fonte</th></tr></thead><tbody>
          {meta.regionalCoverage.map(item => <tr key={item.region}><td><a className="underline" href={item.sourceUrl} target="_blank" rel="noreferrer">{item.region}</a></td>
            <td>{item.count ? `${item.count} osservazioni · ${item.stations} stazioni · ${item.years.join(', ')}` : 'Non ancora integrati'}</td>
            <td>{item.status}<span className="block text-xs">Ricognizione: {displayDate(item.reviewedAt)}</span></td></tr>)}
        </tbody></table></div>
        {meta.sources?.map(source => <p key={source.provider}><a className="underline" href={source.sourceUrl} target="_blank" rel="noreferrer">{source.provider}</a> · {source.count} osservazioni · {source.license}{source.verifiedAt && ` · fonte verificata il ${displayDate(source.verifiedAt)}`}{source.syncStatus === 'retained' && <span className="block text-amber-200">Aggiornamento non riuscito{source.lastAttemptAt && ` il ${displayDate(source.lastAttemptAt)}`}: conservata la versione precedente.</span>}</p>)}
      </InfoDisclosure>}
    </div>
    <details className="observatory-sources"><summary>Info · Fonti e attribuzioni</summary><div className="grid gap-5 pt-5 md:grid-cols-2">
      <p>La carta terrestre usa <a className="underline" href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>, lo schema <a className="underline" href="https://openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> e i dati <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors (ODbL)</a>. I nomi delle località sono in italiano dove disponibili.</p>
      <p>Cartografia: Esri, GEBCO, NOAA e altri fornitori della base oceanica. AMP: EMODnet / EEA CDDA / UNEP-WCMC / IUCN WDPA. Zonazioni locali: Regione Sardegna, Regione Siciliana e DM Porto Cesareo del 12/12/1997. <a href="/data/marine-sources.json" target="_blank" rel="noreferrer" className="underline">Provenienza della cartografia AMP</a>.</p>
      <p>Campionamenti: EMODnet Chemistry, OGS e istituti originatori indicati nelle schede. Raccolte unrestricted 2026, CC BY 4.0. Data and metadata are provided by EMODnet Chemistry under the support of DG MARE, CINEA/2024/OP/0006. Nessuna superficie stimata tra i campioni.</p>
      <p>Monitoraggi italiani: <a href="https://strategiamarina.isprambiente.it/sic-sistema-informativo-centralizzato/" target="_blank" rel="noreferrer" className="underline">SIC ISPRA · dati ARPA</a>, archivio 2024–2026; l’anno del contenitore non è la data della misura. Selezione delle ultime campagne per regione e matrice, con esclusione dei record incompleti o incoerenti. Elaborazione MareSalvo: normalizzazione, filtri e georeferenziazione. <a href="https://www.isprambiente.gov.it/it/note-legali" target="_blank" rel="noreferrer" className="underline">Condizioni ISPRA</a>.</p>
      <p>Misure in mare: <a href="https://opendata.arpa.veneto.it/" target="_blank" rel="noreferrer" className="underline">ARPAV</a> e <a href="https://dati.arpacampania.it/dataset/monitoraggio-acque-marino-costiere" target="_blank" rel="noreferrer" className="underline">ARPAC Campania</a> (CC BY); <a href="https://sira.arpalazio.it/web/guest/banche-dati/visualizzazione/acqua" target="_blank" rel="noreferrer" className="underline">ARPA Lazio · SIRA</a> (CC BY 3.0 IT). Elaborazione MareSalvo: selezione delle campagne e dei prelievi superficiali, conversione delle coordinate in WGS84; unità e valori originali conservati.</p>
      <p>Solidi sospesi in Toscana: <a href="https://www.arpat.toscana.it/pubblicazione/qualita-delle-acque-destinate-alla-vita-dei-molluschi-2024/" target="_blank" rel="noreferrer" className="underline">ARPAT · rapporto molluschi 2024</a>, tabelle 1 e 4. Trascrizione e georeferenziazione MareSalvo, dati derivati distribuiti con <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer" className="underline">CC BY-NC-SA 4.0</a>, secondo le <a href="https://www.arpat.toscana.it/note-legali/" target="_blank" rel="noreferrer" className="underline">condizioni ARPAT</a>. Le nuove edizioni richiedono revisione. I campionamenti si aggiornano con l’importazione e la pubblicazione di un nuovo deploy, non a ogni visita.</p>
      <p>Solidi sospesi in Abruzzo: <a href="https://www.artaabruzzo.it/download/pubblicazioni/Relazione_Vita_Molluschi_2024_r1.pdf" target="_blank" rel="noreferrer" className="underline">ARPA Abruzzo · rapporto vita molluschi 2024</a>, tabella 1 (coordinate) e tabella 6 (misure). Estrazione MareSalvo dei dati numerici. La pubblicazione non specifica una licenza di riuso. Sei misure prive di coordinate ufficiali sono escluse; nuove edizioni soggette a revisione.</p>
      <div>Copernicus Marine Service · MareSalvo compone i mosaici di sette giorni con le osservazioni giornaliere. Le medie mensili sono quelle ufficiali.
        <ul className="mt-2 space-y-1">
          {([['chlorophyll', 'Mediterraneo · clorofilla e KD490'], ['turbidity', 'Costa · torbidità, clorofilla e materiale sospeso'], ['secchi', 'GlobColour · Secchi e materiale sospeso']] as const).map(([id, label]) =>
            <li key={id}>{label} · <a className="underline" href={satelliteProductUrl(id, false)} target="_blank" rel="noreferrer">giornalieri</a> · <a className="underline" href={satelliteProductUrl(id, true)} target="_blank" rel="noreferrer">mensili</a></li>)}
        </ul>
      </div>
      <p>Scarichi · EEA Waterbase UWWTD, edizione pubblica 2026, periodo 2022–2023. I dati EEA sono limitati all’area di studio costiera mediterranea e ai paesi presenti nella raccolta.</p>
      <p>Rifiuti galleggianti: l’archivio satellitare 2015–2021 è escluso da questa vista aggiornata. Non è disponibile qui un flusso validato di nuove rilevazioni.</p>
      <p>Petrolio: nessun livello operativo è pubblicato. Il servizio EMSA CleanSeaNet ha accesso riservato; una rilevazione SAR richiede validazione.</p>
    </div></details>
  </>;
}
