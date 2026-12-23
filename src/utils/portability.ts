import { z } from 'zod';
import {
  NounArticle,
  SyncEnvelope,
  SyncEnvelopeSchema,
  VerbAuxiliary,
  Word,
  WordCategory,
  WordSchema,
} from '../types/models';
import {
  capitalizeGermanNoun,
  normalizeForDuplicateCheck,
  splitLeadingArticle,
} from './german';
import { mergeSyncEnvelopes } from '../services/syncEngine';

export function serializeJsonBackup(envelope: SyncEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

export interface JsonImportSummary {
  mergedEnvelope: SyncEnvelope;
  wordsAdded: number;
  wordsUpdated: number;
  packsAdded: number;
}

export function parseAndMergeJsonBackup(
  rawJson: string,
  currentEnvelope: SyncEnvelope
): JsonImportSummary {
  const parsedRaw = JSON.parse(rawJson);

  let incomingEnvelope: SyncEnvelope;
  const fullCheck = SyncEnvelopeSchema.safeParse(parsedRaw);
  if (fullCheck.success) {
    incomingEnvelope = fullCheck.data;
  } else {
    const wordArrayCheck = z.array(WordSchema).safeParse(parsedRaw);
    if (!wordArrayCheck.success) {
      throw new Error(
        'Invalid JSON backup format. Expected a Deutsch Flash SyncEnvelope or Word[] JSON file.'
      );
    }
    incomingEnvelope = {
      schema_version: 1,
      last_synced_at: new Date().toISOString(),
      settings: currentEnvelope.settings,
      words: wordArrayCheck.data,
      sentence_packs: [],
    };
  }

  const existingWordMap = new Map(
    currentEnvelope.words.map((w) => [w.id, w])
  );
  const existingPackIds = new Set(
    currentEnvelope.sentence_packs.map((p) => p.id)
  );

  let wordsAdded = 0;
  let wordsUpdated = 0;
  for (const w of incomingEnvelope.words) {
    const prev = existingWordMap.get(w.id);
    if (!prev) {
      wordsAdded++;
    } else if (
      (Date.parse(w.updated_at) || 0) > (Date.parse(prev.updated_at) || 0)
    ) {
      wordsUpdated++;
    }
  }

  const packsAdded = incomingEnvelope.sentence_packs.filter(
    (p) => !existingPackIds.has(p.id)
  ).length;

  const mergedEnvelope = mergeSyncEnvelopes(currentEnvelope, incomingEnvelope);

  return {
    mergedEnvelope,
    wordsAdded,
    wordsUpdated,
    packsAdded,
  };
}

function escapeCsvCell(value: string | number | boolean | undefined): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CSV_EXPORT_HEADERS = [
  'category',
  'german',
  'article',
  'plural',
  'english',
  'auxiliary',
  'partizip_ii',
  'praeteritum',
  'is_separable',
  'ich',
  'du',
  'er_sie_es',
  'wir',
  'ihr',
  'sie_Sie',
  'progress',
  'status',
  'notes',
] as const;

export function serializeWordsToCsv(
  words: Word[],
  includeUtf8Bom = true
): string {
  const active = words.filter((w) => !w.is_deleted);
  const lines: string[] = [CSV_EXPORT_HEADERS.join(',')];

  for (const w of active) {
    const row = [
      w.category,
      w.german,
      w.noun_data?.article ?? '',
      w.noun_data?.plural ?? '',
      w.english.join('; '),
      w.verb_data?.auxiliary ?? '',
      w.verb_data?.partizip_ii ?? '',
      w.verb_data?.praeteritum ?? '',
      w.verb_data ? String(w.verb_data.is_separable) : '',
      w.verb_data?.conjugations.ich ?? '',
      w.verb_data?.conjugations.du ?? '',
      w.verb_data?.conjugations.er_sie_es ?? '',
      w.verb_data?.conjugations.wir ?? '',
      w.verb_data?.conjugations.ihr ?? '',
      w.verb_data?.conjugations.sie_Sie ?? '',
      w.progress,
      w.status,
      w.notes ?? '',
    ].map(escapeCsvCell);

    lines.push(row.join(','));
  }

  return (includeUtf8Bom ? '\uFEFF' : '') + lines.join('\r\n');
}

export function detectCsvDelimiter(csvText: string): ',' | ';' | '\t' {
  const clean = csvText.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] ?? '';
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semis = (firstLine.match(/;/g) ?? []).length;
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  if (tabs > commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

export function parseCsvMatrix(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

export interface CsvColumnMapping {
  germanCol: number;
  englishCol: number;
  categoryCol?: number;
  articleCol?: number;
  pluralCol?: number;
  auxiliaryCol?: number;
  partizipCol?: number;
  praeteritumCol?: number;
  isSeparableCol?: number;
  ichCol?: number;
  duCol?: number;
  erSieEsCol?: number;
  wirCol?: number;
  ihrCol?: number;
  sieSieCol?: number;
  progressCol?: number;
  notesCol?: number;
}

export function autoGuessCsvMapping(headers: string[]): CsvColumnMapping {
  const lower = headers.map((h) => h.toLowerCase().trim());
  const findIdx = (patterns: string[]): number | undefined => {
    const idx = lower.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));
    return idx >= 0 ? idx : undefined;
  };

  return {
    germanCol: findIdx(['german', 'deutsch', 'word', 'wort', 'front']) ?? 0,
    englishCol:
      findIdx(['english', 'englisch', 'translation', 'meaning', 'back']) ??
      Math.min(1, Math.max(0, headers.length - 1)),
    categoryCol: findIdx(['category', 'type', 'pos', 'wortart']),
    articleCol: findIdx(['article', 'gender', 'artikel']),
    pluralCol: findIdx(['plural']),
    auxiliaryCol: findIdx(['auxiliary', 'hilfsverb']),
    partizipCol: findIdx(['partizip_ii', 'partizip', 'past participle']),
    praeteritumCol: findIdx(['praeteritum', 'präteritum', 'simple past']),
    isSeparableCol: findIdx(['is_separable', 'separable', 'trennbar']),
    ichCol: lower.indexOf('ich') >= 0 ? lower.indexOf('ich') : undefined,
    duCol: lower.indexOf('du') >= 0 ? lower.indexOf('du') : undefined,
    erSieEsCol: findIdx(['er_sie_es', 'er/sie/es']),
    wirCol: lower.indexOf('wir') >= 0 ? lower.indexOf('wir') : undefined,
    ihrCol: lower.indexOf('ihr') >= 0 ? lower.indexOf('ihr') : undefined,
    sieSieCol: findIdx(['sie_sie', 'sie/sie']),
    progressCol: findIdx(['progress', 'mastery']),
    notesCol: findIdx(['notes', 'note', 'notizen']),
  };
}

function parseCategory(raw?: string, hasArticle?: boolean): WordCategory {
  const v = (raw ?? '').toLowerCase().trim();
  if (v.startsWith('verb') || v === 'v') return 'verb';
  if (v.startsWith('noun') || v.startsWith('nomen') || v === 'n') return 'noun';
  if (v.startsWith('adj')) return 'adjective';
  if (v === 'other' || v === 'adverb' || v === 'phrase') return 'other';
  if (hasArticle) return 'noun';
  return 'other';
}

export interface CsvImportPreviewResult {
  wordsToSave: Word[];
  duplicatesSkipped: number;
  flaggedForEnrichment: number;
}

export function buildWordsFromCsvRows(params: {
  dataRows: string[][];
  mapping: CsvColumnMapping;
  existingWords: Word[];
  skipDuplicates: boolean;
}): CsvImportPreviewResult {
  const { dataRows, mapping, existingWords, skipDuplicates } = params;
  const now = new Date().toISOString();

  const existingNormSet = new Set(
    existingWords
      .filter((w) => !w.is_deleted)
      .map((w) => normalizeForDuplicateCheck(w.german))
  );

  const wordsToSave: Word[] = [];
  let duplicatesSkipped = 0;
  let flaggedForEnrichment = 0;

  for (const row of dataRows) {
    const rawGerman = (row[mapping.germanCol] ?? '').trim();
    const rawEnglish = (row[mapping.englishCol] ?? '').trim();
    if (!rawGerman || !rawEnglish) continue;

    const norm = normalizeForDuplicateCheck(rawGerman);
    if (skipDuplicates && existingNormSet.has(norm)) {
      duplicatesSkipped++;
      continue;
    }

    const parsedGerman = splitLeadingArticle(rawGerman);
    const rawArtCell =
      mapping.articleCol !== undefined
        ? (row[mapping.articleCol] ?? '').toLowerCase().trim()
        : '';
    const validArticle: NounArticle | undefined =
      rawArtCell === 'der' || rawArtCell === 'die' || rawArtCell === 'das'
        ? rawArtCell
        : parsedGerman.article;

    const category = parseCategory(
      mapping.categoryCol !== undefined ? row[mapping.categoryCol] : undefined,
      Boolean(validArticle)
    );

    const english = rawEnglish
      .split(/[;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (english.length === 0) continue;

    const cleanGerman =
      category === 'noun'
        ? capitalizeGermanNoun(parsedGerman.stem)
        : rawGerman;

    const plural =
      mapping.pluralCol !== undefined ? (row[mapping.pluralCol] ?? '').trim() : '';
    const partizip =
      mapping.partizipCol !== undefined
        ? (row[mapping.partizipCol] ?? '').trim()
        : '';
    const praeteritum =
      mapping.praeteritumCol !== undefined
        ? (row[mapping.praeteritumCol] ?? '').trim()
        : '';
    const rawAux =
      mapping.auxiliaryCol !== undefined
        ? (row[mapping.auxiliaryCol] ?? '').toLowerCase().trim()
        : '';
    const auxiliary: VerbAuxiliary = rawAux === 'sein' ? 'sein' : 'haben';
    const isSeparable =
      mapping.isSeparableCol !== undefined
        ? /^(true|1|yes|ja)$/i.test((row[mapping.isSeparableCol] ?? '').trim())
        : false;

    const ich =
      mapping.ichCol !== undefined ? (row[mapping.ichCol] ?? '').trim() : '';
    const du =
      mapping.duCol !== undefined ? (row[mapping.duCol] ?? '').trim() : '';
    const er_sie_es =
      mapping.erSieEsCol !== undefined
        ? (row[mapping.erSieEsCol] ?? '').trim()
        : '';
    const wir =
      mapping.wirCol !== undefined ? (row[mapping.wirCol] ?? '').trim() : '';
    const ihr =
      mapping.ihrCol !== undefined ? (row[mapping.ihrCol] ?? '').trim() : '';
    const sie_Sie =
      mapping.sieSieCol !== undefined
        ? (row[mapping.sieSieCol] ?? '').trim()
        : '';

    const rawProg =
      mapping.progressCol !== undefined
        ? Number(row[mapping.progressCol] ?? '0')
        : 0;
    const progress = Number.isFinite(rawProg)
      ? Math.max(0, Math.min(7, Math.round(rawProg)))
      : 0;
    const status = progress >= 7 ? 'mastered' : 'learning';

    const notes =
      mapping.notesCol !== undefined
        ? (row[mapping.notesCol] ?? '').trim() || undefined
        : undefined;

    const hasCompleteVerbData =
      category === 'verb' && Boolean(partizip && ich && er_sie_es);
    const hasCompleteNounData =
      category === 'noun' && Boolean(validArticle && plural);

    // FR-7.3 Flag imported rows lacking full grammar or sentences for batch AI enrichment
    const needsEnrichment =
      (category === 'verb' && !hasCompleteVerbData) ||
      (category === 'noun' && !hasCompleteNounData) ||
      category === 'other' ||
      category === 'adjective';

    if (needsEnrichment) flaggedForEnrichment++;

    const word: Word = {
      id: crypto.randomUUID(),
      category,
      german: cleanGerman,
      english,
      progress,
      status,
      noun_data:
        category === 'noun'
          ? {
              article: validArticle ?? 'das',
              plural: plural || '',
            }
          : undefined,
      verb_data:
        category === 'verb'
          ? {
              auxiliary,
              partizip_ii: partizip,
              praeteritum,
              is_separable: isSeparable,
              conjugations: { ich, du, er_sie_es, wir, ihr, sie_Sie },
            }
          : undefined,
      notes,
      cached_sentences: [],
      needs_ai_enrichment: needsEnrichment,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    };

    wordsToSave.push(word);
    existingNormSet.add(norm);
  }

  return {
    wordsToSave,
    duplicatesSkipped,
    flaggedForEnrichment,
  };
}
