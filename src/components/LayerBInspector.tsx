import { formatBytes } from '../core/codec';
import type {
  ArchiveExtractedContent,
  AudioExtractedContent,
  DocumentExtractedContent,
  ImageExtractedContent,
  UnknownExtractedContent,
  VaultLayerB,
  VideoExtractedContent,
} from '../types/vault';

export function LayerBInspector({ layerB }: { layerB: VaultLayerB }) {
  const details = layerB.details;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Extracted Content Summary</h4>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{layerB.summary}</p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-data">
          <span>{layerB.aiEnhanced ? 'Local + Cloud AI' : 'Local browser only'}</span>
          <span aria-hidden="true"> · </span>
          <span>{layerB.category}</span>
        </div>
      </div>

      {layerB.category === 'image' && (() => {
        const img = details as ImageExtractedContent;
        return (
          <div className="space-y-5">
            {img.dominantColors && img.dominantColors.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2.5">Dominant Palette</h5>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {img.dominantColors.map((c) => (
                    <div key={c.hex} className="flex items-center gap-2.5">
                      <span
                        className="w-8 h-8 rounded-lg border border-black/10 dark:border-white/10 shrink-0"
                        style={{ backgroundColor: c.hex }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 font-mono-data text-xs">
                        <div className="text-slate-900 dark:text-slate-100 font-medium truncate">{c.hex}</div>
                        <div className="text-slate-500 dark:text-slate-400">{c.percentage}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              {img.dimensions && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Dimensions</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">
                    {img.dimensions.width} × {img.dimensions.height} px
                  </dd>
                </div>
              )}
              {img.dimensions && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Aspect Ratio</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">{img.dimensions.aspectRatio}</dd>
                </div>
              )}
              {img.colorProfile && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Color Profile</dt>
                  <dd className="mt-0.5 text-slate-900 dark:text-slate-100">{img.colorProfile}</dd>
                </div>
              )}
              {typeof img.faceCount === 'number' && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Faces (count only)</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">{img.faceCount}</dd>
                </div>
              )}
            </dl>

            {img.sceneDescription && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">AI Scene Description</h5>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{img.sceneDescription}</p>
              </div>
            )}

            {img.detectedObjects && img.detectedObjects.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Detected Objects</h5>
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  {img.detectedObjects.map((o) => `${o.label} (${o.count})`).join(' · ')}
                </p>
              </div>
            )}

            {img.ocrText && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Extracted Text (OCR)</h5>
                <pre className="p-3 rounded-xl bg-slate-100/80 dark:bg-slate-950 font-mono-data text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {img.ocrText}
                </pre>
              </div>
            )}

            {img.exif && Object.keys(img.exif).length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">EXIF Metadata</h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-xs">
                  {Object.entries(img.exif).slice(0, 24).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800/80">
                      <span className="text-slate-500 dark:text-slate-400 truncate">{k}</span>
                      <span className="font-mono-data text-slate-900 dark:text-slate-100 text-right truncate max-w-[160px]">
                        {String(v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {(layerB.category === 'video' || layerB.category === 'audio') && (() => {
        const media = details as VideoExtractedContent & AudioExtractedContent;
        return (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              {media.container && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Container</dt>
                  <dd className="mt-0.5 text-slate-900 dark:text-slate-100">{media.container}</dd>
                </div>
              )}
              {media.durationSeconds !== undefined && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Duration</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">{media.durationSeconds} s</dd>
                </div>
              )}
              {media.sampleRate && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Sample Rate</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">{(media.sampleRate / 1000).toFixed(1)} kHz</dd>
                </div>
              )}
              {media.resolution && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Resolution</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">
                    {media.resolution.width} × {media.resolution.height}
                  </dd>
                </div>
              )}
              {media.bitrateKbps && (
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Bitrate</dt>
                  <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">~{media.bitrateKbps} kbps</dd>
                </div>
              )}
            </dl>

            {media.transcript && media.transcript.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">Timestamped Transcript</h5>
                <div className="space-y-1.5 max-h-60 overflow-auto vault-scroll">
                  {media.transcript.map((seg, i) => (
                    <div key={i} className="flex gap-3 text-xs">
                      <span className="font-mono-data text-indigo-600 dark:text-indigo-400 shrink-0">{seg.timestamp}</span>
                      <span className="text-slate-700 dark:text-slate-300">{seg.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {media.keyframes && media.keyframes.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">Keyframe Descriptions</h5>
                <div className="space-y-1.5">
                  {media.keyframes.map((kf, i) => (
                    <div key={i} className="flex gap-3 text-xs">
                      <span className="font-mono-data text-teal-700 dark:text-teal-400 shrink-0">{kf.timestamp}</span>
                      <span className="text-slate-700 dark:text-slate-300">{kf.description}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {['pdf', 'docx', 'pptx', 'xlsx', 'text'].includes(layerB.category) && (() => {
        const doc = details as DocumentExtractedContent;
        return (
          <div className="space-y-5">
            {doc.properties && Object.keys(doc.properties).length > 0 && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                {Object.entries(doc.properties).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-slate-500 dark:text-slate-400 capitalize">{k}</dt>
                    <dd className="mt-0.5 text-slate-900 dark:text-slate-100 truncate">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            )}

            {doc.tables && doc.tables.length > 0 && (
              <div className="space-y-3">
                {doc.tables.map((tbl, idx) => (
                  <div key={idx} className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <div className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                      {tbl.sheetOrTitle}
                    </div>
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                          {tbl.headers.map((h, hi) => (
                            <th key={hi} className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {h || `Col ${hi + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {tbl.rows.slice(0, 12).map((row, ri) => (
                          <tr key={ri} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                            {row.map((cell, ci) => (
                              <td key={ci} className="px-3 py-1.5 font-mono-data text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}

            {doc.text && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Extracted Text</h5>
                <pre className="p-3 rounded-xl bg-slate-100/80 dark:bg-slate-950 font-mono-data text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-60 overflow-auto vault-scroll">
                  {doc.text.slice(0, 4000)}
                  {doc.text.length > 4000 ? '\n…[preview trimmed — full text stored inside package]' : ''}
                </pre>
              </div>
            )}
          </div>
        );
      })()}

      {layerB.category === 'archive' && (() => {
        const arc = details as ArchiveExtractedContent;
        return (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                  <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Entry</th>
                  <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 text-right">Type</th>
                  <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 text-right">Size</th>
                </tr>
              </thead>
              <tbody>
                {arc.entries.slice(0, 25).map((entry, idx) => (
                  <tr key={idx} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                    <td className="px-3 py-1.5 font-mono-data text-slate-800 dark:text-slate-200">{entry.name}</td>
                    <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400 text-right">
                      {entry.isDirectory ? 'Folder' : 'File'}
                    </td>
                    <td className="px-3 py-1.5 font-mono-data text-slate-600 dark:text-slate-300 text-right">
                      {entry.isDirectory ? '—' : formatBytes(entry.sizeBytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })()}

      {layerB.category === 'unknown' && (() => {
        const unk = details as UnknownExtractedContent;
        return (
          <div className="space-y-4">
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Detected Signature</dt>
                <dd className="mt-0.5 text-slate-900 dark:text-slate-100">{unk.detectedSignature}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Entropy Estimate</dt>
                <dd className="mt-0.5 font-mono-data text-slate-900 dark:text-slate-100">{unk.entropyEstimate} bits/byte</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Magic Bytes</dt>
                <dd className="mt-0.5 font-mono-data text-xs text-slate-900 dark:text-slate-100 truncate">{unk.magicBytesHex}</dd>
              </div>
            </dl>
            <div>
              <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Hex & ASCII Preview (first 256 bytes)</h5>
              <pre className="p-3 rounded-xl bg-slate-100/80 dark:bg-slate-950 font-mono-data text-[11px] leading-5 text-slate-800 dark:text-slate-200 overflow-x-auto vault-scroll">
                {unk.hexPreview}
              </pre>
            </div>
            {unk.extractableStrings.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Extractable Strings</h5>
                <p className="font-mono-data text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {unk.extractableStrings.slice(0, 16).join(' · ')}
                </p>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
