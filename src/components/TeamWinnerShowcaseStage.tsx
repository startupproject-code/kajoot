import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Swords, Trophy } from 'lucide-react';
import { FIREWORKS_DURATION_MS } from '../shared/podiumAssets';
import { PlayerPublic, TeamNames, TeamScoringMethod } from '../shared/types';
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
  scoringMethod?: TeamScoringMethod;
  teamNames?: Partial<TeamNames> | null;
  onComplete: () => void;
}

export const TeamWinnerShowcaseStage: React.FC<TeamWinnerShowcaseStageProps> = ({
  players,
  muted,
  scoringMethod = 'total',
  teamNames,
  onComplete,
}) => {
  const summary = useMemo(
    () => buildShowcaseTeamSummary(players, { scoringMethod, teamNames }),
    [players, scoringMethod, teamNames]
  );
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
    let stopBuildup: (() => void) | null = null;

    const startDelayTimer = window.setTimeout(() => {
      if (cancelled) return;
      const animStart = performance.now();
      if (!mutedRef.current) {
        stopBuildup = soundFx.startTeamScoreBuildup(TEAM_SHOWCASE_TIMINGS.BAR_ANIMATION_MS);
      }

      const step = () => {
        if (cancelled) return;
        const elapsed = performance.now() - animStart;
        const nextProgress = Math.min(1, elapsed / TEAM_SHOWCASE_TIMINGS.BAR_ANIMATION_MS);
        setProgress(nextProgress);

        if (nextProgress >= 1) {
          if (stopBuildup) {
            stopBuildup();
            stopBuildup = null;
          }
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
      if (stopBuildup) {
        stopBuildup();
        stopBuildup = null;
      }
    };
  }, []);

  const chartState = useMemo(
    () =>
      computeTeamBarChartState({
        redScore: summary.red.displayScore,
        blueScore: summary.blue.displayScore,
        progress,
      }),
    [summary.red.displayScore, summary.blue.displayScore, progress]
  );

  const isAverage = summary.scoringMethod === 'average';
  const redWon = chartState.settled && chartState.winner === 'red';
  const blueWon = chartState.settled && chartState.winner === 'blue';
  const isTie = chartState.settled && chartState.winner === 'tie';

  const redScoreBottomCss = `clamp(0%, calc(${chartState.redHeightPercent}% - 16px), 86%)`;
  const blueScoreBottomCss = `clamp(0%, calc(${chartState.blueHeightPercent}% - 16px), 86%)`;

  return (
    <section
      data-testid="team-winner-showcase-stage"
      data-settled={chartState.settled ? 'true' : 'false'}
      data-winner={chartState.winner}
      data-scoring-method={summary.scoringMethod}
      className="rounded-3xl bg-slate-800/60 border border-slate-700/80 p-4 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <Swords className="w-6 h-6 text-amber-400 shrink-0" />
        <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
          ประกาศผล{isAverage ? 'คะแนนเฉลี่ยต่อคน' : 'คะแนนรวม'} Team Battle
        </h3>
      </div>

      {/* Wide & Large Spotlight Team Battle Bar Chart Arena */}
      <div className="relative w-full aspect-[16/10] rounded-2xl overflow-hidden border border-slate-700/80 bg-[#080f1c] shadow-2xl select-none">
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
        <div className="pointer-events-none absolute top-3 sm:top-5 inset-x-4 z-30 flex flex-col items-center text-center">
          {!chartState.settled ? (
            <div
              data-testid="team-winner-counting-banner"
              className="inline-flex items-center gap-2 rounded-full border border-slate-600/80 bg-slate-950/80 backdrop-blur-md px-4 py-1.5 text-xs sm:text-base font-bold text-slate-200 shadow-lg"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-rose-400 animate-pulse" />
              <span>
                กำลังนับ{isAverage ? 'คะแนนเฉลี่ยต่อคน' : 'คะแนนรวม'} {summary.red.label} VS{' '}
                {summary.blue.label}...
              </span>
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400 animate-pulse" />
            </div>
          ) : (
            <div
              data-testid="team-winner-result-banner"
              className="animate-showcase-name-slam flex flex-col items-center gap-1.5"
            >
              <div
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs sm:text-sm font-extrabold border shadow-md ${
                  redWon
                    ? 'bg-rose-500/25 border-rose-400/70 text-rose-200'
                    : blueWon
                    ? 'bg-sky-500/25 border-sky-400/70 text-sky-200'
                    : 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                }`}
              >
                <Trophy className="w-4 h-4 text-amber-300" />
                <span>
                  {isTie
                    ? `${isAverage ? 'คะแนนเฉลี่ย' : 'คะแนนรวม'}เท่ากันพอดี!`
                    : `นำห่าง +${summary.scoreDiff.toLocaleString()} ${
                        isAverage ? 'คะแนน/คน' : 'คะแนน'
                      }`}
                </span>
              </div>
              <div
                className={`text-3xl sm:text-5xl font-black tracking-tight ${
                  redWon
                    ? 'text-rose-300 drop-shadow-[0_4px_24px_rgba(244,63,94,0.65)]'
                    : blueWon
                    ? 'text-sky-300 drop-shadow-[0_4px_24px_rgba(56,189,248,0.65)]'
                    : 'text-amber-300 drop-shadow-[0_4px_24px_rgba(251,191,36,0.6)]'
                }`}
              >
                {redWon
                  ? `${summary.red.label}คว้าชัยชนะ!`
                  : blueWon
                  ? `${summary.blue.label}คว้าชัยชนะ!`
                  : 'เสมอกันสุดมันส์!'}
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
            className={`pointer-events-none absolute z-10 left-[1.5%] bottom-[19%] h-[42%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              redWon ? 'scale-[0.98] -translate-y-1' : 'scale-[0.92]'
            }`}
          >
            <div className="absolute -bottom-1.5 w-[72%] h-3 rounded-full bg-black/65 blur-[4px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.red2}
              alt={`สมาชิกเชียร์ ${summary.red.label} 2`}
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain -rotate-2 brightness-95 drop-shadow-[0_12px_18px_rgba(0,0,0,0.65)]"
            />
          </div>

          {/* Front-plane Red1 (inner left, closer foreground curving toward Red Bar) */}
          <div
            data-testid="team-char-red-1"
            className={`pointer-events-none absolute z-20 left-[6.5%] bottom-[8.5%] h-[28%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              redWon ? 'scale-[1.06] -translate-y-1' : 'scale-100'
            }`}
          >
            <div className="absolute -bottom-1 w-[82%] h-3.5 rounded-full bg-black/75 blur-[5px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.red1}
              alt={`สมาชิกเชียร์ ${summary.red.label} 1`}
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
            className={`pointer-events-none absolute z-10 right-[1%] bottom-[19%] h-[42%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              blueWon ? 'scale-[0.98] -translate-y-1' : 'scale-[0.92]'
            }`}
          >
            <div className="absolute -bottom-1.5 w-[72%] h-3 rounded-full bg-black/65 blur-[4px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.blue2}
              alt={`สมาชิกเชียร์ ${summary.blue.label} 2`}
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain rotate-2 brightness-95 drop-shadow-[0_12px_18px_rgba(0,0,0,0.65)]"
            />
          </div>

          {/* Front-plane Blue1 (inner right, closer foreground curving toward Blue Bar) */}
          <div
            data-testid="team-char-blue-1"
            className={`pointer-events-none absolute z-20 right-[8.5%] bottom-[8.5%] h-[33%] flex items-end justify-center origin-bottom transition-transform duration-500 ${
              blueWon ? 'scale-[1.06] -translate-y-1' : 'scale-100'
            }`}
          >
            <div className="absolute -bottom-1 w-[74%] h-3.5 rounded-full bg-black/75 blur-[5px]" />
            <img
              src={TEAM_SHOWCASE_ASSETS.blue1}
              alt={`สมาชิกเชียร์ ${summary.blue.label} 1`}
              decoding="async"
              draggable={false}
              className="relative h-full w-auto max-w-none object-contain brightness-105 drop-shadow-[0_16px_24px_rgba(0,0,0,0.75)]"
            />
          </div>
        </div>

        {/* CENTER ARENA: Rising Red (Left) & Blue (Right) Vertical Bar Charts + Tracking Score Badges */}
        <div
          data-testid="team-bar-chart-arena"
          className="absolute left-[28%] right-[28%] top-[19%] bottom-[14%] z-20 flex items-end justify-between"
        >
          {/* RED BAR COLUMN (Left) */}
          <div className="relative h-full w-[22%] min-w-[48px] flex flex-col justify-end items-center">
            {/* Ground stage pedestal glow */}
            <div className="absolute -bottom-1.5 inset-x-[-18%] h-3.5 rounded-full bg-rose-500/35 blur-md pointer-events-none" />
            <div className="absolute bottom-0 inset-x-[-8%] h-1.5 rounded-full bg-rose-400/50 border border-rose-300/60 pointer-events-none" />

            {/* Rising Bar */}
            <div
              data-testid="team-bar-red"
              style={{ height: `${chartState.redHeightPercent}%` }}
              className={`relative w-full min-h-[6px] rounded-t-2xl border-t-2 border-x border-rose-200/80 bg-gradient-to-t from-rose-800 via-rose-500 to-rose-300 shadow-[0_0_28px_rgba(244,63,94,0.55)] overflow-visible ${
                redWon ? 'ring-2 ring-amber-300/80 shadow-[0_0_38px_rgba(251,191,36,0.5)]' : ''
              }`}
            >
              {/* Vertical glass shine */}
              <div className="absolute inset-y-1.5 left-1.5 w-2 rounded-full bg-white/30 pointer-events-none" />

              {/* Winner Crown above Red Bar top edge */}
              {redWon && (
                <div className="animate-showcase-name-slam absolute -top-9 sm:-top-11 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 p-1.5 sm:p-2 shadow-[0_0_24px_rgba(251,191,36,0.85)]">
                  <Crown className="w-4 h-4 sm:w-5 sm:h-5 text-slate-950" />
                </div>
              )}
            </div>

            {/* Live Score Number beside Red Bar tracking its top edge */}
            <div
              data-testid="team-bar-red-score"
              style={{ bottom: redScoreBottomCss }}
              className="absolute left-[calc(100%+10px)] z-30 flex items-center pointer-events-none whitespace-nowrap"
            >
              <span
                aria-hidden="true"
                className="w-0 h-0 border-y-[6px] border-y-transparent border-r-[7px] border-r-rose-400/90"
              />
              <div
                className={`rounded-xl border px-2.5 py-1 sm:px-3.5 sm:py-1.5 shadow-xl backdrop-blur-md font-mono tabular-nums font-black text-sm sm:text-xl leading-tight ${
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
          <div className="mb-2 hidden sm:flex items-center justify-center rounded-full border border-slate-600/80 bg-slate-950/85 px-2.5 py-1 text-xs font-black tracking-wider text-slate-300 shadow">
            VS
          </div>

          {/* BLUE BAR COLUMN (Right) */}
          <div className="relative h-full w-[22%] min-w-[48px] flex flex-col justify-end items-center">
            {/* Ground stage pedestal glow */}
            <div className="absolute -bottom-1.5 inset-x-[-18%] h-3.5 rounded-full bg-sky-500/35 blur-md pointer-events-none" />
            <div className="absolute bottom-0 inset-x-[-8%] h-1.5 rounded-full bg-sky-400/50 border border-sky-300/60 pointer-events-none" />

            {/* Rising Bar */}
            <div
              data-testid="team-bar-blue"
              style={{ height: `${chartState.blueHeightPercent}%` }}
              className={`relative w-full min-h-[6px] rounded-t-2xl border-t-2 border-x border-sky-200/80 bg-gradient-to-t from-sky-800 via-sky-500 to-sky-300 shadow-[0_0_28px_rgba(56,189,248,0.55)] overflow-visible ${
                blueWon ? 'ring-2 ring-amber-300/80 shadow-[0_0_38px_rgba(251,191,36,0.5)]' : ''
              }`}
            >
              {/* Vertical glass shine */}
              <div className="absolute inset-y-1.5 left-1.5 w-2 rounded-full bg-white/30 pointer-events-none" />

              {/* Winner Crown above Blue Bar top edge */}
              {blueWon && (
                <div className="animate-showcase-name-slam absolute -top-9 sm:-top-11 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 p-1.5 sm:p-2 shadow-[0_0_24px_rgba(251,191,36,0.85)]">
                  <Crown className="w-4 h-4 sm:w-5 sm:h-5 text-slate-950" />
                </div>
              )}
            </div>

            {/* Live Score Number beside Blue Bar tracking its top edge */}
            <div
              data-testid="team-bar-blue-score"
              style={{ bottom: blueScoreBottomCss }}
              className="absolute right-[calc(100%+10px)] z-30 flex items-center pointer-events-none whitespace-nowrap"
            >
              <div
                className={`rounded-xl border px-2.5 py-1 sm:px-3.5 sm:py-1.5 shadow-xl backdrop-blur-md font-mono tabular-nums font-black text-sm sm:text-xl leading-tight ${
                  blueWon
                    ? 'border-amber-300 bg-sky-950/95 text-amber-200 shadow-sky-500/30'
                    : 'border-sky-400/70 bg-slate-950/90 text-sky-200'
                }`}
              >
                {chartState.blueDisplayScore.toLocaleString()}
              </div>
              <span
                aria-hidden="true"
                className="w-0 h-0 border-y-[6px] border-y-transparent border-l-[7px] border-l-sky-400/90"
              />
            </div>
          </div>
        </div>

        {/* Floor Team Nameplates Under Both Bars */}
        <div className="pointer-events-none absolute left-[24%] right-[24%] bottom-[2.5%] z-30 flex items-center justify-between gap-2">
          <div className="w-[40%] rounded-xl border border-rose-500/50 bg-slate-950/90 backdrop-blur-sm px-2.5 py-1.5 text-center shadow-lg">
            <div className="text-xs sm:text-base font-extrabold text-rose-300 truncate">
              {summary.red.label}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400 truncate">
              {summary.red.memberCount} คน
              {isAverage ? ` · รวม ${summary.red.totalScore.toLocaleString()}` : ''}
            </div>
          </div>

          <div className="w-[40%] rounded-xl border border-sky-500/50 bg-slate-950/90 backdrop-blur-sm px-2.5 py-1.5 text-center shadow-lg">
            <div className="text-xs sm:text-base font-extrabold text-sky-300 truncate">
              {summary.blue.label}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400 truncate">
              {summary.blue.memberCount} คน
              {isAverage ? ` · รวม ${summary.blue.totalScore.toLocaleString()}` : ''}
            </div>
          </div>
        </div>

        {/* Victory Fireworks */}
        <FireworksOverlay
          burstKey={fireworksBurstKey}
          durationMs={FIREWORKS_DURATION_MS}
        />
      </div>
    </section>
  );
};
