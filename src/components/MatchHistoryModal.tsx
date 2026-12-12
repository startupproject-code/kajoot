import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Download,
  History,
  Loader2,
  Swords,
  Trash2,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  exportResultsToCsv,
  resolveTeamNames,
  resolveTeamScoringMethod,
} from '../shared/quizLogic';
import { MatchHistoryRecord } from '../shared/types';
import { matchHistoryRecordToPlayers } from '../utils/lobbyTools';
import { CuteAvatar } from './CuteAvatar';
import { TeamBadge } from './TeamBattleBoard';

interface MatchHistoryModalProps {
  open: boolean;
  loading: boolean;
  records: MatchHistoryRecord[];
  onClose: () => void;
  onDelete: (historyId: string) => Promise<void>;
  onExportCsv: (filename: string, csvContent: string) => void;
}

function formatThaiDateTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export const MatchHistoryModal: React.FC<MatchHistoryModalProps> = ({
  open,
  loading,
  records,
  onClose,
  onDelete,
  onExportCsv,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      return;
    }
    if (records.length === 0) {
      setSelectedId(null);
    } else if (!selectedId || !records.some((r) => r.id === selectedId)) {
      setSelectedId(records[0].id);
    }
  }, [open, records, selectedId]);

  if (!open) return null;

  const selectedRecord = records.find((r) => r.id === selectedId) ?? records[0] ?? null;
  const selectedPlayers = selectedRecord
    ? matchHistoryRecordToPlayers(selectedRecord)
    : [];
  const selectedTeamNames = selectedRecord
    ? resolveTeamNames(selectedRecord.teamNames)
    : undefined;
  const selectedScoringMethod = selectedRecord
    ? resolveTeamScoringMethod(selectedRecord.teamScoringMethod)
    : 'total';

  const handleConfirmDelete = async (historyId: string) => {
    if (deletingId) return;
    setDeletingId(historyId);
    try {
      await onDelete(historyId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-history-title"
        data-testid="match-history-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[88dvh] rounded-3xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <header className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
              <History className="w-5 h-5 text-indigo-600" />
            </div>
            <div className="min-w-0">
              <h2
                id="match-history-title"
                className="text-lg font-extrabold text-slate-900 truncate"
              >
                ประวัติการแข่งขันย้อนหลัง
              </h2>
              <p className="text-xs text-slate-500">
                บันทึกผลสรุปอัตโนมัติหลังจบเกม ({records.length} รายการ)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างประวัติการแข่งขัน"
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Body */}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
            <span className="text-sm font-medium">กำลังโหลดประวัติการแข่งขัน...</span>
          </div>
        ) : records.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 space-y-2.5">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400">
              <Trophy className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              ยังไม่มีประวัติการแข่งขัน
            </h3>
            <p className="text-sm text-slate-500 max-w-md">
              เมื่อคุณเปิดห้องแข่งขันและเล่นจนถึงหน้าสรุปผล ระบบจะบันทึกผลคะแนนและอันดับผู้เล่นไว้ที่นี่โดยอัตโนมัติ
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
            {/* Match List */}
            <aside className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-200 overflow-y-auto p-3.5 space-y-2 max-h-[34dvh] md:max-h-none bg-slate-50/70">
              {records.map((rec) => {
                const isSelected = selectedRecord?.id === rec.id;
                return (
                  <button
                    key={rec.id}
                    type="button"
                    data-testid={`match-history-item-${rec.id}`}
                    onClick={() => {
                      setSelectedId(rec.id);
                      setConfirmDeleteId(null);
                    }}
                    className={`w-full text-left rounded-2xl border p-3.5 transition-colors space-y-1.5 ${
                      isSelected
                        ? 'bg-white border-indigo-400 ring-1 ring-indigo-400 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900 line-clamp-1">
                        {rec.quizTitle}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] font-bold text-indigo-600 shrink-0">
                        #{rec.roomCode}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        {rec.mode === 'team' ? (
                          <Swords className="w-3.5 h-3.5 text-amber-600" />
                        ) : (
                          <User className="w-3.5 h-3.5 text-indigo-600" />
                        )}
                        {rec.mode === 'team' ? 'Team Battle' : 'Single'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{rec.totalPlayers} คน</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{rec.totalQuestions} ข้อ</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {formatThaiDateTime(rec.endedAtMs)}
                      </span>
                      {rec.topWinnerName && (
                        <span className="font-semibold text-amber-700 truncate max-w-[140px]">
                          แชมป์: {rec.topWinnerName}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </aside>

            {/* Match Detail */}
            {selectedRecord && (
              <section className="md:col-span-7 flex flex-col min-h-0 overflow-hidden bg-white">
                <div className="shrink-0 p-4 sm:p-5 border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                        {selectedRecord.quizTitle}
                      </h3>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                        <span className="font-mono tabular-nums">
                          ห้อง {selectedRecord.roomCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {selectedRecord.mode === 'team'
                            ? `Team Battle (${selectedScoringMethod === 'average' ? 'คะแนนเฉลี่ย/คน' : 'คะแนนรวม'})`
                            : 'Single'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {selectedRecord.totalPlayers} ผู้เล่น
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatThaiDateTime(selectedRecord.endedAtMs)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid="match-history-export-csv"
                        onClick={() => {
                          const csv = exportResultsToCsv(
                            selectedPlayers,
                            selectedRecord.quizTitle,
                            selectedRecord.totalQuestions,
                            selectedRecord.mode,
                            {
                              teamNames: selectedRecord.teamNames,
                              teamScoringMethod: selectedRecord.teamScoringMethod,
                            }
                          );
                          onExportCsv(`quiz-results-${selectedRecord.roomCode}.csv`, csv);
                        }}
                        className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        <span>ส่งออก CSV</span>
                      </button>

                      {confirmDeleteId === selectedRecord.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="match-history-confirm-delete"
                            disabled={deletingId === selectedRecord.id}
                            onClick={() => void handleConfirmDelete(selectedRecord.id)}
                            className="min-h-[40px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-60"
                          >
                            {deletingId === selectedRecord.id ? 'กำลังลบ...' : 'ยืนยันลบ'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] px-2.5 rounded-xl border border-slate-300 text-slate-600 text-xs font-semibold hover:bg-slate-50"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="match-history-delete-btn"
                          onClick={() => setConfirmDeleteId(selectedRecord.id)}
                          aria-label="ลบประวัติการแข่งขันนี้"
                          className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {selectedRecord.mode === 'team' && selectedTeamNames && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <div
                        className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                          selectedRecord.winningTeam === 'red'
                            ? 'bg-rose-50 border-rose-300'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <span className="text-xs font-bold text-rose-700 truncate">
                          {selectedTeamNames.red}
                          {selectedRecord.winningTeam === 'red' ? ' (ชนะ)' : ''}
                        </span>
                        <span className="font-mono tabular-nums text-base font-extrabold text-rose-700 shrink-0">
                          {selectedRecord.redScore.toLocaleString()}
                          {selectedScoringMethod === 'average' ? ' /คน' : ''}
                        </span>
                      </div>
                      <div
                        className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                          selectedRecord.winningTeam === 'blue'
                            ? 'bg-sky-50 border-sky-300'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <span className="text-xs font-bold text-sky-700 truncate">
                          {selectedTeamNames.blue}
                          {selectedRecord.winningTeam === 'blue' ? ' (ชนะ)' : ''}
                        </span>
                        <span className="font-mono tabular-nums text-base font-extrabold text-sky-700 shrink-0">
                          {selectedRecord.blueScore.toLocaleString()}
                          {selectedScoringMethod === 'average' ? ' /คน' : ''}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Ranked Players */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2">
                  {selectedPlayers.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500 flex flex-col items-center gap-1.5">
                      <Users className="w-5 h-5 text-slate-400" />
                      <span>ไม่มีผู้เล่นในรอบนี้</span>
                    </div>
                  ) : (
                    selectedPlayers.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-7 h-7 rounded-lg font-mono tabular-nums text-xs font-extrabold flex items-center justify-center shrink-0 ${
                              p.rank === 1
                                ? 'bg-amber-400 text-slate-950'
                                : p.rank === 2
                                ? 'bg-slate-300 text-slate-900'
                                : p.rank === 3
                                ? 'bg-amber-700 text-white'
                                : 'bg-white border border-slate-200 text-slate-600'
                            }`}
                          >
                            {p.rank}
                          </span>
                          <CuteAvatar
                            avatarId={p.avatarId}
                            poseId={p.poseId}
                            size={36}
                            lazy
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-bold text-sm text-slate-900 truncate">
                                {p.name}
                              </span>
                              {selectedRecord.mode === 'team' && p.team && (
                                <TeamBadge team={p.team} teamNames={selectedTeamNames} compact />
                              )}
                            </div>
                            <div className="text-xs text-slate-500 tabular-nums">
                              ถูก {p.correctCount}/{selectedRecord.totalQuestions} ข้อ · ต่อเนื่องสูงสุด {p.bestStreak}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono tabular-nums text-sm sm:text-base font-extrabold text-indigo-700">
                            {p.score.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-slate-400">คะแนน</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
