import { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import {
  assemblePackage,
  buildLosslessArchive,
  formatBytes,
  parsePackageText,
  serializePackage,
  sha256Hex,
  verifyAndRestore,
} from '../core/codec';
import { extractLayerB } from '../core/extractors';
import { createSampleFile } from '../core/samples';

interface SuiteResult {
  name: string;
  detail: string;
  expectedSha: string;
  actualSha: string;
  sizeBytes: number;
  durationMs: number;
  passed: boolean;
}

export function VerifySuiteView() {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<SuiteResult[]>([]);

  const runSuite = async () => {
    setRunning(true);
    setResults([]);
    const next: SuiteResult[] = [];

    const specs = [
      { id: 'image', label: 'Image PNG Round-Trip (JSON)' },
      { id: 'pdf', label: 'PDF Document Round-Trip (YAML)' },
      { id: 'csv', label: 'Spreadsheet CSV Round-Trip (Markdown)' },
      { id: 'audio', label: 'Audio WAV Round-Trip (Plain TXT)' },
      { id: 'zip', label: 'ZIP Archive Round-Trip (JSON)' },
      { id: 'unknown', label: 'Unknown Binary .tvb Round-Trip (JSON)' },
    ] as const;

    const formats = {
      image: 'json',
      pdf: 'yaml',
      csv: 'markdown',
      audio: 'txt',
      zip: 'json',
      unknown: 'json',
    } as const;

    for (const spec of specs) {
      const t0 = performance.now();
      const file = await createSampleFile(spec.id);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const origSha = await sha256Hex(bytes);
      const { header, layerA } = await buildLosslessArchive(bytes, {
        filename: file.name,
        mimeType: file.type,
      });
      const layerB = await extractLayerB(bytes, file.name, file.type, header.category);
      const pkg = assemblePackage(header, layerA, layerB);
      const serialized = serializePackage(pkg, formats[spec.id]);
      const parsed = parsePackageText(serialized);
      const outcome = parsed.pkg ? await verifyAndRestore(parsed.pkg, parsed.format) : null;
      const restoredSha = outcome?.bytes ? await sha256Hex(outcome.bytes) : 'MISSING';
      const passed = Boolean(outcome?.report.valid && restoredSha === origSha);

      next.push({
        name: spec.label,
        detail: `${file.name} · ${header.chunkCount} chunk(s) · ${formats[spec.id].toUpperCase()}`,
        expectedSha: origSha,
        actualSha: restoredSha,
        sizeBytes: bytes.length,
        durationMs: Math.round(performance.now() - t0),
        passed,
      });
      setResults([...next]);
    }

    // Encrypted AES-256-GCM test
    {
      const t0 = performance.now();
      const bytes = new TextEncoder().encode('Encrypted archival payload verification check.');
      const origSha = await sha256Hex(bytes);
      const { header, layerA } = await buildLosslessArchive(bytes, {
        filename: 'vault-secret.txt',
        mimeType: 'text/plain',
        password: 'demo-password-42',
      });
      const layerB = await extractLayerB(bytes, 'vault-secret.txt', 'text/plain', 'text');
      const pkg = assemblePackage(header, layerA, layerB);
      const locked = await verifyAndRestore(pkg, 'json');
      const wrong = await verifyAndRestore(pkg, 'json', 'wrong-key');
      const unlocked = await verifyAndRestore(pkg, 'json', 'demo-password-42');
      const unlockedSha = unlocked.bytes ? await sha256Hex(unlocked.bytes) : 'MISSING';
      const passed = locked.report.mode === 'encrypted' && !wrong.report.valid && unlockedSha === origSha;
      next.push({
        name: 'AES-256-GCM Encrypt / Unlock',
        detail: 'Rejects empty/wrong password; restores exact bytes with valid key',
        expectedSha: origSha,
        actualSha: unlockedSha,
        sizeBytes: bytes.length,
        durationMs: Math.round(performance.now() - t0),
        passed,
      });
      setResults([...next]);
    }

    // Corruption detection test
    {
      const t0 = performance.now();
      const bytes = new TextEncoder().encode('Tamper detection payload string '.repeat(600));
      const { header, layerA } = await buildLosslessArchive(bytes, {
        filename: 'tamper.txt',
        mimeType: 'text/plain',
        compression: 'none',
        chunkSize: 6000,
      });
      const layerB = await extractLayerB(bytes, 'tamper.txt', 'text/plain', 'text');
      const pkg = assemblePackage(header, layerA, layerB);
      const tampered = structuredClone(pkg);
      tampered.layerA!.chunks[0].data =
        tampered.layerA!.chunks[0].data.slice(0, -1) +
        (tampered.layerA!.chunks[0].data.endsWith('A') ? 'B' : 'A');
      const outcome = await verifyAndRestore(tampered, 'json');
      const passed = !outcome.report.valid && outcome.report.chunkIssues.some((c) => c.index === 0 && c.kind === 'corrupted');
      next.push({
        name: 'Tampered Chunk Detection',
        detail: `Flagged chunk #0 as corrupted (${outcome.report.chunkIssues.length} issue reported)`,
        expectedSha: 'REJECTED',
        actualSha: outcome.report.valid ? 'ACCEPTED (BUG)' : 'REJECTED',
        sizeBytes: bytes.length,
        durationMs: Math.round(performance.now() - t0),
        passed,
      });
      setResults([...next]);
    }

    setRunning(false);
  };

  const passCount = results.filter((r) => r.passed).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-[28px] font-semibold text-slate-900 dark:text-slate-100">
            Round-Trip Verification Suite
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Run live end-to-end checks directly in your browser. Every supported file category is converted into text, serialized, parsed, restored, and checked for a byte-identical SHA-256 match.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={runSuite}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl accent-gradient-bg text-white text-sm font-medium shadow-sm hover:opacity-95 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <Play className="w-4 h-4" aria-hidden="true" />
          {running ? 'Running Tests…' : 'Run All Checks'}
        </button>
      </div>

      {results.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-mono-data">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {passCount} / {results.length} Passed
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Total: {results.reduce((s, r) => s + r.durationMs, 0)} ms
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                  <th className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">Test Case</th>
                  <th className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">SHA-256 Verification</th>
                  <th className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300 text-right">Size</th>
                  <th className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300 text-right">Time</th>
                  <th className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300 text-right">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {results.map((r) => (
                  <tr key={r.name}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{r.name}</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">{r.detail}</div>
                    </td>
                    <td className="px-4 py-3 font-mono-data text-[11px] text-slate-500 dark:text-slate-400">
                      {r.expectedSha.slice(0, 14)}{r.expectedSha.length > 14 ? '…' : ''} → {r.actualSha.slice(0, 14)}{r.actualSha.length > 14 ? '…' : ''}
                    </td>
                    <td className="px-4 py-3 font-mono-data text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatBytes(r.sizeBytes)}
                    </td>
                    <td className="px-4 py-3 font-mono-data text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {r.durationMs} ms
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-rose-700 dark:text-rose-400">
                          <XCircle className="w-4 h-4" aria-hidden="true" />
                          Fail
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {results.length === 0 && !running && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          Click <strong>Run All Checks</strong> above to execute all 8 browser-side round-trip, encryption, and tamper-detection tests.
        </div>
      )}
    </div>
  );
}
