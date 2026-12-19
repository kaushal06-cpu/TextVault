export type FileCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'text'
  | 'archive'
  | 'unknown';

export type OutputFormat = 'json' | 'yaml' | 'markdown' | 'txt';

export interface VaultHeader {
  format: 'textvault-package';
  schemaVersion: '1.0.0';
  appVersion: '1.0.0';
  createdAt: string;
  filename: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  lastModified: string;
  compression: 'gzip' | 'none';
  compressedSizeBytes: number;
  encoding: 'base64';
  chunkSize: number;
  chunkCount: number;
  sha256: string;
  compressedSha256: string;
  encrypted: boolean;
}

export interface VaultChunk {
  index: number;
  length: number;
  sha256: string;
  data: string;
}

export interface EncryptionEnvelope {
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface VaultLayerA {
  type: 'lossless-archive';
  compression: 'gzip' | 'none';
  originalSizeBytes: number;
  compressedSizeBytes: number;
  sha256: string;
  chunkCount: number;
  chunks: VaultChunk[];
  encryption?: EncryptionEnvelope;
}

export interface ImageExtractedContent {
  dimensions?: { width: number; height: number; aspectRatio: string };
  colorProfile?: string;
  dominantColors?: Array<{ hex: string; percentage: number }>;
  exif?: Record<string, string | number | boolean>;
  ocrText?: string;
  sceneDescription?: string;
  detectedObjects?: Array<{ label: string; count: number }>;
  faceCount?: number;
  source: 'local' | 'local+ai';
}

export interface VideoExtractedContent {
  container?: string;
  codec?: string;
  durationSeconds?: number;
  resolution?: { width: number; height: number };
  fps?: number;
  bitrateKbps?: number;
  audioTracks?: Array<{ index: number; language?: string; codec?: string }>;
  subtitles?: Array<{ start: string; end: string; text: string }>;
  transcript?: Array<{ timestamp: string; text: string }>;
  keyframes?: Array<{ timestamp: string; description: string }>;
  metadata?: Record<string, string | number>;
  source: 'local' | 'local+ai';
}

export interface AudioExtractedContent {
  durationSeconds?: number;
  sampleRate?: number;
  channels?: number;
  bitrateKbps?: number;
  tags?: Record<string, string>;
  transcript?: Array<{ timestamp: string; text: string }>;
  summary?: string;
  source: 'local' | 'local+ai';
}

export interface DocumentTable {
  sheetOrTitle: string;
  headers: string[];
  rows: string[][];
}

export interface DocumentExtractedContent {
  pageCount?: number;
  slideCount?: number;
  sheetNames?: string[];
  properties?: Record<string, string | number>;
  headings?: string[];
  text?: string;
  tables?: DocumentTable[];
  fonts?: string[];
  pageSize?: { width: number; height: number; unit: string };
  hyperlinks?: string[];
  comments?: string[];
  embeddedImages?: Array<{ name: string; sizeBytes?: number; description?: string }>;
  ocrApplied?: boolean;
  summary?: string;
  source: 'local' | 'local+ai';
}

export interface ArchiveExtractedContent {
  entryCount: number;
  entries: Array<{ name: string; sizeBytes: number; compressedBytes: number; isDirectory: boolean }>;
  summary: string;
  source: 'local';
}

export interface UnknownExtractedContent {
  magicBytesHex: string;
  detectedSignature: string;
  hexPreview: string;
  extractableStrings: string[];
  entropyEstimate: number;
  source: 'local';
}

export type LayerBDetails =
  | ImageExtractedContent
  | VideoExtractedContent
  | AudioExtractedContent
  | DocumentExtractedContent
  | ArchiveExtractedContent
  | UnknownExtractedContent;

export interface VaultLayerB {
  type: 'extracted-content';
  category: FileCategory;
  summary: string;
  extractedAt: string;
  aiEnhanced: boolean;
  details: LayerBDetails;
}

export interface VaultPackage {
  header: VaultHeader;
  layerA?: VaultLayerA;
  layerB: VaultLayerB;
}

export interface ChunkIssue {
  index: number;
  kind: 'missing' | 'corrupted' | 'duplicate' | 'length-mismatch';
  expectedSha256?: string;
  actualSha256?: string;
  message: string;
}

export interface VerificationReport {
  valid: boolean;
  mode: 'exact' | 'encrypted' | 'content-only' | 'damaged';
  headerValid: boolean;
  wholeFileMatch: boolean;
  expectedSha256?: string;
  actualSha256?: string;
  chunkCountExpected: number;
  chunkCountFound: number;
  validChunkIndices: number[];
  chunkIssues: ChunkIssue[];
  detectedFormat: OutputFormat | 'unknown';
  guidance: string[];
}

export interface RestoredFileResult {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  category: FileCategory;
  sha256: string;
  isExact: boolean;
  approximationNote?: string;
  verification: VerificationReport;
}

export interface HistoryEntry {
  id: string;
  createdAt: string;
  filename: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  compressedSizeBytes: number;
  sha256: string;
  chunkCount: number;
  encrypted: boolean;
  aiEnhanced: boolean;
  tags: string[];
  favorite: boolean;
  summary: string;
  format: OutputFormat;
  packageData: VaultPackage;
  serializedPreview: string;
}

export type HistoryMeta = Omit<HistoryEntry, 'packageData'>;

export interface BatchJob {
  id: string;
  file: File;
  filename: string;
  sizeBytes: number;
  category: FileCategory;
  status: 'queued' | 'processing' | 'paused' | 'done' | 'cancelled' | 'error';
  progress: number;
  stage: string;
  error?: string;
  result?: VaultPackage;
}
