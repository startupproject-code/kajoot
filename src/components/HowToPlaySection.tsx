import React, { useState } from 'react';
import { QrCode, Swords, Timer, Trophy, User } from 'lucide-react';
import connectImg from '../assets/images/howto_connect_qr_1795602860373.jpg';
import answerImg from '../assets/images/howto_answer_quiz_1795602859934.jpg';
import winnerImg from '../assets/images/howto_score_winner_1795602859188.jpg';

type GuideTab = 'single' | 'team';

interface GuideStep {
  num: string;
  title: string;
  summary: string;
  tips: string[];
  image: string;
  imageAlt: string;
  fallbackGradient: string;
  FallbackIcon: React.ComponentType<{ className?: string }>;
}

const SINGLE_GUIDE_STEPS: GuideStep[] = [
  {
    num: '01',
    title: 'สแกนเข้าห้อง ไม่ต้องล็อกอิน',
    summary:
      'เปิดกล้องมือถือสแกน QR Code จากหน้าจอโฮสต์ หรือกดกรอกรหัสห้อง 4 หลักบนเว็บก็เข้าได้ทันที',
    tips: [
      'ไม่ต้องสมัครสมาชิกหรือล็อกอินให้ยุ่งยาก',
      'ตั้งชื่อเล่น แล้วเลือกตัวละครคู่ใจได้เลย',
    ],
    image: connectImg,
    imageAlt: 'ผู้เล่นสแกน QR Code บนหน้าจอใหญ่เพื่อเลือกตัวละครและเข้าห้องเกม',
    fallbackGradient: 'from-indigo-500 to-violet-600',
    FallbackIcon: QrCode,
  },
  {
    num: '02',
    title: 'อ่านไว จิ้มคำตอบให้ทันเวลา',
    summary:
      'พอโฮสต์เริ่มข้อใหม่ ดูคำถาม รูปภาพ หรือคลิปวิดีโอบนจอ แล้วแตะเลือกคำตอบจาก 4 ปุ่มสีให้ทันเวลา',
    tips: [
      'จิ้มเลือกปุ๊บ ระบบจะล็อกคำตอบทันที (เปลี่ยนใจไม่ได้นะ)',
      'เหลือ 10 วินาทีสุดท้าย ตัวเลขจะกระพริบสีแดงพร้อมเสียง Beep เตือน',
    ],
    image: answerImg,
    imageAlt: 'มือแตะเลือกคำตอบ 1 ใน 4 ปุ่มสีบนหน้าจอมือถือพร้อมนาฬิกาจับเวลา',
    fallbackGradient: 'from-sky-500 to-indigo-600',
    FallbackIcon: Timer,
  },
  {
    num: '03',
    title: 'ถูก + ไว + ต่อเนื่อง = แชมป์!',
    summary:
      'คนแรกที่ตอบถูกจะได้คะแนนเต็มตามเกณฑ์ (ฐาน + ความไว + สตรีค) ส่วนคนที่ตอบถูกถัดๆ ไปคะแนนจะลดหลั่นลงมาทีละ 50 แต้ม',
    tips: [
      'คนแรกที่ตอบถูก: ฐาน 500 + ไวสูงสุด 500 + สตรีคสูงสุด 250 = เต็ม 1,250 แต้ม/ข้อ',
      'คนที่ตอบถูกถัดๆ ไปลดลงทีละ 50 แต้มตามลำดับ (ขั้นต่ำข้อละ 50 แต้ม) และ Top 3 ได้ขึ้นแท่นแชมป์!',
    ],
    image: winnerImg,
    imageAlt: 'ถ้วยรางวัลผู้ชนะบนแท่นรับรางวัลพร้อมสายฟ้าความไวและไฟคอมโบสตรีค',
    fallbackGradient: 'from-amber-500 to-orange-600',
    FallbackIcon: Trophy,
  },
];

