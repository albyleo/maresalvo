import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import ts from 'typescript';

const manifest = JSON.parse(await readFile('src/components/home/ocean-frames.json', 'utf8'));
const source = (await readFile('src/components/home/oceanSequence.ts', 'utf8')).replace("import manifest from './ocean-frames.json';", `const manifest = ${JSON.stringify(manifest)};`);
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { createOceanSequence } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const perSheet = manifest.columns * manifest.rows;
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

function harness(t, { bitmap = true, rejectBitmap = false } = {}) {
  const requests = [], bitmaps = [], images = [], draws = [], rafs = new Map(), listeners = new Map();
  let count = 0, inFlight = 0, maxInFlight = 0;
  function stub(name, value) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
  }
  stub('fetch', (url, { signal }) => new Promise((resolve, reject) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    const request = { index: Number(url.match(/atlas-(\d+)/)[1]), signal, pending: true,
      finish(ok = true) { if (!this.pending) return; this.pending = false; inFlight--; resolve({ ok, blob: async () => new Blob([String(this.index)]) }); },
    };
    signal.addEventListener('abort', () => { if (request.pending) { request.pending = false; inFlight--; reject(new Error('Aborted')); } });
    requests.push(request);
  }));
  stub('createImageBitmap', bitmap ? () => new Promise((resolve, reject) => {
    const item = { pending: true, closed: false, close() { this.closed = true; }, finish() { if (!this.pending) return; this.pending = false; if (rejectBitmap) reject(new Error('Unsupported')); else resolve(this); } };
    bitmaps.push(item);
  }) : undefined);
  stub('Image', class {
    src = '';
    decode() { return new Promise(resolve => { this.pending = true; this.finish = () => { this.pending = false; resolve(); }; images.push(this); }); }
  });
  const doc = { hidden: false, addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name) { listeners.delete(name); } };
  stub('document', doc);
  stub('requestAnimationFrame', fn => { rafs.set(++count, fn); return count; });
  stub('cancelAnimationFrame', id => rafs.delete(id));
  const paint = () => { const jobs = [...rafs.values()]; rafs.clear(); jobs.forEach(fn => fn()); };
  const canvas = { clientWidth: 390, clientHeight: 844, dataset: {}, getContext: () => ({ drawImage: (...args) => draws.push(args) }) };
  const sequence = createOceanSequence(canvas);
  async function settle() {
    for (let i = 0; i < 25; i++) {
      requests.filter(r => r.pending).forEach(r => r.finish());
      bitmaps.filter(b => b.pending).forEach(b => b.finish());
      images.filter(image => image.pending).forEach(image => image.finish());
      await tick(); paint();
      if (!requests.some(r => r.pending) && !bitmaps.some(b => b.pending) && !images.some(i => i.pending)) return;
    }
    assert.fail('loader did not settle');
  }
  // Register cleanup before restoring globals; explicitly destroy at each test's end.
  return { sequence, requests, bitmaps, images, draws, canvas, doc, listeners, paint, settle, maxInFlight: () => maxInFlight,
    async cleanup() { sequence.destroy(); bitmaps.filter(b => b.pending).forEach(b => b.finish()); images.filter(i => i.pending).forEach(i => i.finish()); await tick(); } };
}

test('mobile assets cover the complete sequence with small WebP sheets', async () => {
  const files = (await readdir(`public${manifest.base}`)).filter(file => /^atlas-\d+\.webp$/.test(file)).sort();
  assert.equal(files.length, manifest.sheets);
  assert.equal(manifest.count, manifest.sheets * perSheet);
  assert.equal(manifest.count / manifest.fps, 30);
  assert.ok(perSheet * manifest.width * manifest.height * 4 < 4 * 1024 * 1024);
  for (let i = 0; i < manifest.sheets; i++) {
    assert.equal(files[i], `atlas-${String(i).padStart(2, '0')}.webp`);
    const buffer = await readFile(`public${manifest.base}${files[i]}`);
    assert.equal(buffer.toString('ascii', 8, 12), 'WEBP');
  }
});

test('fast flick cancels obsolete downloads, discards late decodes and paints the latest target', async t => {
  const h = harness(t);
  try {
    assert.equal(h.requests.length, 3);
    h.requests[0].finish(); await tick();
    const old = h.bitmaps[0];
    h.sequence.update(1); await tick();
    assert.ok(h.requests.slice(1, 3).every(r => r.signal.aborted));
    old.finish(); await tick(); h.paint();
    assert.ok(old.closed); assert.equal(h.draws.length, 0);
    await h.settle();
    const frame = (manifest.count - 1) % perSheet;
    assert.deepEqual(h.draws.at(-1).slice(1), [(frame % manifest.columns) * manifest.width, Math.floor(frame / manifest.columns) * manifest.height, manifest.width, manifest.height, 0, 0, manifest.width, manifest.height]);
    assert.equal(h.maxInFlight(), 3);
    assert.ok(h.requests.length < manifest.sheets / 2, 'do not download the skipped middle of the film');
  } finally { await h.cleanup(); }
  assert.ok(h.bitmaps.every(b => b.closed));
});

