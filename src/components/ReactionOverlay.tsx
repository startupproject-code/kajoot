import React from 'react';
import { Sparkles } from 'lucide-react';
import { REACTION_EMOJIS, ReactionEmoji } from '../shared/types';
import { FloatingReactionBubble } from '../utils/lobbyTools';

interface ReactionFloatingStageProps {
  reactions: FloatingReactionBubble[];
}

export const ReactionFloatingStage: React.FC<ReactionFloatingStageProps> = ({
  reactions,
}) => {
  if (reactions.length === 0) return null;

  return (
    <div
      aria-live="off"
      data-testid="reaction-floating-stage"
      className="pointer-events-none fixed inset-x-0 bottom-4 top-20 z-40 overflow-hidden"
    >
      {reactions.map((item) => (
        <div
          key={item.key}
          data-testid="floating-reaction-bubble"
          style={
            {
              left: `${item.lanePercent}%`,
              bottom: '18px',
              '--reaction-drift': `${item.driftPx}px`,
            } as React.CSSProperties
          }
          className="absolute -translate-x-1/2 animate-reaction-float flex flex-col items-center gap-1 select-none"
        >
          <span className="text-4xl sm:text-5xl drop-shadow-[0_6px_16px_rgba(0,0,0,0.45)] leading-none">
            {item.emoji}
          </span>
          <span className="max-w-[132px] truncate rounded-full bg-slate-950/85 border border-white/15 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-md">
            {item.playerName}
          </span>
        </div>
      ))}
    </div>
  );
};

interface PlayerReactionBarProps {
  onSend: (emoji: ReactionEmoji) => void;
  cooldownRemainingMs: number;
  disabled?: boolean;
}

export const PlayerReactionBar: React.FC<PlayerReactionBarProps> = ({
  onSend,
  cooldownRemainingMs,
  disabled = false,
}) => {
  const isCoolingDown = cooldownRemainingMs > 0;

  return (
    <section
      data-testid="player-reaction-bar"
      aria-label="ส่งรีแอคชั่นให้กำลังใจเพื่อนร่วมห้อง"
      className="w-full rounded-2xl bg-slate-800/85 border border-slate-700/90 px-3.5 py-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-200">
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          <span>ส่งรีแอคชั่นขึ้นหน้าจอ</span>
        </div>
        {isCoolingDown && (
          <span
            data-testid="player-reaction-cooldown"
            className="text-[11px] font-mono tabular-nums text-indigo-300"
          >
            รอ {(cooldownRemainingMs / 1000).toFixed(1)} วิ
          </span>
        )}
      </div>

      <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-testid={`reaction-btn-${emoji}`}
            aria-label={`ส่งอิโมจิ ${emoji}`}
            disabled={disabled || isCoolingDown}
            onClick={() => onSend(emoji)}
            className="min-h-[44px] rounded-xl bg-slate-900/90 hover:bg-slate-700 active:scale-95 border border-slate-700 hover:border-indigo-400/60 flex items-center justify-center text-2xl transition-all disabled:opacity-55 disabled:cursor-not-allowed"
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        ))}
      </div>
    </section>
  );
};