const TEAM_GUIDE_STEPS: GuideStep[] = [
  {
    num: '01',
    title: 'เข้าห้อง & ตั้งชื่อทีม',
    summary:
      'สแกน QR Code หรือกรอกรหัส 4 หลัก ระบบจะจัดผู้เล่นเข้า 2 ทีมสลับกันอัตโนมัติ (โฮสต์ตั้งชื่อทีมเองได้)',
    tips: [
      'กดสลับทีมเองได้ในห้องรอคอย (เปลี่ยนได้ทุกๆ 5 วินาที)',
      'โฮสต์ปรับย้ายทีมรายคน (Manual) หรือแบ่งเท่ากัน (Equalization) ได้',
    ],
    image: connectImg,
    imageAlt: 'ผู้เล่นสแกน QR Code เข้าห้อง Team Battle และเลือกทีมแดงหรือทีมน้ำเงิน',
    fallbackGradient: 'from-rose-500 to-sky-600',
    FallbackIcon: QrCode,
  },
  {
    num: '02',
    title: 'ช่วยกันตอบให้ไว เก็บแต้มให้ทีม',
    summary:
      'ทุกคนในทีมตอบคำถามบนมือถือตัวเอง ยิ่งตอบถูกและกดไว คะแนนจะบวกเข้ากองกลางของทีมทันที',
    tips: [
      'คิดคะแนนรายข้อแบบเดียวกับโหมด Single (ฐาน + ความไว + สตรีค)',
      'จบแต่ละข้อมีแถบเทียบคะแนนสดระหว่าง 2 ทีม ให้ลุ้นตลอดเกม',
    ],
    image: answerImg,
    imageAlt: 'สมาชิกทีมช่วยกันแตะคำตอบที่ถูกต้องให้ทันเวลาเพื่อสะสมคะแนนให้ทีม',
    fallbackGradient: 'from-sky-500 to-indigo-600',
    FallbackIcon: Timer,
  },
  {
    num: '03',
    title: 'กราฟลุ้นผลทีมชนะ & MVP',
    summary:
      'โฮสต์เลือกกติกาได้ทั้ง "คะแนนรวม" หรือ "คะแนนเฉลี่ยต่อคน" เพื่อให้ทีมขนาดไม่เท่ากันแข่งอย่างยุติธรรม',
    tips: [
      'มีเวทีกราฟแท่งลุ้นทีมผู้ชนะพร้อมเสียงเร้าใจก่อนขึ้นแท่น Top 3',
      'สรุปผลแพ้-ชนะของทั้ง 2 ทีม พร้อมประกาศผู้เล่น MVP คะแนนสูงสุด',
    ],
    image: winnerImg,
    imageAlt: 'แท่นประกาศผลผู้ชนะ Team Battle พร้อมคะแนนทีมและรางวัล MVP',
    fallbackGradient: 'from-amber-500 to-rose-600',
    FallbackIcon: Trophy,
  },
];

