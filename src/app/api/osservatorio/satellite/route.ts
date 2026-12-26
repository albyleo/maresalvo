import { NextResponse } from 'next/server';
import { capabilitiesUrl, legendUrl, parseSatelliteCapabilities, parseSatelliteLegend } from '@/features/observatory/satellite';
import { isSatelliteTheme, type SatelliteData, type SatelliteId } from '@/features/observatory/data';

async function loadMetadata(id: SatelliteId, monthly: boolean, fresh = false): Promise<SatelliteData> {
  const options = fresh ? { cache: 'no-store' as const } : { next: { revalidate: 3600 } };
  const signal = AbortSignal.timeout(12000);
  const [response, legend] = await Promise.all([
    fetch(capabilitiesUrl(id, monthly), { ...options, signal }),
    fetch(legendUrl(id, monthly), { ...options, signal }),
  ]);
  if (!response.ok || !legend.ok) throw new Error('Satellite metadata unavailable');
  try {
    const data = parseSatelliteCapabilities(await response.text(), Date.now(), id, monthly);
    data.legend = parseSatelliteLegend(await legend.json(), id);
    return data;
  } catch (error) {
    // On the first visit after a long pause Next may serve a stale catalogue
    // while refreshing it. Recheck once, with the same date and unit validation.
    if (fresh) throw error;
    return loadMetadata(id, monthly, true);
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get('theme') ?? 'chlorophyll';
  const period = params.get('period') ?? 'day';
  if (!isSatelliteTheme(id) || !['day', 'week', 'month'].includes(period)) return NextResponse.json({ error: 'Livello o periodo satellitare non valido.' }, { status: 400 });
  const monthly = period === 'month';
  try {
    const data = await loadMetadata(id, monthly);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    return NextResponse.json({ error: monthly ? 'Medie mensili Copernicus non disponibili. Riprova tra poco.' : 'Non è possibile verificare osservazioni satellitari recenti. Riprova tra poco o consulta la fonte ufficiale.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
