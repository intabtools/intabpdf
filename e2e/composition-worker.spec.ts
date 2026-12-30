import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import type { CompositionPlan } from '../src/core/composition/plan';

test('native worker and fallback preserve retry bytes, outputs and protection errors', async ({ page }) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage([300, 600]).drawText('Page' + i, { x: 20, y: 510 });
  doc.getPage(2).drawText('EXCLUDED', { x: 20, y: 300 });
  doc.getPage(2).node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [20, 510, 200, 530],
        Dest: [doc.getPage(0).ref, 'Fit'],
      }),
    ),
  );
  const source = await doc.save();
  doc.getPage(2).node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Stamp',
        Rect: [20, 410, 130, 445],
      }),
    ),
  );
  const annotated = await doc.save();
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}));
  const certified = await doc.save();
  const restricted = execFileSync('qpdf', [
    '--object-streams=disable',
    '--encrypt',
    'user',
    'owner',
    '256',
    '--assemble=n',
    '--',
    'e2e/fixtures/sample.pdf',
    '-',
  ]);
  const plan: CompositionPlan = {
    sourceId: 'notes',
    regions: [1, 2].map((page) => ({
      id: String(page),
      page,
      box: { left: 0, bottom: 400, right: 300, top: 600 },
    })),
    sheets: [
      { id: 'a', kind: 'original', page: 0 },
      { id: 'b', kind: 'crop', region: '1' },
      {
        id: 'c',
        kind: 'composed',
        width: 300,
        height: 600,
        placements: [0, 200].map((y) => ({ region: '2', x: 0, y, rotation: 0, scale: 1 })),
      },
      { id: 'd', kind: 'blank', width: 200, height: 150 },
    ],
  };
  await page.goto('/');
  const result = await page.evaluate(
    async ({ url, plan, inputs }) => {
      const { pdfProcessingService: service }: typeof import('../src/core/worker/service') = await import(
        url
      );
      const WorkerCtor = window.Worker;
      let started = 0,
        terminated = 0,
        transferred = 0;
      const buffer = new Uint8Array(inputs[0]);
      const request = { sourceId: plan.sourceId, buffer, plan };
      class ObservedWorker extends WorkerCtor {
        constructor(url: URL | string, options?: WorkerOptions) {
          super(url, options);
          started++;
        }
        postMessage(
          message: { payload: { buffer: Uint8Array } },
          options: Transferable[] | StructuredSerializeOptions = {},
        ) {
          const sent = message.payload.buffer;
          if (Array.isArray(options)) super.postMessage(message, options);
          else super.postMessage(message, options);
          if (sent.byteLength === 0) transferred++;
        }
        terminate() {
          super.terminate();
          terminated++;
        }
      }
      async function failure(task: Promise<Uint8Array>) {
        try {
          await task;
        } catch (e) {
          return (e as Error).message;
        }
        throw Error('Expected a rejected export');
      }
      async function exercise() {
        const errors = [];
        for (const data of inputs.slice(1)) {
          errors.push(
            await failure(service.execute('compose', { ...request, buffer: new Uint8Array(data) })),
          );
        }
        errors.push(await failure(service.execute('compose', { ...request, sourceId: 'wrong' })));
        return { errors, output: Array.from(await service.execute('compose', request)) };
      }
      try {
        window.Worker = ObservedWorker;
        const cancel = new AbortController();
        const first = service.execute('compose', request, { signal: cancel.signal });
        cancel.abort();
        const aborted = await first.then(
          () => '',
          (e) => e.name,
        );
        const retry = await service.execute('compose', request);
        const worker = await exercise();
        Reflect.deleteProperty(window, 'Worker');
        const fallback = await exercise();
        return {
          worker,
          fallback,
          aborted,
          retry: Array.from(retry),
          source: Array.from(buffer),
          started,
          terminated,
          transferred,
        };
      } finally {
        window.Worker = WorkerCtor;
      }
    },
    {
      url: '/src/core/worker/service.ts',
      plan,
      inputs: [source, annotated, certified, restricted].map((b) => Array.from(b)),
    },
  );
  expect(result.aborted).toBe('AbortError');
  expect(result.source).toEqual(Array.from(source));
  expect(result.started).toBe(7);
  expect(result.terminated).toBe(result.started);
  expect(result.transferred).toBe(result.started);
  expect(result.worker.errors).toEqual([
    expect.stringMatching(/annotations/),
    expect.stringMatching(/certified/),
    expect.stringMatching(/restricted permissions/),
    expect.stringMatching(/source does not match/),
  ]);
  expect(result.fallback).toEqual(result.worker);
  expect(result.retry).toEqual(result.worker.output);
  const bytes = new Uint8Array(result.worker.output);
  const output = await PDFDocument.load(bytes);
  expect(output.getPages().map((p) => p.getHeight())).toEqual([600, 200, 600, 150]);
  expect(output.getPage(2).node.Annots()?.size()).toBe(2);
  const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' });
  expect(text.trim().split(/\s+/)).toEqual(['Page0', 'Page1', 'Page2', 'Page2']);
  await expect.poll(() => page.workers().length).toBe(0);
});
