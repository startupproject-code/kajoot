import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Flame, Swords, Trophy } from 'lucide-react';
import { FIREWORKS_DURATION_MS } from '../shared/podiumAssets';
import { PlayerPublic } from '../shared/types';
import {
  TEAM_SHOWCASE_ASSETS,
  TEAM_SHOWCASE_TIMINGS,
  buildShowcaseTeamSummary,
  computeTeamBarChartState,
} from '../utils/showcaseLogic';
import { soundFx } from '../utils/soundFx';
import { FireworksOverlay } from './FireworksOverlay';

interface TeamWinnerShowcaseStageProps {
  players: PlayerPublic[];
  muted: boolean;
  onComplete: () => void;
}

export const TeamWinnerShowcaseStage: React.FC<TeamWinnerShowcaseStageProps> = ({
  players,
  muted,
  onComplete,
}) => {
  const summary = useMemo(() => buildShowcaseTeamSummary(players), [players]);
  const [progress, setProgress] = useState(0);
  const [fireworksBurstKey, setFireworksBurstKey] = useState(0);

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const fanfarePlayedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let nextStepTimer = 0;

    const startDelayTimer = window.setTimeout(() => {
      if (cancelled) return;
      const animStart = performance.now();

      const step = () => {
        if (cancelled) return;
        const elapsed = performance.now() - animStart;
        const nextProgress = Math.min(1, elapsed / TEAM_SHOWCASE_TIMINGS.BAR_ANIMATION_MS);
        setProgress(nextProgress);

        if (nextProgress >= 1) {
          if (!fanfarePlayedRef.current) {
            fanfarePlayedRef.current = true;
            setFireworksBurstKey((k) => k + 1);
            if (!mutedRef.current) {
              soundFx.playPodiumFanfare();
            }
          }

          nextStepTimer = window.setTimeout(() => {
            if (!cancelled) {
              onCompleteRef.current();
            }
          }, TEAM_SHOWCASE_TIMINGS.CELEBRATION_HOLD_MS);
          return;
        }

        rafId = window.requestAnimationFrame(step);
      };

      rafId = window.requestAnimationFrame(step);
    }, TEAM_SHOWCASE_TIMINGS.INITIAL_WAIT_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(startDelayTimer);
      window.cancelAnimationFrame(rafId);
      if (nextStepTimer) window.clearTimeout(nextStepTimer);
    };
  }, []);

  const chartState = useMemo(
    () =>
      computeTeamBarChartState({
        redScore: summary.red.totalScore,
        blueScore: summary.blue.totalScore,
        progress,
      }),
    [summary.red.totalScore, summary.blue.totalScore, progress]
  );

  const redWon = chartState.settled && chartState.winner === 'red';
  const blueWon = chartState.settled && chartState.winner === 'blue';
  const isTie = chartState.settled && chartState.winner === 'tie';

  const redScoreBottomCss = `clamp(0%, calc(${chartState.redHeightPercent}% - 14px), 86%)`;
  const blueScoreBottomCss = `clamp(0%, calc(${chartState.blueHeightPercent}% - 14px), 86%)`;

  return (
    <section
      data-testid="team-winner-showcase-stage"
      data-settled={chartState.settled ? 'true' : 'false'}
      data-winner={chartState.winner}
      className="rounded-3xl bg-slate-800/60 border border-slate-700/80 p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-center justify-center gap-2">
        <Swords className="w-6 h-6 text-amber-400 shrink-0" />
        <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
          ประกาศผลคะแนนรวม Team Battle
        </h3>
      </div>

      {/* Spotlight Team Battle Bar Chart Arena */}
      <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden border border-slate-700/80 bg-[#080f1c] shadow-2xl select-none">
        <img
          src={TEAM_SHOWCASE_ASSETS.background}
          alt="เวทีประกาศผลทีมผู้ชนะ"
          decoding="async"
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />

        {/* Subtle floor depth contrast band */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[25%] bg-gradient-to-t from-slate-950/95 via-slate-950/50 to-transparent"
        />

        {/* Top Headline / Winner Announcement */}
        <div className="pointer-events-none absolute top-3 sm:top-4 inset-x-4 z-30 flex flex-col items-center text-center">
          {!chartState.settled ? (
            <div
              data-testid="team-winner-counting-banner"
              className="inline-flex items-center gap-2 rounded-full border border-slate-600/80 bg-slate-950/80 backdrop-blur-md px-4 py-1.5 text-xs sm:text-sm font-bold text-slate-200 shadow-lg"
            >
              <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
              <span>กำลังนับคะแนนรวมทีมแดง VS ทีมน้ำเงิน...</span>
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
            </div>
          ) : (
            <div
              data-testid="team-winner-result-banner"
              className="animate-showcase-name-slam flex flex-col items-center gap-1"
            >
              <div
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] sm:text-xs font-extrabold border shadow-md ${
                  redWon
                    ? 'bg-rose-500/25 border-rose-400/70 text-rose-200'
                    : blueWon
                    ? 'bg-sky-500/25 border-sky-400/70 text-sky-200'
                    : 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                }`}
              >
                <Trophy className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {isTie
                    ? 'คะแนนรวมเท่ากันพอดี!'
                    : `นำห่าง +${summary.scoreDiff.toLocaleString()} คะแนน`}
                </span>
              </div>
              <div
                className={`text-2xl sm:text-4xl font-black tracking-tight ${
                  redWon
                    ? 'text-rose-300 drop-shadow-[0_4px_24px_rgba(244,63,94,0.65)]'
                    : blueWon
                    ? 'text-sky-300 drop-shadow-[0_4px_24px_rgba(56,189,248,0.65)]'
                    : 'text-amber-300 drop-shadow-[0_4px_24px_rgba(251,191,36,0.6)]'
                }`}
              >
                {redWon ? 'ทีมแดงคว้าชัยชนะ!' : blueWon ? 'ทีมน้ำเงินคว้าชัยชนะ!' : 'เสมอกันสุดมันส์!'}
              </div>
            </div>
          )}
        </div>

        {/* LEFT ARC: Red Team Cheer Characters (curved inward with back/front depth) */}
        <div
          aria-hidden="true"
          className={`pointer-events-none transition-all duration-500 ${
            blueWon ? 'opacity-70 saturate-75' : 'opacity-100'
          }`}
        >
          {/* Back-plane Red2 (outer left, standing further back along the arc) */}
          <div
            data-testid="team-char-red-2"
            className={`pointer-events-none absolute z-10 left-[0.5%] bottom-[19%] h-[37%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              redWon ? 'scale-[0.98] -translate-y-1' : 'scale-[0.92]'
            }`}
          >
            <div className="absolute -bottom-1.5 w-[72%] h-3 rounded-full bg-black/65 blur-[4px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.red2}
              alt="สมาชิกเชียร์ทีมแดง 2"
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain -rotate-2 brightness-95 drop-shadow-[0_12px_18px_rgba(0,0,0,0.65)]"
            />
          </div>

          {/* Front-plane Red1 (inner left, closer foreground curving toward Red Bar) */}
          <div
            data-testid="team-char-red-1"
            className={`pointer-events-none absolute z-20 left-[6.5%] bottom-[8.5%] h-[24%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              redWon ? 'scale-[1.06] -translate-y-1' : 'scale-100'
            }`}
          >
            <div className="absolute -bottom-1 w-[82%] h-3.5 rounded-full bg-black/75 blur-[5px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.red1}
              alt="สมาชิกเชียร์ทีมแดง 1"
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain brightness-105 drop-shadow-[0_16px_24px_rgba(0,0,0,0.75)]"
            />
          </div>
        </div>

        {/* RIGHT ARC: Blue Team Cheer Characters (curved inward with back/front depth) */}
        <div
          aria-hidden="true"
          className={`pointer-events-none transition-all duration-500 ${
            redWon ? 'opacity-70 saturate-75' : 'opacity-100'
          }`}
        >
          {/* Back-plane Blue2 (outer right, standing further back along the arc) */}
          <div
            data-testid="team-char-blue-2"
            className={`pointer-events-none absolute z-10 right-[0.5%] bottom-[19%] h-[37%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              blueWon ? 'scale-[0.98] -translate-y-1' : 'scale-[0.92]'
            }`}
          >
            <div className="absolute -bottom-1.5 w-[72%] h-3 rounded-full bg-black/65 blur-[4px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.blue2}
              alt="สมาชิกเชียร์ทีมน้ำเงิน 2"
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain rotate-2 brightness-95 drop-shadow-[0_12px_18px_rgba(0,0,0,0.65)]"
            />
          </div>

          {/* Front-plane Blue1 (inner right, closer foreground curving toward Blue Bar) */}
          <div
            data-testid="team-char-blue-1"
            className={`pointer-events-none absolute z-20 right-[9.5%] bottom-[8.5%] h-[29%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              blueWon ? 'scale-[1.06] -translate-y-1' : 'scale-100'
            }`}
          >
            <div className="absolute -bottom-1 w-[74%] h-3.5 rounded-full bg-black/75 blur-[5px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.blue1}
              alt="สมาชิกเชียร์ทีมน้ำเงิน 1"
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain brightness-105 drop-shadow-[0_16px_24px_rgba(0,0,0,0.75)]"
            />
          </div>
        </div>

        {/* CENTER ARENA: Rising Red (Left) & Blue (Right) Vertical Bar Charts + Tracking Score Badges */}
        <div
          data-testid="team-bar-chart-arena"
          className="absolute left-[29%] right-[29%] top-[20%] bottom-[13%] z-20 flex items-end justify-between"
        >
          {/* RED BAR COLUMN (Left) */}
          <div className="relative h-full w-[21%] min-w-[42px] flex flex-col justify-end items-center">
            {/* Ground stage pedestal glow */}
            <div className="absolute -bottom-1.5 inset-x-[-18%] h-3 rounded-full bg-rose-500/35 blur-md pointer-events-none" />
            <div className="absolute bottom-0 inset-x-[-8%] h-1.5 rounded-full bg-rose-400/50 border border-rose-300/60 pointer-events-none" />

            {/* Rising Bar */}
            <div
              data-testid="team-bar-red"
              style={{ height: `${chartState.redHeightPercent}%` }}
              className={`relative w-full min-h-[6px] rounded-t-xl border-t-2 border-x border-rose-200/80 bg-gradient-to-t from-rose-800 via-rose-500 to-rose-300 shadow-[0_0_26px_rgba(244,63,94,0.55)] overflow-visible ${
                redWon ? 'ring-2 ring-amber-300/80 shadow-[0_0_36px_rgba(251,191,36,0.5)]' : ''
              }`}
            >
              {/* Vertical glass shine */}
              <div className="absolute inset-y-1 left-1 w-1.5 rounded-full bg-white/30 pointer-events-none" />

              {/* Winner Crown above Red Bar top edge */}
              {redWon && (
                <div className="animate-showcase-name-slam absolute -top-8 sm:-top-9 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 p-1 sm:p-1.5 shadow-[0_0_20px_rgba(251,191,36,0.85)]">
                  <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-950" />
                </div>
              )}
            </div>

            {/* Live Score Number beside Red Bar tracking its top edge */}
            <div
              data-testid="team-bar-red-score"
              style={{ bottom: redScoreBottomCss }}
              className="absolute left-[calc(100%+8px)] z-30 flex items-center pointer-events-none whitespace-nowrap"
            >
              <span
                aria-hidden="true"
                className="w-0 h-0 border-y-[5px] border-y-transparent border-r-[6px] border-r-rose-400/90"
              />
              <div
                className={`rounded-lg border px-2 py-0.5 sm:px-2.5 sm:py-1 shadow-xl backdrop-blur-md font-mono tabular-nums font-black text-xs sm:text-base leading-tight ${
                  redWon
                    ? 'border-amber-300 bg-rose-950/95 text-amber-200 shadow-rose-500/30'
                    : 'border-rose-400/70 bg-slate-950/90 text-rose-200'
                }`}
              >
                {chartState.redDisplayScore.toLocaleString()}
              </div>
            </div>
          </div>

          {/* Center VS Divider Pill at Floor */}
          <div className="mb-2 hidden sm:flex items-center justify-center rounded-full border border-slate-600/80 bg-slate-950/85 px-2 py-0.5 text-[10px] font-black tracking-wider text-slate-300 shadow">
            VS
          </div>

          {/* BLUE BAR COLUMN (Right) */}
          <div className="relative h-full w-[21%] min-w-[42px] flex flex-col justify-end items-center">
            {/* Ground stage pedestal glow */}
            <div className="absolute -bottom-1.5 inset-x-[-18%] h-3 rounded-full bg-sky-500/35 blur-md pointer-events-none" />
            <div className="absolute bottom-0 inset-x-[-8%] h-1.5 rounded-full bg-sky-400/50 border border-sky-300/60 pointer-events-none" />

            {/* Rising Bar */}
            <div
              data-testid="team-bar-blue"
              style={{ height: `${chartState.blueHeightPercent}%` }}
              className={`relative w-full min-h-[6px] rounded-t-xl border-t-2 border-x border-sky-200/80 bg-gradient-to-t from-sky-800 via-sky-500 to-sky-300 shadow-[0_0_26px_rgba(56,189,248,0.55)] overflow-visible ${
                blueWon ? 'ring-2 ring-amber-300/80 shadow-[0_0_36px_rgba(251,191,36,0.5)]' : ''
              }`}
            >
              {/* Vertical glass shine */}
              <div className="absolute inset-y-1 left-1 w-1.5 rounded-full bg-white/30 pointer-events-none" />

              {/* Winner Crown above Blue Bar top edge */}
              {blueWon && (
                <div className="animate-showcase-name-slam absolute -top-8 sm:-top-9 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 p-1 sm:p-1.5 shadow-[0_0_20px_rgba(251,191,36,0.85)]">
                  <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-950" />
                </div>
              )}
            </div>

            {/* Live Score Number beside Blue Bar tracking its top edge */}
            <div
              data-testid="team-bar-blue-score"
              style={{ bottom: blueScoreBottomCss }}
              className="absolute right-[calc(100%+8px)] z-30 flex items-center pointer-events-none whitespace-nowrap"
            >
              <div
                className={`rounded-lg border px-2 py-0.5 sm:px-2.5 sm:py-1 shadow-xl backdrop-blur-md font-mono tabular-nums font-black text-xs sm:text-base leading-tight ${
                  blueWon
                    ? 'border-amber-300 bg-sky-950/95 text-amber-200 shadow-sky-500/30'
                    : 'border-sky-400/70 bg-slate-950/90 text-sky-200'
                }`}
              >
                {chartState.blueDisplayScore.toLocaleString()}
              </div>
              <span
                aria-hidden="true"
                className="w-0 h-0 border-y-[5px] border-y-transparent border-l-[6px] border-l-sky-400/90"
              />
            </div>
          </div>
        </div>

        {/* Floor Team Nameplates Under Both Bars */}
        <div className="pointer-events-none absolute left-[24%] right-[24%] bottom-[2.5%] z-30 flex items-center justify-between gap-2">
          <div className="w-[42%] rounded-xl border border-rose-500/50 bg-slate-950/90 backdrop-blur-sm px-2 py-1 text-center shadow-lg">
            <div className="text-[11px] sm:text-sm font-extrabold text-rose-300 truncate">
              ทีมแดง
            </div>
            <div className="text-[10px] sm:text-xs text-slate-400">
              {summary.red.memberCount} คน
            </div>
          </div>

          <div className="w-[42%] rounded-xl border border-sky-500/50 bg-slate-950/90 backdrop-blur-sm px-2 py-1 text-center shadow-lg">
            <div className="text-[11px] sm:text-sm font-extrabold text-sky-300 truncate">
              ทีมน้ำเงิน
            </div>
            <div className="text-[10px] sm:text-xs text-slate-400">
              {summary.blue.memberCount} คน
            </div>
          </div>
        </div>

        {/* Victory Fireworks */}
        <FireworksOverlay
          burstKey={fireworksBurstKey}
          durationMs={FIREWORKS_DURATION_MS}
        />
      </div>

      {/* Bottom Next-Step / MVP Highlight Bar */}
      <div className="rounded-2xl border border-slate-700/80 bg-slate-900/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
        {summary.mvp ? (
          <div className="flex items-center gap-2 text-slate-200 font-semibold">
            <Flame className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              MVP คะแนนสูงสุด:{' '}
              <strong className="text-amber-300">{summary.mvp.name}</strong> (
              {summary.mvp.score.toLocaleString()} คะแนน)
            </span>
          </div>
        ) : (
          <div className="text-slate-400">โหมด Team Battle</div>
        )}
        <div className="text-slate-400 font-medium">
          {chartState.settled
            ? 'กำลังเข้าสู่การประกาศผู้ชนะอันดับ 1–3...'
            : 'รอสักครู่เพื่อเปิดแท่นผู้ชนะอันดับ 1–3'}
        </div>
      </div>
    </section>
  );
};
