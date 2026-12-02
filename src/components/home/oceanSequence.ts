import manifest from './ocean-frames.json';

type Sheet = { source: CanvasImageSource; release: () => void };

/** Prepare small sheets ahead of scroll, with bounded decode and download queues. */
export function createOceanSequence(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return null;
  const perSheet = manifest.columns * manifest.rows;
  const compressed = new Map<number, Blob>();
  const decoded = new Map<number, Sheet>();
  const fetching = new Map<number, AbortController>();
  const cancelled = new WeakSet<AbortController>();
  const failures = new Map<number, number>();
  const failedDecodes = new Set<number>();
  let target = 0, drawn = -1, direction = 1, raf = 0;
  let decoding = false, disposed = false, active = true;
  let bitmapSupported = typeof createImageBitmap === 'function';
  let decodingImage: HTMLImageElement | null = null;
  const sheetFor = () => Math.floor(target / perSheet);
  const inRange = (index: number) => index >= 0 && index < manifest.sheets;
  // Keep the previous sheets ready too: a small reversal should never re-decode.
  const wantedSheets = () => [0, 1, -1, 2, 3, -2].map(offset => sheetFor() + offset * direction).filter(inRange);
  const fetchSheets = () => [...new Set([...wantedSheets(), ...[4, 5, 6].map(offset => sheetFor() + offset * direction)])].filter(inRange);
  const running = () => !disposed && active && !document.hidden;
  const prune = () => {
    const wanted = wantedSheets();
    for (const [id, sheet] of decoded) {
      if (!wanted.includes(id)) { sheet.release(); decoded.delete(id); }
    }
  };
  // Draw at source resolution. CSS handles cover/cropping once in the compositor;
  // viewport/browser-bar changes never resize or clear the canvas bitmap.
  canvas.width = manifest.width; canvas.height = manifest.height;
  const draw = () => {
    raf = 0;
    if (!running() || drawn === target) return;
    const sheet = decoded.get(sheetFor());
    if (!sheet) return; // Preserve the last complete frame while preparing the target.
    const frame = target % perSheet;
    context.drawImage(sheet.source,
      (frame % manifest.columns) * manifest.width, Math.floor(frame / manifest.columns) * manifest.height,
      manifest.width, manifest.height, 0, 0, manifest.width, manifest.height);
    drawn = target; canvas.dataset.ready = 'true';
  };
  const schedule = () => { if (!raf && running() && drawn !== target) raf = requestAnimationFrame(draw); };
  const prepare = async (blob: Blob): Promise<Sheet | null> => {
    if (bitmapSupported) {
      try {
        const bitmap = await createImageBitmap(blob);
        return { source: bitmap, release: () => bitmap.close() };
      } catch {
        // Older WebKit implementations may expose the API but reject this decode.
        bitmapSupported = false;
      }
    }
    if (disposed) return null;
    const image = new Image(); decodingImage = image;
    image.decoding = 'async';
    const url = URL.createObjectURL(blob);
    try {
      image.src = url;
      await image.decode();
      return { source: image, release: () => { image.src = ''; } };
    } catch (error) {
      image.src = '';
      throw error;
    } finally { URL.revokeObjectURL(url); decodingImage = null; }
  };
  const decode = async () => {
    if (!running() || decoding) return;
    const index = wantedSheets().find(id => compressed.has(id) && !decoded.has(id) && !failedDecodes.has(id));
    if (index === undefined) return;
    decoding = true;
    try {
      const sheet = await prepare(compressed.get(index)!);
      if (sheet) {
        if (!running() || !wantedSheets().includes(index)) sheet.release();
        else { decoded.set(index, sheet); schedule(); }
      }
    } catch { if (!disposed) failedDecodes.add(index); }
    finally { decoding = false; }
    // At most six resident sheets (~21 MiB), plus one transient decode (~3.5 MiB).
    if (running()) void decode();
  };
  const pump = () => {
    if (!running()) return;
    prune();
    void decode();
    const candidates = fetchSheets();
    // A flick to another part must not wait behind irrelevant downloads.
    for (const [index, controller] of fetching) {
      if (!candidates.includes(index)) { cancelled.add(controller); controller.abort(); }
    }
    for (const index of candidates) {
      if (fetching.size >= 3) break;
      if (compressed.has(index) || fetching.has(index) || (failures.get(index) ?? 0) >= 2) continue;
      const controller = new AbortController(); fetching.set(index, controller);
      const timeout = setTimeout(() => controller.abort(), 12000);
      void fetch(`${manifest.base}atlas-${String(index).padStart(2, '0')}.webp`, { signal: controller.signal })
        .then(response => { if (!response.ok) throw new Error('Atlas unavailable'); return response.blob(); })
        .then(blob => { if (!disposed) { compressed.set(index, blob); failures.delete(index); } })
        .catch(() => {
          // A cancelled obsolete request isn't a failed asset. Retry an actual
          // failure once, without starting an endless loop on a missing file.
          if (!cancelled.has(controller) && running() && fetchSheets().includes(index)) failures.set(index, (failures.get(index) ?? 0) + 1);
        })
        .finally(() => { clearTimeout(timeout); fetching.delete(index); pump(); });
    }
  };
  const suspend = () => {
    cancelAnimationFrame(raf); raf = 0;
    for (const controller of fetching.values()) { cancelled.add(controller); controller.abort(); }
  };
  const visibility = () => { if (running()) { schedule(); pump(); } else suspend(); };
  document.addEventListener('visibilitychange', visibility);
  pump();
  return {
    update(progress: number) {
      if (disposed || !Number.isFinite(progress)) return;
      const next = Math.round(Math.max(0, Math.min(1, progress)) * (manifest.count - 1));
      if (next === target) return;
      direction = next > target ? 1 : -1;
      target = next; schedule(); pump();
    },
    setActive(value: boolean) { active = value; visibility(); },
    destroy() {
      disposed = true; suspend();
      document.removeEventListener('visibilitychange', visibility);
      if (decodingImage) decodingImage.src = '';
      for (const sheet of decoded.values()) sheet.release();
      compressed.clear(); decoded.clear(); failures.clear(); failedDecodes.clear();
      delete canvas.dataset.ready;
    },
  };
}
