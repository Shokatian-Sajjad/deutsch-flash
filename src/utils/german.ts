import {
  GradingOutcome,
  GradingResult,
  NounArticle,
  Word,
} from '../types/models';

const ARTICLE_REGEX = /^(der|die|das)\s+(.+)$/i;

export function splitLeadingArticle(raw: string): {
  article?: NounArticle;
  stem: string;
} {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  const match = trimmed.match(ARTICLE_REGEX);
  if (!match) {
    return { stem: trimmed };
  }
  return {
    article: match[1].toLowerCase() as NounArticle,
    stem: match[2].trim(),
  };
}

export function capitalizeGermanNoun(stem: string): string {
  const clean = stem.trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function normalizeForDuplicateCheck(raw: string): string {
  const { stem } = splitLeadingArticle(raw);
  return stem.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeUmlauts(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getAlphabeticalSortKey(word: Word): string {
  const { stem } = splitLeadingArticle(word.german);
  return stem
    .toLowerCase()
    .replace(/ä/g, 'a~')
    .replace(/ö/g, 'o~')
    .replace(/ü/g, 'u~')
    .replace(/ß/g, 'ss');
}

export function formatWordGermanDisplay(
  word: Pick<Word, 'category' | 'german' | 'noun_data'>,
  includeArticle = true
): string {
  const { stem } = splitLeadingArticle(word.german);
  if (word.category === 'noun') {
    const nounStem = capitalizeGermanNoun(stem);
    if (includeArticle && word.noun_data?.article) {
      return `${word.noun_data.article} ${nounStem}`;
    }
    return nounStem;
  }
  return word.german.trim();
}

export function applyMasteryOutcome(
  word: Word,
  outcome: GradingOutcome,
  nowIso = new Date().toISOString()
): Word {
  let nextProgress = word.progress;
  if (outcome === 'correct') {
    nextProgress = Math.min(7, word.progress + 1);
  } else if (outcome === 'incorrect') {
    nextProgress = Math.max(0, word.progress - 1);
  }
  // 'lenient_article_warning' preserves progress unchanged (0 delta)

  const nextStatus = nextProgress >= 7 ? 'mastered' : 'learning';
  return {
    ...word,
    progress: nextProgress,
    status: nextStatus,
    updated_at: nowIso,
  };
}

export function resetWordMastery(
  word: Word,
  nowIso = new Date().toISOString()
): Word {
  return {
    ...word,
    progress: 0,
    status: 'learning',
    updated_at: nowIso,
  };
}

function cleanEnglishCandidate(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.,!?;:'"“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripEnglishLeadingModifiers(raw: string): string {
  return raw.replace(/^(to|the|a|an)\s+/i, '').trim();
}

function stemsMatch(
  userText: string,
  targetText: string,
  allowUmlautFallback = true
): boolean {
  const a = userText.trim().toLowerCase().replace(/\s+/g, ' ');
  const b = targetText.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!a || !b) return false;
  if (a === b) return true;
  if (allowUmlautFallback && normalizeUmlauts(a) === normalizeUmlauts(b)) {
    return true;
  }
  return false;
}

export function gradeOfflineTranslation(params: {
  word: Word;
  direction: 'de_to_en' | 'en_to_de';
  userAnswer: string;
  allowUmlautFallback?: boolean;
}): GradingResult {
  const {
    word,
    direction,
    userAnswer,
    allowUmlautFallback = true,
  } = params;

  const trimmed = userAnswer.trim();

  if (direction === 'en_to_de') {
    const expectedDisplay = formatWordGermanDisplay(word, true);
    if (!trimmed) {
      return {
        outcome: 'incorrect',
        expectedDisplay,
        feedback: `Expected "${expectedDisplay}".`,
      };
    }

    if (word.category === 'noun' && word.noun_data?.article) {
      const expectedArticle = word.noun_data.article;
      const expectedStem = capitalizeGermanNoun(splitLeadingArticle(word.german).stem);
      const parsedUser = splitLeadingArticle(trimmed);

      const nounMatches = stemsMatch(
        parsedUser.stem,
        expectedStem,
        allowUmlautFallback
      );

      if (nounMatches && parsedUser.article === expectedArticle) {
        return {
          outcome: 'correct',
          expectedDisplay,
          feedback: `Richtig! "${expectedDisplay}" (+1 mastery).`,
        };
      }

      if (nounMatches && parsedUser.article !== expectedArticle) {
        const wroteLabel = parsedUser.article
          ? `"${parsedUser.article} ${expectedStem}"`
          : `"${expectedStem}" (without article)`;
        return {
          outcome: 'lenient_article_warning',
          expectedDisplay,
          correctedAnswer: expectedDisplay,
          feedback: `Noun "${expectedStem}" is right, but remember the article is "${expectedArticle}" (${expectedDisplay}) — you wrote ${wroteLabel}. Progress unchanged (0).`,
        };
      }

      return {
        outcome: 'incorrect',
        expectedDisplay,
        feedback: `Not quite. The correct German noun is "${expectedDisplay}" (-1 mastery).`,
      };
    }

    // Non-noun EN -> DE
    const userCleaned = trimmed.replace(/[.,!?]+$/, '').trim();
    const targetCleaned = word.german.trim();
    if (stemsMatch(userCleaned, targetCleaned, allowUmlautFallback)) {
      return {
        outcome: 'correct',
        expectedDisplay,
        feedback: `Richtig! "${expectedDisplay}" (+1 mastery).`,
      };
    }

    // Also allow optional "sich " handling if target has reflexive pronoun
    return {
      outcome: 'incorrect',
      expectedDisplay,
      feedback: `Expected "${expectedDisplay}" (-1 mastery).`,
    };
  }

  // DE -> EN grading
  const expectedDisplay = word.english.join(', ');
  if (!trimmed) {
    return {
      outcome: 'incorrect',
      expectedDisplay,
      feedback: `Expected "${expectedDisplay}".`,
    };
  }

  const userNorm = cleanEnglishCandidate(trimmed);
  const userCore = stripEnglishLeadingModifiers(userNorm);

  // Expand slash/semicolon/comma variants in stored English meanings
  const acceptedCandidates: string[] = [];
  for (const meaning of word.english) {
    acceptedCandidates.push(meaning);
    for (const part of meaning.split(/[/;]/)) {
      if (part.trim()) acceptedCandidates.push(part.trim());
    }
  }

  for (const candidate of acceptedCandidates) {
    const candNorm = cleanEnglishCandidate(candidate);
    const candCore = stripEnglishLeadingModifiers(candNorm);
    if (
      (candNorm && userNorm === candNorm) ||
      (candCore && userCore === candCore)
    ) {
      return {
        outcome: 'correct',
        expectedDisplay,
        feedback: `Correct! Accepted "${trimmed}" (+1 mastery).`,
      };
    }
  }

  return {
    outcome: 'incorrect',
    expectedDisplay,
    feedback: `Local match did not recognize "${trimmed}". Reference: "${expectedDisplay}". Use Override if your synonym is valid!`,
  };
}

export function buildClozePrompt(
  germanSentence: string,
  blankTarget: string
): string {
  if (!blankTarget.trim()) return germanSentence;
  if (germanSentence.includes('___')) return germanSentence;
  const escaped = blankTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRegex = new RegExp(`(^|[^\\p{L}])(${escaped})(?=[^\\p{L}]|$)`, 'iu');
  if (wordRegex.test(germanSentence)) {
    return germanSentence.replace(wordRegex, '$1_____');
  }
  return germanSentence.replace(new RegExp(escaped, 'i'), '_____');
}

export function gradeClozeAnswer(
  userAnswer: string,
  blankTarget: string,
  allowUmlautFallback = true
): boolean {
  const cleanedUser = userAnswer.trim().replace(/[.,!?;:]+$/, '');
  const cleanedTarget = blankTarget.trim().replace(/[.,!?;:]+$/, '');
  return stemsMatch(cleanedUser, cleanedTarget, allowUmlautFallback);
}
