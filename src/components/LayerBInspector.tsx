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
import { CopyButton } from './CopyButton';

export function LayerBInspector({ layerB }: { layerB: VaultLayerB }) {
  const details = layerB.details;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[var(--border)]">
        <div>
          <h4 className="text-sm font-semibold text-[var(--text)]">Extracted Content Summary</h4>
          <p className="mt-1 text-sm text-[var(--text-muted)] leading-relaxed">{layerB.summary}</p>
        </div>
        <div className="text-xs text-[var(--text-subtle)] font-mono-data">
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
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-2.5">Dominant Palette</h5>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {img.dominantColors.map((c) => (
                    <div key={c.hex} className="flex items-center gap-2.5">
                      <span
                        className="w-8 h-8 rounded-[6px] border border-[var(--border-strong)] shrink-0"
                        style={{ backgroundColor: c.hex }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 font-mono-data text-xs">
                        <div className="flex items-center gap-1">
                          <span className="text-[var(--text)] font-medium truncate">{c.hex}</span>
                          <CopyButton value={c.hex} label={`Copy ${c.hex}`} variant="icon" />
                        </div>
                        <div className="text-[var(--text-subtle)]">{c.percentage}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              {img.dimensions && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Dimensions</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">
                    {img.dimensions.width} × {img.dimensions.height} px
                  </dd>
                </div>
              )}
              {img.dimensions && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Aspect Ratio</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">{img.dimensions.aspectRatio}</dd>
                </div>
              )}
              {img.colorProfile && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Color Profile</dt>
                  <dd className="mt-0.5 text-[var(--text)]">{img.colorProfile}</dd>
                </div>
              )}
              {typeof img.faceCount === 'number' && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Faces (count only)</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">{img.faceCount}</dd>
                </div>
              )}
            </dl>

            {img.sceneDescription && (
              <div>
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-1.5">AI Scene Description</h5>
                <p className="text-sm text-[var(--text-muted)] leading-relaxed">{img.sceneDescription}</p>
              </div>
            )}

            {img.detectedObjects && img.detectedObjects.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-1.5">Detected Objects</h5>
                <p className="text-sm text-[var(--text-muted)]">
                  {img.detectedObjects.map((o) => `${o.label} (${o.count})`).join(' · ')}
                </p>
              </div>
            )}

            {img.ocrText && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <h5 className="text-xs font-medium text-[var(--text-subtle)]">Extracted Text (OCR)</h5>
                  <CopyButton value={img.ocrText} label="Copy OCR text" copiedLabel="Copied" variant="subtle" />
                </div>
                <pre className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] font-mono-data text-xs text-[var(--text)] whitespace-pre-wrap">
                  {img.ocrText}
                </pre>
              </div>
            )}

            {img.exif && Object.keys(img.exif).length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-2">EXIF Metadata</h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-xs">
                  {Object.entries(img.exif).slice(0, 24).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 py-1 border-b border-[var(--border)]">
                      <span className="text-[var(--text-subtle)] truncate">{k}</span>
                      <span className="font-mono-data text-[var(--text)] text-right truncate max-w-[160px]">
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
                  <dt className="text-xs text-[var(--text-subtle)]">Container</dt>
                  <dd className="mt-0.5 text-[var(--text)]">{media.container}</dd>
                </div>
              )}
              {media.durationSeconds !== undefined && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Duration</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">{media.durationSeconds} s</dd>
                </div>
              )}
              {media.sampleRate && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Sample Rate</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">{(media.sampleRate / 1000).toFixed(1)} kHz</dd>
                </div>
              )}
              {media.resolution && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Resolution</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">
                    {media.resolution.width} × {media.resolution.height}
                  </dd>
                </div>
              )}
              {media.bitrateKbps && (
                <div>
                  <dt className="text-xs text-[var(--text-subtle)]">Bitrate</dt>
                  <dd className="mt-0.5 font-mono-data text-[var(--text)]">~{media.bitrateKbps} kbps</dd>
                </div>
              )}
            </dl>

            {media.transcript && media.transcript.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h5 className="text-xs font-medium text-[var(--text-subtle)]">Timestamped Transcript</h5>
                  <CopyButton
                    value={media.transcript.map((seg) => `${seg.timestamp} ${seg.text}`).join('\n')}
                    label="Copy transcript"
                    copiedLabel="Copied"
                    variant="subtle"
                  />
                </div>
                <div className="space-y-1.5 max-h-60 overflow-auto vault-scroll">
                  {media.transcript.map((seg, i) => (
                    <div key={i} className="flex gap-3 text-xs">
                      <span className="font-mono-data text-[var(--accent-text)] shrink-0">{seg.timestamp}</span>
                      <span className="text-[var(--text-muted)]">{seg.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {media.keyframes && media.keyframes.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-2">Keyframe Descriptions</h5>
                <div className="space-y-1.5">
                  {media.keyframes.map((kf, i) => (
                    <div key={i} className="flex gap-3 text-xs">
                      <span className="font-mono-data text-[var(--success)] shrink-0">{kf.timestamp}</span>
                      <span className="text-[var(--text-muted)]">{kf.description}</span>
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
                    <dt className="text-xs text-[var(--text-subtle)] capitalize">{k}</dt>
                    <dd className="mt-0.5 text-[var(--text)] truncate">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            )}

            {doc.tables && doc.tables.length > 0 && (
              <div className="space-y-3">
                {doc.tables.map((tbl, idx) => (
                  <div key={idx} className="overflow-x-auto border border-[var(--border)] rounded-[6px]">
                    <div className="px-3 py-2 text-xs font-medium text-[var(--text-muted)] bg-[var(--surface-2)] border-b border-[var(--border)]">
                      {tbl.sheetOrTitle}
                    </div>
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
                          {tbl.headers.map((h, hi) => (
                            <th key={hi} className="px-3 py-2 font-semibold text-[var(--text-muted)] whitespace-nowrap">
                              {h || `Col ${hi + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {tbl.rows.slice(0, 12).map((row, ri) => (
                          <tr key={ri} className="border-b last:border-b-0 border-[var(--border)]">
                            {row.map((cell, ci) => (
                              <td key={ci} className="px-3 py-1.5 font-mono-data text-[var(--text-muted)] whitespace-nowrap">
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
                <div className="flex items-center justify-between mb-1.5">
                  <h5 className="text-xs font-medium text-[var(--text-subtle)]">Extracted Text</h5>
                  <CopyButton value={doc.text} label="Copy extracted text" copiedLabel="Copied" variant="subtle" />
                </div>
                <pre className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] font-mono-data text-xs text-[var(--text)] whitespace-pre-wrap max-h-60 overflow-auto vault-scroll">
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
          <div className="overflow-x-auto border border-[var(--border)] rounded-[6px]">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]">
                  <th className="px-3 py-2 font-semibold text-[var(--text-muted)]">Entry</th>
                  <th className="px-3 py-2 font-semibold text-[var(--text-muted)] text-right">Type</th>
                  <th className="px-3 py-2 font-semibold text-[var(--text-muted)] text-right">Size</th>
                </tr>
              </thead>
              <tbody>
                {arc.entries.slice(0, 25).map((entry, idx) => (
                  <tr key={idx} className="border-b last:border-b-0 border-[var(--border)]">
                    <td className="px-3 py-1.5 font-mono-data text-[var(--text)]">{entry.name}</td>
                    <td className="px-3 py-1.5 text-[var(--text-subtle)] text-right">
                      {entry.isDirectory ? 'Folder' : 'File'}
                    </td>
                    <td className="px-3 py-1.5 font-mono-data text-[var(--text-muted)] text-right">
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
                <dt className="text-xs text-[var(--text-subtle)]">Detected Signature</dt>
                <dd className="mt-0.5 text-[var(--text)]">{unk.detectedSignature}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-subtle)]">Entropy Estimate</dt>
                <dd className="mt-0.5 font-mono-data text-[var(--text)]">{unk.entropyEstimate} bits/byte</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-subtle)]">Magic Bytes</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 font-mono-data text-xs text-[var(--text)]">
                  <span className="truncate">{unk.magicBytesHex}</span>
                  <CopyButton value={unk.magicBytesHex} label="Copy magic bytes" variant="icon" />
                </dd>
              </div>
            </dl>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <h5 className="text-xs font-medium text-[var(--text-subtle)]">Hex & ASCII Preview (first 256 bytes)</h5>
                <CopyButton value={unk.hexPreview} label="Copy hex preview" copiedLabel="Copied" variant="subtle" />
              </div>
              <pre className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] font-mono-data text-[11px] leading-5 text-[var(--text)] overflow-x-auto vault-scroll">
                {unk.hexPreview}
              </pre>
            </div>
            {unk.extractableStrings.length > 0 && (
              <div>
                <h5 className="text-xs font-medium text-[var(--text-subtle)] mb-1.5">Extractable Strings</h5>
                <p className="font-mono-data text-xs text-[var(--text-muted)] leading-relaxed">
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
