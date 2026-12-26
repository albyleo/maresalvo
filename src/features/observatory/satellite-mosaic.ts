import { satelliteTileUrl, type SatelliteRaster } from './data';

// MapLibre asks for one image per tile. Process a newer day before an older
// one, preferring the higher resolution only when the observation day ties.
export function orderedScenes(rasters: SatelliteRaster[]) {
  const scenes = rasters.flatMap(raster => [...new Set(raster.dates)].map(date => ({
    layer: raster.layer, date, style: raster.style, coastal: raster.id === 'coastal-chlorophyll',
  })));
  return scenes.sort((a, b) => b.date.localeCompare(a.date) || Number(b.coastal) - Number(a.coastal));
}

/** The WMTS PNGs are already colour-mapped. Only copy valid, unclaimed pixels.
 * Never average RGB, alpha-blend days or turn missing observations into zeros. */
export function fillSatelliteGaps(output: Uint8ClampedArray, input: Uint8ClampedArray) {
  if (output.length !== input.length) throw new Error('Unaligned satellite tiles');
  let added = 0;
  for (let i = 0; i < input.length; i += 4) {
    if (output[i + 3] || input[i + 3] !== 255) continue;
    output[i] = input[i];
    output[i + 1] = input[i + 1];
    output[i + 2] = input[i + 2];
    output[i + 3] = 255;
    added++;
  }
  return added;
}

export const TILE_SIZE = 512;

async function fetchTile(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new Error('Satellite tile unavailable');
  return response.blob();
}

async function readPixels(context: CanvasRenderingContext2D, blob: Blob) {
  const image = typeof createImageBitmap === 'function' ? await createImageBitmap(blob).catch(() => new Image()) : new Image();
  const objectUrl = image instanceof HTMLImageElement ? URL.createObjectURL(blob) : null;
  try {
    if (objectUrl && image instanceof HTMLImageElement) { image.src = objectUrl; await image.decode(); }
    if (image.width !== TILE_SIZE || image.height !== TILE_SIZE) throw new Error('Unexpected satellite tile dimensions');
    context.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if ('close' in image) image.close();
  }
}

/** One local protocol per displayed period. The remote URL is fixed by the
 * verified catalogue. Only the numeric Web Mercator coordinates vary. */
export function mosaicLoader(rasters: SatelliteRaster[]) {
  const templates = orderedScenes(rasters).map(scene => satelliteTileUrl(scene.layer, scene.date, scene.style, true));
  return async ({ url }: { url: string }, controller: AbortController) => {
    const coords = new URL(url).pathname.match(/^\/(\d+)\/(\d+)\/(\d+)$/);
    if (!coords || !templates.length) throw new Error('Invalid satellite tile');
    const [, z, x, y] = coords;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Cannot compose satellite map');
    const result = context.createImageData(TILE_SIZE, TILE_SIZE);
    let remaining = TILE_SIZE * TILE_SIZE;
    const signal = controller.signal;
    // Fetch at most two scenes at a time per visible tile. Keep a fixed order
    // even if the older image returns first. A failed request is not NoData.
    for (let i = 0; i < templates.length && remaining; i += 2) {
      signal.throwIfAborted();
      const blobs = await Promise.all(templates.slice(i, i + 2).map(template =>
        fetchTile(template.replace('{z}', z).replace('{x}', x).replace('{y}', y), signal)));
      for (const blob of blobs) {
        signal.throwIfAborted();
        remaining -= fillSatelliteGaps(result.data, await readPixels(context, blob));
        if (!remaining) break;
      }
    }
    signal.throwIfAborted();
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(result).catch(() => null);
      if (bitmap) return { data: bitmap };
    }
    context.putImageData(result, 0, 0);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
    if (!png) throw new Error('Missing composite tile');
    return { data: await png.arrayBuffer() };
  };
}