export const HowToPlaySection: React.FC = () => {
  const [activeTab, setActiveTab] = useState<GuideTab>('single');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const isTeamTab = activeTab === 'team';
  const steps = isTeamTab ? TEAM_GUIDE_STEPS : SINGLE_GUIDE_STEPS;

  return (
    <section
      id="how-to-play"
      aria-labelledby="how-to-play-heading"
      className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 space-y-8 scroll-mt-6"
    >
      {/* Section Header + Mode Guide Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <h2
            id="how-to-play-heading"
            className="text-2xl sm:text-3xl font-extrabold text-slate-900 text-balance"
          >
            วิธีการเล่น QuizArena Live
          </h2>
          <p className="text-sm sm:text-base text-slate-600">
            {isTeamTab
              ? 'แบ่งฝ่ายทีมแดง VS ทีมน้ำเงิน ช่วยกันตอบไวสะสมคะแนนรวมให้ทีมคว้าชัย'
              : 'เล่นง่ายๆ แค่ 3 ขั้นตอน ไม่ต้องโหลดแอป สแกนแล้วแข่งตอบคำถามกับเพื่อนแบบเรียลไทม์ได้เลย'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="เลือกดูวิธีการเล่นตามโหมด"
          data-testid="howto-mode-tabs"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 self-start md:self-auto shrink-0"
        >
          <button
            type="button"
            role="tab"
            id="howto-tab-single"
            data-testid="howto-tab-single"
            aria-selected={activeTab === 'single'}
            onClick={() => setActiveTab('single')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
              activeTab === 'single'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <User className="w-4 h-4 text-indigo-600" />
            <span>แบบ Single</span>
          </button>
          <button
            type="button"
            role="tab"
            id="howto-tab-team"
            data-testid="howto-tab-team"
            aria-selected={activeTab === 'team'}
            onClick={() => setActiveTab('team')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
              activeTab === 'team'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Swords className="w-4 h-4 text-amber-600" />
            <span>แบบ Team</span>
          </button>
        </div>
      </div>

      {/* 3 Illustrated Step Columns */}
      <div
        role="tabpanel"
        aria-labelledby={isTeamTab ? 'howto-tab-team' : 'howto-tab-single'}
        className="grid grid-cols-1 lg:grid-cols-3 gap-6"
      >
        {steps.map((step) => {
          const imgKey = `${activeTab}-${step.num}`;
          const isBroken = Boolean(failedImages[imgKey]);
          const FallbackIcon = step.FallbackIcon;
          return (
            <article key={imgKey} className="flex flex-col gap-4">
              {/* Step Illustration (4:3) */}
              <div className="w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-100 border border-slate-200/80">
                {!isBroken ? (
                  <img
                    src={step.image}
                    alt={step.imageAlt}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [imgKey]: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className={`w-full h-full bg-gradient-to-br ${step.fallbackGradient} flex flex-col items-center justify-center gap-2 text-white p-6 text-center`}
                  >
                    <FallbackIcon className="w-10 h-10" />
                    <span className="font-bold text-sm">{step.title}</span>
                  </div>
                )}
              </div>

              {/* Clean Editorial Numbering & Casual Explanation */}
              <div className="space-y-2">
                <h3 className="text-lg font-extrabold text-slate-900">
                  <span
                    className={`tabular-nums mr-1.5 ${
                      isTeamTab ? 'text-amber-600' : 'text-indigo-600'
                    }`}
                  >
                    {step.num}.
                  </span>
                  {step.title}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{step.summary}</p>
                <ul className="space-y-1.5 pt-1 text-xs sm:text-sm text-slate-700">
                  {step.tips.map((tip) => (
                    <li key={tip} className="flex items-start gap-2">
                      <span
                        className={`font-bold shrink-0 ${
                          isTeamTab ? 'text-amber-600' : 'text-indigo-600'
                        }`}
                        aria-hidden="true"
                      >
                        –
                      </span>
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          );
        })}
      </div>

      {/* Concise Scoring & Winner Rules Breakdown */}
      <div className="border-t border-slate-200 pt-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
          <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
            {isTeamTab
              ? 'คิดคะแนนยังไง และตัดสินทีมผู้ชนะตรงไหน?'
              : 'คิดคะแนนยังไง และตัดสินผู้ชนะตรงไหน?'}
          </h3>
          <span className="text-xs sm:text-sm text-slate-500">
            {isTeamTab
              ? 'ตอบผิดหรือหมดเวลา = 0 คะแนน · เลือกคิดคะแนนรวมหรือคะแนนเฉลี่ยต่อคนได้'
              : 'ตอบผิดหรือหมดเวลา = 0 คะแนน และสตรีคต่อเนื่องจะเริ่มนับใหม่'}
          </span>
        </div>

        <dl className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
          <div className="space-y-1">
            <dt className="text-xs font-semibold text-slate-500">ตอบถูกพื้นฐาน</dt>
            <dd className="text-xl sm:text-2xl font-extrabold text-slate-900 tabular-nums">
              500 แต้ม
            </dd>
            <p className="text-xs text-slate-600">คะแนนตั้งต้นเมื่อตอบถูกในข้อนั้น</p>
          </div>

          <div className="space-y-1">
            <dt className="text-xs font-semibold text-slate-500">โบนัสความไว</dt>
            <dd className="text-xl sm:text-2xl font-extrabold text-indigo-600 tabular-nums">
              +0 ถึง +500
            </dd>
            <p className="text-xs text-slate-600">ยิ่งกดตอบเร็วหลังเริ่มข้อ ยิ่งบวกเพิ่มเยอะ</p>
          </div>

          <div className="space-y-1">
            <dt className="text-xs font-semibold text-slate-500">โบนัสถูกติดกัน (Streak)</dt>
            <dd className="text-xl sm:text-2xl font-extrabold text-amber-600 tabular-nums">
              สูงสุด +250
            </dd>
            <p className="text-xs text-slate-600">ถูกติดกันตั้งแต่ข้อ 2 ขึ้นไป บวกเพิ่มข้อละ +50</p>
          </div>

          <div className="space-y-1">
            <dt className="text-xs font-semibold text-slate-500">ลำดับคนตอบถูก</dt>
            <dd className="text-xl sm:text-2xl font-extrabold text-rose-600 tabular-nums">
              -50 แต้ม/ลำดับ
            </dd>
            <p className="text-xs text-slate-600">
              คนแรกได้เต็ม คนตอบถูกถัดๆ ไปลดทีละ 50 (ขั้นต่ำ 50 แต้ม)
            </p>
          </div>

          <div className="space-y-1 col-span-2 md:col-span-1">
            <dt className="text-xs font-semibold text-slate-500">
              {isTeamTab ? 'เงื่อนไขทีมผู้ชนะ' : 'เงื่อนไขผู้ชนะ'}
            </dt>
            <dd className="text-xl sm:text-2xl font-extrabold text-emerald-600 tabular-nums">
              {isTeamTab ? 'รวม / เฉลี่ยต่อคน' : 'แต้มรวมสูงสุด'}
            </dd>
            <p className="text-xs text-slate-600">
              {isTeamTab
                ? 'ตั้งชื่อทีมได้เอง และเลือกชี้ขาดจากคะแนนรวมหรือคะแนนเฉลี่ยต่อสมาชิก พร้อมประกาศ MVP'
                : 'คะแนนเท่ากัน ดูจำนวนข้อถูกและสตรีคสูงสุดตามลำดับ'}
            </p>
          </div>
        </dl>
      </div>
    </section>
  );
};
