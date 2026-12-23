import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  CefrLevel,
  GradingOutcome,
  SentencePack,
  TranslationDirection,
  Word,
} from '../types/models';
import {
  FullSentenceGrade,
  gradeFullSentenceWithGroq,
} from '../services/groq';
import { formatWordGermanDisplay } from '../utils/german';
import { GermanCharBar } from './GermanCharBar';
import { SpeakButton } from './WordBadges';

interface TenSentencePackSessionProps {
  pack: SentencePack;
  wordsById: Map<string, Word>;
  directionPref: TranslationDirection;
  cefrLevel: CefrLevel;
  groqModel: string;
  ttsRate: number;
  isOnline: boolean;
  hasGroqKey: boolean;
  onApplyWordOutcome: (wordId: string, outcome: GradingOutcome) => Promise<void>;
  onCompletePack: (packId: string, scorePercent: number) => Promise<void>;
  onExit: () => void;
}

interface CompletedItemRecord {
  index: number;
  isCorrect: boolean;
  score: number;
  userAnswer: string;
  reference: string;
  feedback: string;
  targetWordId: string;
  wordCreditApplied: 'plus' | 'minus' | 'none';
}

export const TenSentencePackSession: React.FC<TenSentencePackSessionProps> = ({
  pack,
  wordsById,
  directionPref,
  cefrLevel,
  groqModel,
  ttsRate,
  isOnline,
  hasGroqKey,
  onApplyWordOutcome,
  onCompletePack,
  onExit,
}) => {
  const [idx, setIdx] = useState(0);
  const [itemDirections] = useState<Array<'de_to_en' | 'en_to_de'>>(() =>
    pack.items.map((_, i) =>
      directionPref === 'random'
        ? i % 2 === 0
          ? 'de_to_en'
          : 'en_to_de'
        : directionPref
    )
  );

  const [typed, setTyped] = useState('');
  const [isGrading, setIsGrading] = useState(false);
  const [aiGrade, setAiGrade] = useState<FullSentenceGrade | null>(null);
  const [submittedOffline, setSubmittedOffline] = useState(false);
  const [offlineSelfCorrect, setOfflineSelfCorrect] = useState<boolean | null>(
    null
  );
  // FR-4.6: Optional +1/-1 vocabulary progress credit toggle
  const [applyVocabCredit, setApplyVocabCredit] = useState<'plus' | 'minus' | 'none'>('none');
  const [records, setRecords] = useState<CompletedItemRecord[]>([]);
  const [isFinished, setIsFinished] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const currentItem = pack.items[idx];
  const currentDir = itemDirections[idx] ?? 'de_to_en';
  const targetWord = wordsById.get(currentItem?.target_word_id ?? '');
  const targetWordLabel = targetWord
    ? formatWordGermanDisplay(targetWord, true)
    : currentItem?.target_word_german ?? 'Vocabulary target';

  const sourceText =
    currentDir === 'de_to_en' ? currentItem?.german : currentItem?.english;
  const referenceText =
    currentDir === 'de_to_en' ? currentItem?.english : currentItem?.german;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!typed.trim() || !currentItem) return;

    if (isOnline && hasGroqKey) {
      setIsGrading(true);
      try {
        const res = await gradeFullSentenceWithGroq({
          sourceSentence: sourceText,
          referenceTranslation: referenceText,
          targetWordDisplay: targetWordLabel,
          direction: currentDir,
          userTranslation: typed,
          cefrLevel,
          model: groqModel,
        });
        setAiGrade(res);
        setApplyVocabCredit(res.targetWordRecalled ? 'plus' : 'none');
        return;
      } catch {
        // Fall through seamlessly to offline reference self-grade if Groq errors
      } finally {
        setIsGrading(false);
      }
    }

    setSubmittedOffline(true);
    setOfflineSelfCorrect(true);
    setApplyVocabCredit('none');
  };

  const handleNext = async () => {
    if (!currentItem) return;

    const isCorrect = aiGrade
      ? aiGrade.isCorrect
      : Boolean(offlineSelfCorrect);
    const score = aiGrade ? aiGrade.score : isCorrect ? 100 : 0;

    if (targetWord && applyVocabCredit !== 'none') {
      await onApplyWordOutcome(
        targetWord.id,
        applyVocabCredit === 'plus' ? 'correct' : 'incorrect'
      );
    }

    const nextRecords: CompletedItemRecord[] = [
      ...records,
      {
        index: idx,
        isCorrect,
        score,
        userAnswer: typed.trim(),
        reference: aiGrade?.correctedSentence ?? referenceText,
        feedback:
          aiGrade?.feedback ??
          (isCorrect ? 'Self-graded correct.' : 'Self-graded for review.'),
        targetWordId: currentItem.target_word_id,
        wordCreditApplied: applyVocabCredit,
      },
    ];
    setRecords(nextRecords);

    if (idx + 1 >= pack.items.length) {
      const avgScore = Math.round(
        nextRecords.reduce((acc, r) => acc + r.score, 0) / nextRecords.length
      );
      await onCompletePack(pack.id, avgScore);
      setIsFinished(true);
      return;
    }

    setIdx((prev) => prev + 1);
    setTyped('');
    setAiGrade(null);
    setSubmittedOffline(false);
    setOfflineSelfCorrect(null);
    setApplyVocabCredit('none');
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  if (isFinished) {
    const avgScore = Math.round(
      records.reduce((acc, r) => acc + r.score, 0) / Math.max(1, records.length)
    );
    const correctCount = records.filter((r) => r.isCorrect).length;

    return (
      <div className="max-w-2xl mx-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-[#FFB300]/15 text-[#FFB300] flex items-center justify-center mx-auto">
            <Trophy className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-bold">
            10-Sentence Pack Complete!
          </h2>
          <p className="text-sm text-[var(--text-muted)]">
            CEFR {pack.cefr_level} · {correctCount}/{records.length} sentences accurate · Pack Score:{' '}
            <strong className="text-[#10B981]">{avgScore}%</strong>
          </p>
        </div>

        <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
          {records.map((rec, i) => (
            <div
              key={i}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs space-y-1"
            >
              <div className="flex items-center justify-between font-semibold">
                <span>Sentence #{i + 1}</span>
                <span
                  className={
                    rec.isCorrect ? 'text-[#10B981]' : 'text-[#F59E0B]'
                  }
                >
                  {rec.score}%
                </span>
              </div>
              <p className="text-[var(--text-secondary)]">
                Your answer: {rec.userAnswer}
              </p>
              <p className="text-[#10B981]">Reference: {rec.reference}</p>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onExit}
          className="w-full py-3 rounded-xl font-semibold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 cursor-pointer"
        >
          Back to Practice Hub
        </button>
      </div>
    );
  }

  const hasGradedState = Boolean(aiGrade) || submittedOffline;

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Exit Pack
        </button>
        <div className="text-xs font-semibold text-[var(--text-muted)]">
          Sentence {idx + 1} of {pack.items.length} · CEFR {pack.cefr_level}
          {pack.is_stale ? ' (Cached Stale Pack)' : ''}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
        <div
          className="h-full bg-[#FFB300] transition-all duration-300"
          style={{ width: `${((idx + 1) / pack.items.length) * 100}%` }}
        />
      </div>

      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-5 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#E32B30]/15 text-[#F87171]">
            {currentDir === 'de_to_en'
              ? 'Translate German → English'
              : 'Translate English → German'}
          </span>
          {currentDir === 'de_to_en' && (
            <SpeakButton
              text={currentItem.german}
              rate={ttsRate}
              label="Listen"
            />
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xl font-bold leading-snug text-[var(--text-primary)]">
            {sourceText}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Embedded target vocabulary:{' '}
            <strong className="text-[#FFB300]">
              {currentDir === 'de_to_en'
                ? targetWordLabel
                : targetWord?.english.join(', ') ?? targetWordLabel}
            </strong>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <textarea
            ref={textareaRef}
            rows={3}
            disabled={hasGradedState || isGrading}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={
              currentDir === 'de_to_en'
                ? 'Type the complete English translation...'
                : 'Tippe die vollständige deutsche Übersetzung...'
            }
            className="w-full px-4 py-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB] disabled:opacity-75"
          />

          {currentDir === 'en_to_de' && !hasGradedState && (
            <GermanCharBar
              inputRef={textareaRef}
              onInsert={(ch) => setTyped((p) => p + ch)}
            />
          )}

          {!hasGradedState && (
            <button
              type="submit"
              disabled={!typed.trim() || isGrading}
              className="w-full py-3 rounded-xl font-semibold text-sm bg-[#E32B30] text-white hover:bg-[#E32B30]/90 disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {isGrading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Groq AI Grading Sentence...</span>
                </>
              ) : isOnline && hasGroqKey ? (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Check Translation with AI</span>
                </>
              ) : (
                <span>Reveal Reference Translation (Offline)</span>
              )}
            </button>
          )}
        </form>

        {/* Graded Feedback Panel */}
        {hasGradedState && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-4 space-y-4">
            {aiGrade ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 text-sm font-bold ${
                      aiGrade.isCorrect ? 'text-[#10B981]' : 'text-[#F59E0B]'
                    }`}
                  >
                    {aiGrade.isCorrect ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <XCircle className="w-4 h-4" />
                    )}
                    {aiGrade.isCorrect
                      ? `Accurate Translation (${aiGrade.score}%)`
                      : `Needs Polish (${aiGrade.score}%)`}
                  </span>
                  <SpeakButton
                    text={currentItem.german}
                    rate={ttsRate}
                    label="Hear German"
                  />
                </div>
                <p className="text-sm text-[var(--text-primary)]">
                  <span className="text-[var(--text-muted)]">Reference: </span>
                  <strong>{aiGrade.correctedSentence}</strong>
                </p>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {aiGrade.feedback}
                </p>
              </div>
            ) : (
              /* Offline Self-Grade Mode */
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Cached Reference Translation
                  </span>
                  <SpeakButton
                    text={currentItem.german}
                    rate={ttsRate}
                    label="Hear German"
                  />
                </div>
                <p className="text-base font-semibold text-[#10B981]">
                  {referenceText}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-[var(--text-muted)]">
                    Self-grade this sentence:
                  </span>
                  <button
                    type="button"
                    onClick={() => setOfflineSelfCorrect(true)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                      offlineSelfCorrect === true
                        ? 'bg-[#10B981] text-white border-[#10B981]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    I Got It Right
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfflineSelfCorrect(false)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                      offlineSelfCorrect === false
                        ? 'bg-[#EF4444] text-white border-[#EF4444]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    Missed It
                  </button>
                </div>
              </div>
            )}

            {/* FR-4.6 Optional per-word vocabulary mastery interaction */}
            {targetWord && (
              <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--text-secondary)]">
                  Target word <strong>{targetWordLabel}</strong> ({targetWord.progress}/7):
                </span>
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] overflow-hidden text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setApplyVocabCredit('plus')}
                    className={`px-2.5 py-1 cursor-pointer ${
                      applyVocabCredit === 'plus'
                        ? 'bg-[#10B981] text-white'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    Recalled (+1)
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyVocabCredit('none')}
                    className={`px-2.5 py-1 border-x border-[var(--border-subtle)] cursor-pointer ${
                      applyVocabCredit === 'none'
                        ? 'bg-[#64748B] text-white'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    No Change (0)
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyVocabCredit('minus')}
                    className={`px-2.5 py-1 cursor-pointer ${
                      applyVocabCredit === 'minus'
                        ? 'bg-[#EF4444] text-white'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    Missed (-1)
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleNext}
              className="w-full py-2.5 rounded-xl font-semibold text-sm bg-[#2563EB] text-white hover:bg-[#2563EB]/90 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>
                {idx + 1 >= pack.items.length
                  ? 'Finish 10-Sentence Pack'
                  : 'Next Sentence'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
