import React from 'react';
import { Volume2, CheckCircle2, Sparkles } from 'lucide-react';
import { NounArticle, WordCategory } from '../types/models';
import { speakGerman } from '../services/tts';

export const ArticleBadge: React.FC<{ article: NounArticle; size?: 'sm' | 'md' }> = ({
  article,
  size = 'sm',
}) => {
  const colorMap: Record<NounArticle, string> = {
    der: 'bg-[#2563EB]/15 text-[#3B82F6] border-[#2563EB]/35',
    die: 'bg-[#E32B30]/15 text-[#F87171] border-[#E32B30]/35',
    das: 'bg-[#10B981]/15 text-[#34D399] border-[#10B981]/35',
  };

  return (
    <span
      className={`inline-flex items-center font-bold rounded-md border ${
        size === 'sm' ? 'px-1.5 py-0.5 text-xs' : 'px-2.5 py-0.5 text-sm'
      } ${colorMap[article]}`}
    >
      {article}
    </span>
  );
};

export const CategoryBadge: React.FC<{ category: WordCategory }> = ({
  category,
}) => {
  const styles: Record<WordCategory, string> = {
    verb: 'bg-[#E32B30]/12 text-[#E32B30] dark:text-[#F87171] border-[#E32B30]/30',
    noun: 'bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] border-[#2563EB]/30',
    adjective:
      'bg-[#FFB300]/15 text-[#B45309] dark:text-[#FFB300] border-[#FFB300]/35',
    other:
      'bg-[#64748B]/15 text-[#475569] dark:text-[#CBD5E1] border-[#64748B]/30',
  };

  const labels: Record<WordCategory, string> = {
    verb: 'Verb',
    noun: 'Noun',
    adjective: 'Adjective',
    other: 'Other',
  };

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${styles[category]}`}
    >
      {labels[category]}
    </span>
  );
};

export const MasteryMeter: React.FC<{
  progress: number;
  status: 'learning' | 'mastered';
  compact?: boolean;
}> = ({ progress, status, compact = false }) => {
  if (status === 'mastered' || progress >= 7) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Mastered (7/7)
      </span>
    );
  }

  return (
    <div
      className="inline-flex items-center gap-1.5"
      title={`Mastery progress: ${progress} of 7`}
    >
      <div className="flex items-center gap-0.5">
        {Array.from({ length: 7 }).map((_, idx) => (
          <span
            key={idx}
            className={`${compact ? 'w-1.5 h-2.5' : 'w-2 h-3'} rounded-xs transition-colors ${
              idx < progress
                ? progress >= 5
                  ? 'bg-[#10B981]'
                  : 'bg-[#FFB300]'
                : 'bg-[var(--border-subtle)]'
            }`}
          />
        ))}
      </div>
      <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums">
        {progress}/7
      </span>
    </div>
  );
};

export const NeedsEnrichmentBadge: React.FC = () => (
  <span
    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30"
    title="Saved offline — queued for Groq AI grammar & sentence enrichment"
  >
    <Sparkles className="w-3 h-3" />
    Queued for AI
  </span>
);

export const SpeakButton: React.FC<{
  text: string;
  rate?: number;
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}> = ({ text, rate = 0.95, label, size = 'sm', className = '' }) => {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        speakGerman(text, rate);
      }}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/25 active:scale-95 transition cursor-pointer ${
        size === 'sm' ? 'p-1.5 text-xs' : 'px-3 py-1.5 text-sm font-medium'
      } ${className}`}
      title={`Pronounce "${text}" in German`}
      aria-label={`Pronounce ${text}`}
    >
      <Volume2 className={size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
      {label && <span>{label}</span>}
    </button>
  );
};