test('nearby reverse scroll reuses decoded sheets and canvas remains at source size', async t => {
  const h = harness(t);
  try {
    h.sequence.update((10 * perSheet) / (manifest.count - 1)); await tick(); await h.settle();
    const decoded = h.bitmaps.length;
    h.sequence.update((10 * perSheet - 1) / (manifest.count - 1)); h.paint();
    assert.equal(h.draws.at(-1)[1], (manifest.columns - 1) * manifest.width);
    assert.equal(h.bitmaps.length, decoded, 'reverse frame already decoded');
    h.canvas.clientWidth = 844; h.canvas.clientHeight = 390;
    h.sequence.update((10 * perSheet - 2) / (manifest.count - 1)); h.paint();
    assert.equal(h.canvas.width, manifest.width); assert.equal(h.canvas.height, manifest.height);
    const draws = h.draws.length;
    h.sequence.update((10 * perSheet - 2) / (manifest.count - 1)); h.paint();
    assert.equal(h.draws.length, draws, 'no paint for an unchanged frame');
    await h.settle();
    assert.ok(h.bitmaps.filter(b => !b.closed).length <= 6);
  } finally { await h.cleanup(); }
});

test('offscreen and hidden playback suspend work and resume at the latest frame', async t => {
  const h = harness(t);
  try {
    await h.settle();
    h.sequence.setActive(false); h.sequence.update(0.5); await tick(); h.paint();
    const draws = h.draws.length, requests = h.requests.length;
    assert.ok(!h.requests.some(r => r.pending));
    h.sequence.update(0.6); await tick(); h.paint();
    assert.equal(h.requests.length, requests); assert.equal(h.draws.length, draws);
    h.sequence.setActive(true); await h.settle(); assert.ok(h.draws.length > draws);
    h.doc.hidden = true; h.listeners.get('visibilitychange')();
    h.sequence.update(0.7); await tick();
    assert.ok(!h.requests.some(r => r.pending));
    h.doc.hidden = false; h.listeners.get('visibilitychange')(); await h.settle();
    assert.equal(h.canvas.dataset.ready, 'true');
  } finally { await h.cleanup(); }
  const requests = h.requests.length;
  h.sequence.update(0); await tick();
  assert.equal(h.requests.length, requests); assert.equal(h.canvas.dataset.ready, undefined);
});

for (const options of [{ bitmap: false }, { rejectBitmap: true }]) {
  test(`HTML image fallback works (${options.bitmap === false ? 'API absent' : 'bitmap rejected'}) and releases images`, async t => {
    const h = harness(t, options);
    try {
      await h.settle();
      assert.ok(h.images.length > 0);
      assert.equal(h.draws[0][0], h.images[0]);
      h.sequence.update(1); await tick(); await h.settle();
      assert.equal(h.images[0].src, '', 'release obsolete image');
    } finally { await h.cleanup(); }
    assert.ok(h.images.every(i => i.src === ''));
  });
}

test('failed download retries once without preventing other sheets from rendering', async t => {
  const h = harness(t);
  try {
    h.requests.find(r => r.index === 0).finish(false); await tick();
    h.requests.find(r => r.index === 0 && r.pending).finish(false); await tick();
    await h.settle();
    assert.equal(h.requests.filter(r => r.index === 0).length, 2);
    h.sequence.update(perSheet / (manifest.count - 1)); h.paint();
    assert.equal(h.canvas.dataset.ready, 'true');
  } finally { await h.cleanup(); }
});

test('rapid reversals do not count cancelled downloads as failures', async t => {
  const h = harness(t);
  try {
    for (let i = 0; i < 3; i++) {
      h.sequence.update(1); h.sequence.update(0); await tick();
    }
    assert.ok(h.requests.some(r => r.index === 0 && r.pending));
    await h.settle();
    assert.equal(h.canvas.dataset.ready, 'true');
  } finally { await h.cleanup(); }
});

test('a decode finishing after teardown is released without painting', async t => {
  const h = harness(t);
  try {
    h.requests[0].finish(); await tick();
    const pending = h.bitmaps[0];
    h.sequence.destroy(); pending.finish(); await tick(); h.paint();
    assert.ok(pending.closed);
    assert.equal(h.draws.length, 0);
    assert.equal(h.canvas.dataset.ready, undefined);
  } finally { await h.cleanup(); }
});
