import React, { useState, useEffect, useRef, useMemo, useCallback, useId } from 'react';
import {
  Brain, Play, RotateCcw, Check, X, Volume2, Printer, Download, Upload,
  Trash2, Info, TrendingUp, Sun, Moon, AlertTriangle, Activity
} from 'lucide-react';
import {
  ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  Radar, BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, CartesianGrid
} from 'recharts';

// ============================================================================
// PART 1: CORE TYPES, CONFIGURATION, LOCALIZATION & AGE-ADJUSTED NORM ENGINE
// ============================================================================

type Edition = 'WAIS-5' | 'WAIS-IV';
type PracticeMode = 'training' | 'exam';
type ThemeMode = 'paper' | 'dark';
type Lang = 'en' | 'fa';
type IndexKey = 'VCI' | 'VSI' | 'PRI' | 'FRI' | 'WMI' | 'PSI';

type AgeBand =
  | '16-17' | '18-19' | '20-24' | '25-29' | '30-34' | '35-44'
  | '45-54' | '55-64' | '65-69' | '70-74' | '75-79' | '80-84' | '85-90';

type SubtestId =
  | 'coding'
  | 'symbol_search'
  | 'block_design'
  | 'visual_puzzles'
  | 'matrix_reasoning'
  | 'figure_weights'
  | 'digit_span'
  | 'running_digits'
  | 'arithmetic'
  | 'similarities'
  | 'vocabulary'
  | 'information';

type NormDomain = 'speed' | 'fluid' | 'spatial' | 'wmi' | 'verbal';

type WmiErrorType = 'omission' | 'transposition' | 'primacy_drop' | 'recency_drop' | 'intrusion';

interface DecayBucket {
  bucket: string; // legacy fallback label
  startSec?: number;
  endSec?: number;
  attempts: number;
  correct: number;
  accuracy: number;
}

interface SessionRecord {
  id: string;
  timestamp: number;
  edition: Edition;
  mode: PracticeMode;
  ageBand: AgeBand;
  subtestId: SubtestId;
  rawScore: number;
  maxRaw: number;
  scaledScore: number; // 1-19
  accuracy: number; // 0-100
  medianRtMs: number;
  fastErrorRate?: number; // % of wrong answers faster than median correct RT
  decayBuckets?: DecayBucket[];
  wmiErrors?: Record<WmiErrorType, number>;
  discontinued?: boolean;
  itemsCompleted: number;
  /** Language the exercise was shown in (the verbal items differ between languages). */
  lang?: Lang;
}

interface MasteryItem {
  subtestId: 'similarities' | 'vocabulary' | 'information';
  itemId: string;
  lastScore: number;
  attempts: number;
  nextReview: number;
  /** Language the item was shown in. English and Persian items are different sets, so each keeps its own history. */
  lang?: Lang;
  /** When the item was last shown (older saves without it count as "a long time ago"). */
  lastSeen?: number;
}

interface UserSettings {
  edition: Edition;
  mode: PracticeMode;
  ageBand: AgeBand;
  adhdCoverage: boolean;
  impulseBrake: boolean;
  focusTunnel: boolean;
  hiddenTimer: boolean;
  acousticMode: 'off' | 'brown' | 'metronome';
  lang: Lang;
  theme: ThemeMode;
  darkPlates: boolean;
  /** Which runs the levels on the dashboard are built from. */
  statsSource: 'all' | 'exam' | 'practice';
}

interface PersistedState {
  settings: UserSettings;
  sessions: SessionRecord[];
  masteryQueue: MasteryItem[];
}

interface BatteryRunState {
  active: boolean;
  type: 'wais5_fsiq7' | 'wais5_full10' | 'wais4_core10';
  queue: SubtestId[];
  currentIndex: number;
  results: SessionRecord[];
  inBreather: boolean;
}

const STORAGE_KEY = 'wais_clinical_trainer_v2';

const DEFAULT_SETTINGS: UserSettings = {
  edition: 'WAIS-5',
  mode: 'training',
  ageBand: '16-17',
  adhdCoverage: false,
  impulseBrake: false,
  focusTunnel: false,
  hiddenTimer: false,
  acousticMode: 'off',
  lang: 'en',
  theme: 'paper',
  darkPlates: false,
  statsSource: 'all',
};

// How the two layouts are named on screen (in Persian they are written out, so no Latin letters appear).
function editionLabel(ed: Edition, fa: boolean): string {
  return fa ? (ed === 'WAIS-5' ? 'وکسلر ۵' : 'وکسلر ۴') : ed;
}

const AGE_BANDS: AgeBand[] = [
  '16-17', '18-19', '20-24', '25-29', '30-34', '35-44',
  '45-54', '55-64', '65-69', '70-74', '75-79', '80-84', '85-90',
];

interface SubtestMeta {
  id: SubtestId;
  enName: string;
  faName: string;
  enShort: string;
  faShort: string;
  wais5Index: IndexKey | null;
  wais4Index: IndexKey | null;
  wais5Role: 'fsiq7' | 'full10' | 'supplemental';
  wais4Role: 'core10' | 'supplemental' | 'wais5_only';
  domain: NormDomain;
  enDesc: string;
  faDesc: string;
  /** Peak (age 18-24 / prime) raw score corresponding to scaled score 10 (mean) and SD */
  peakMeanRaw: number;
  peakSdRaw: number;
  maxRaw: number;
}

const SUBTESTS: Record<SubtestId, SubtestMeta> = {
  coding: {
    id: 'coding',
    enName: 'Coding',
    faName: 'رمزنگاری (کدگذاری)',
    enShort: 'CD',
    faShort: 'رمزنگاری',
    wais5Index: 'PSI',
    wais4Index: 'PSI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'speed',
    enDesc: 'Match digits to symbols with a key, as fast as you can for 2 minutes. Trains processing speed and focus. The key changes every run, so you cannot just memorise it.',
    faDesc: 'در ۲ دقیقه با کمک یک جدول کلید، هر عدد را به نماد مربوطش تبدیل کنید. سرعت پردازش و تمرکز را تمرین می‌دهد. کلید در هر اجرا عوض می‌شود تا نتوانید آن را حفظ کنید.',
    peakMeanRaw: 76,
    peakSdRaw: 15,
    maxRaw: 135,
  },
  symbol_search: {
    id: 'symbol_search',
    enName: 'Symbol Search',
    faName: 'جستجوی نماد',
    enShort: 'SS',
    faShort: 'جستجوی نماد',
    wais5Index: 'PSI',
    wais4Index: 'PSI',
    wais5Role: 'full10',
    wais4Role: 'core10',
    domain: 'speed',
    enDesc: 'Scan rows of symbols and decide whether a target appears. Mirrored look-alikes are mixed in. 2 minutes. Trains visual scanning speed and careful comparison.',
    faDesc: 'در ردیف‌هایی از نمادها بررسی کنید که نماد هدف هست یا نه؛ نمادهای قرینه‌شده هم میان آن‌هاست. ۲ دقیقه. سرعت جستجوی دیداری و دقت در مقایسه را تمرین می‌دهد.',
    peakMeanRaw: 36,
    peakSdRaw: 8,
    maxRaw: 60,
  },
  block_design: {
    id: 'block_design',
    enName: 'Block Design',
    faName: 'طراحی با مکعب‌ها',
    enShort: 'BD',
    faShort: 'مکعب‌ها',
    wais5Index: 'VSI',
    wais4Index: 'PRI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'spatial',
    enDesc: 'Rebuild red-and-white patterns with cubes, from 2×2 up to tilted 3×3 diamonds. Timed, with speed bonuses. Practice makes new plates every run; Exam Sim uses the same benchmark plates each time.',
    faDesc: 'الگوهای قرمز و سفید را با مکعب‌ها بازسازی کنید، از ۲×۲ تا لوزی‌های کج ۳×۳. زمان‌دار و با امتیاز سرعت. حالت آموزشی هر بار صفحه‌های تازه می‌سازد؛ شبیه‌ساز آزمون هر بار همان صفحه‌های مرجع را می‌دهد.',
    peakMeanRaw: 44,
    peakSdRaw: 11,
    maxRaw: 66,
  },
  visual_puzzles: {
    id: 'visual_puzzles',
    enName: 'Visual Puzzles',
    faName: 'معماهای دیداری',
    enShort: 'VP',
    faShort: 'معمای دیداری',
    wais5Index: 'VSI',
    wais4Index: 'PRI',
    wais5Role: 'full10',
    wais4Role: 'core10',
    domain: 'spatial',
    enDesc: 'Pick the pieces that rebuild a shape (30 s each). Trains mental rotation and visual-spatial reasoning. Puzzles are generated fresh each time, each with a checked correct answer.',
    faDesc: 'قطعه‌هایی را انتخاب کنید که یک شکل را بازسازی می‌کنند (هر معما ۳۰ ثانیه). چرخش ذهنی و استدلال دیداری-فضایی را تمرین می‌دهد. معماها هر بار تازه ساخته می‌شوند و هر کدام پاسخ درست بررسی‌شده دارد.',
    peakMeanRaw: 16,
    peakSdRaw: 4.5,
    maxRaw: 26,
  },
  matrix_reasoning: {
    id: 'matrix_reasoning',
    enName: 'Matrix Reasoning',
    faName: 'استدلال ماتریسی',
    enShort: 'MR',
    faShort: 'ماتریس',
    wais5Index: 'FRI',
    wais4Index: 'PRI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'fluid',
    enDesc: 'Find the missing piece of a pattern grid. Four difficulty tiers and new patterns every run. Trains abstract reasoning.',
    faDesc: 'قطعه گمشده یک جدول الگو را پیدا کنید. چهار سطح دشواری و الگوهای تازه در هر اجرا. استدلال انتزاعی را تمرین می‌دهد.',
    peakMeanRaw: 18,
    peakSdRaw: 4.2,
    maxRaw: 26,
  },
  figure_weights: {
    id: 'figure_weights',
    enName: 'Figure Weights',
    faName: 'وزن اشکال',
    enShort: 'FW',
    faShort: 'وزن اشکال',
    wais5Index: 'FRI',
    wais4Index: 'PRI',
    wais5Role: 'fsiq7',
    wais4Role: 'supplemental',
    domain: 'fluid',
    enDesc: 'Balance-scale puzzles: work out what each shape weighs and find the missing weight. New puzzles every run. Trains quantitative reasoning.',
    faDesc: 'معماهای ترازو: وزن هر شکل را به دست آورید و وزن گمشده را پیدا کنید. در هر اجرا معماهای تازه. استدلال کمّی را تمرین می‌دهد.',
    peakMeanRaw: 17,
    peakSdRaw: 4.5,
    maxRaw: 27,
  },
  digit_span: {
    id: 'digit_span',
    enName: 'Digit Span',
    faName: 'فراخنای ارقام',
    enShort: 'DS',
    faShort: 'فراخنای ارقام',
    wais5Index: 'WMI',
    wais4Index: 'WMI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'wmi',
    enDesc: 'Hear digits, then repeat them forwards, backwards and in sorted order. Trains working memory, and shows what kind of slips you make.',
    faDesc: 'ارقام را بشنوید و سپس به‌ترتیب، وارونه و مرتب‌شده تکرار کنید. حافظه کاری را تمرین می‌دهد و نوع خطاهایتان را نشان می‌دهد.',
    peakMeanRaw: 26,
    peakSdRaw: 5.5,
    maxRaw: 44,
  },
  running_digits: {
    id: 'running_digits',
    enName: 'Running Digits',
    faName: 'ارقام پیوسته (جاری)',
    enShort: 'RD',
    faShort: 'ارقام پیوسته',
    wais5Index: 'WMI',
    wais4Index: null,
    wais5Role: 'full10',
    wais4Role: 'wais5_only',
    domain: 'wmi',
    enDesc: 'Digits stream by and then stop without warning: recall the last few. Trains keeping your working memory up to date and paying attention.',
    faDesc: 'ارقام پشت‌سرهم نشان داده می‌شوند و ناگهان متوقف می‌شوند؛ چند رقم آخر را یادآوری کنید. به‌روز نگه‌داشتن حافظه کاری و دقت را تمرین می‌دهد.',
    peakMeanRaw: 12,
    peakSdRaw: 3.2,
    maxRaw: 24,
  },
  arithmetic: {
    id: 'arithmetic',
    enName: 'Mental Arithmetic',
    faName: 'حساب ذهنی',
    enShort: 'AR',
    faShort: 'حساب ذهنی',
    wais5Index: null,
    wais4Index: 'WMI',
    wais5Role: 'supplemental',
    wais4Role: 'core10',
    domain: 'wmi',
    enDesc: 'Timed mental-math word problems (30 s each), optionally read aloud to you, with a shortcut explained after each one. Trains working memory and number sense.',
    faDesc: 'مسئله‌های کلامی ریاضی ذهنی با زمان‌سنج (هر کدام ۳۰ ثانیه)، در صورت تمایل با خواندن صوتی، و توضیح میان‌بر بعد از هر مسئله. حافظه کاری و حس عددی را تمرین می‌دهد.',
    peakMeanRaw: 14,
    peakSdRaw: 3.6,
    maxRaw: 22,
  },
  similarities: {
    id: 'similarities',
    enName: 'Similarities',
    faName: 'شباهت‌ها',
    enShort: 'SI',
    faShort: 'شباهت‌ها',
    wais5Index: 'VCI',
    wais4Index: 'VCI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'verbal',
    enDesc: 'Say how two things are alike, then grade yourself against a 2/1/0 guide. Trains verbal abstraction. Questions do not repeat until you have seen the whole set.',
    faDesc: 'بگویید دو چیز در چه چیزی شبیه‌اند و سپس با راهنمای ۲/۱/۰ به خودتان نمره بدهید. تفکر انتزاعی کلامی را تمرین می‌دهد. تا کل مجموعه را ندیده باشید پرسش‌ها تکرار نمی‌شوند.',
    peakMeanRaw: 25,
    peakSdRaw: 5.5,
    maxRaw: 36,
  },
  vocabulary: {
    id: 'vocabulary',
    enName: 'Vocabulary',
    faName: 'واژگان',
    enShort: 'VC',
    faShort: 'واژگان',
    wais5Index: 'VCI',
    wais4Index: 'VCI',
    wais5Role: 'fsiq7',
    wais4Role: 'core10',
    domain: 'verbal',
    enDesc: 'Define a word, then grade yourself against a model definition. Builds word knowledge. Words do not repeat until you have seen the whole set; words you missed come back after a day.',
    faDesc: 'یک واژه را تعریف کنید و سپس با تعریف نمونه به خودتان نمره بدهید. دانش واژگان را تقویت می‌کند. تا کل مجموعه را ندیده باشید واژه‌ها تکرار نمی‌شوند و واژه‌های اشتباه‌شده بعد از یک روز برمی‌گردند.',
    peakMeanRaw: 24,
    peakSdRaw: 6,
    maxRaw: 36,
  },
  information: {
    id: 'information',
    enName: 'Information',
    faName: 'اطلاعات عمومی',
    enShort: 'IN',
    faShort: 'اطلاعات',
    wais5Index: null,
    wais4Index: 'VCI',
    wais5Role: 'supplemental',
    wais4Role: 'core10',
    domain: 'verbal',
    enDesc: 'General-knowledge questions, multiple choice or free recall. The English and Persian sets are different questions, written for each audience. Missed questions come back after a day.',
    faDesc: 'پرسش‌های دانش عمومی، چندگزینه‌ای یا یادآوری آزاد. مجموعه فارسی و انگلیسی پرسش‌های متفاوتی‌اند که برای هر مخاطب نوشته شده‌اند. پرسش‌های اشتباه‌شده بعد از یک روز برمی‌گردند.',
    peakMeanRaw: 16,
    peakSdRaw: 4.5,
    maxRaw: 26,
  },
};

const SUBTEST_ORDER: SubtestId[] = [
  'coding', 'symbol_search', 'block_design', 'visual_puzzles',
  'matrix_reasoning', 'figure_weights', 'digit_span', 'running_digits',
  'arithmetic', 'similarities', 'vocabulary', 'information',
];

// Empirically modeled lifespan adjustment factors relative to peak performance
const AGE_DOMAIN_FACTORS: Record<AgeBand, Record<NormDomain, number>> = {
  '16-17': { speed: 0.96, fluid: 0.96, spatial: 0.96, wmi: 0.96, verbal: 0.86 },
  '18-19': { speed: 1.00, fluid: 1.00, spatial: 1.00, wmi: 1.00, verbal: 0.90 },
  '20-24': { speed: 1.00, fluid: 1.00, spatial: 1.00, wmi: 1.00, verbal: 0.94 },
  '25-29': { speed: 0.98, fluid: 0.98, spatial: 0.98, wmi: 1.00, verbal: 0.97 },
  '30-34': { speed: 0.95, fluid: 0.96, spatial: 0.95, wmi: 0.98, verbal: 0.99 },
  '35-44': { speed: 0.90, fluid: 0.92, spatial: 0.91, wmi: 0.95, verbal: 1.02 },
  '45-54': { speed: 0.84, fluid: 0.86, spatial: 0.86, wmi: 0.91, verbal: 1.02 },
  '55-64': { speed: 0.77, fluid: 0.80, spatial: 0.80, wmi: 0.86, verbal: 1.02 },
  '65-69': { speed: 0.70, fluid: 0.74, spatial: 0.74, wmi: 0.81, verbal: 1.00 },
  '70-74': { speed: 0.64, fluid: 0.68, spatial: 0.68, wmi: 0.76, verbal: 1.00 },
  '75-79': { speed: 0.58, fluid: 0.62, spatial: 0.62, wmi: 0.71, verbal: 0.97 },
  '80-84': { speed: 0.52, fluid: 0.56, spatial: 0.56, wmi: 0.66, verbal: 0.96 },
  '85-90': { speed: 0.46, fluid: 0.50, spatial: 0.50, wmi: 0.61, verbal: 0.93 },
};

// Raw points in the app's normal, full-length run of each exercise. A run SHORTER than this carries
// less information, so its level is pulled toward the middle (10). A full run is never pulled.
// (v3 compared against 60% of the real test's length, which wrongly capped perfect full runs at 15-18.)
const STANDARD_RUN_RAW: Partial<Record<SubtestId, number>> = {
  block_design: 60,
  visual_puzzles: 12,
  matrix_reasoning: 12,
  figure_weights: 12,
  digit_span: 16,
  running_digits: 12,
  arithmetic: 12,
  similarities: 24,
  vocabulary: 24,
  information: 12,
};

function computeScaledScore(subtestId: SubtestId, rawScore: number, ageBand: AgeBand, customMaxRaw?: number): number {
  const base = computeScaledScoreUnshrunk(subtestId, rawScore, ageBand, customMaxRaw);
  const ref = STANDARD_RUN_RAW[subtestId];
  if (!customMaxRaw || customMaxRaw <= 0 || !ref) return base;
  const reliability = Math.min(1, customMaxRaw / ref);
  return Math.max(1, Math.min(19, Math.round(10 + (base - 10) * reliability)));
}

function computeScaledScoreUnshrunk(subtestId: SubtestId, rawScore: number, ageBand: AgeBand, customMaxRaw?: number): number {
  const meta = SUBTESTS[subtestId];
  const factor = AGE_DOMAIN_FACTORS[ageBand][meta.domain];
  // Scale raw score proportionally if session used fewer items than full subtest maxRaw
  const effectiveMax = customMaxRaw && customMaxRaw > 0 ? customMaxRaw : meta.maxRaw;
  const clampedRaw = Math.max(0, Math.min(effectiveMax, rawScore));
  const normalizedRaw = effectiveMax !== meta.maxRaw ? (clampedRaw / effectiveMax) * meta.maxRaw : clampedRaw;
  const ageMean = Math.min(meta.maxRaw * 0.88, meta.peakMeanRaw * factor);
  const ageSd = Math.max(1.5, meta.peakSdRaw * (0.85 + 0.15 * factor));

  if (Math.abs(normalizedRaw - ageMean) < 1e-6) return 10;

  if (normalizedRaw > ageMean) {
    // Upper slope: top-end speeded scores and 100% raw scores reliably reach SS 19 across all age bands
    const upperCeiling =
      meta.domain === 'speed'
        ? Math.min(meta.maxRaw, ageMean + 2.85 * ageSd)
        : Math.min(meta.maxRaw, Math.max(ageMean + 2.5 * ageSd, meta.maxRaw * (0.94 + 0.06 * factor)));
    const span = Math.max(1, upperCeiling - ageMean);
    const ratio = Math.min(1, (normalizedRaw - ageMean) / span);
    const ss = Math.round(10 + 9 * Math.pow(ratio, 0.92));
    return Math.max(10, Math.min(19, ss));
  } else {
    // Lower slope: 0 maps smoothly to SS 1, ageMean maps to SS 10
    const span = Math.max(1, ageMean);
    const ratio = Math.min(1, (ageMean - normalizedRaw) / span);
    const ss = Math.round(10 - 9 * Math.pow(ratio, 1.05));
    return Math.max(1, Math.min(10, ss));
  }
}

/** Plain average of exercise levels (1-19), one decimal. Deliberately NOT turned into an IQ-style number. */
function averageLevel(levels: number[]): number | null {
  if (levels.length === 0) return null;
  return Math.round((levels.reduce((x, y) => x + y, 0) / levels.length) * 10) / 10;
}

function getEditionIndices(edition: Edition): IndexKey[] {
  return edition === 'WAIS-5'
    ? ['VCI', 'VSI', 'FRI', 'WMI', 'PSI']
    : ['VCI', 'PRI', 'WMI', 'PSI'];
}

function getIndexSubtests(edition: Edition, idx: IndexKey): SubtestId[] {
  if (edition === 'WAIS-5') {
    switch (idx) {
      case 'VCI': return ['similarities', 'vocabulary'];
      case 'VSI': return ['block_design', 'visual_puzzles'];
      case 'FRI': return ['matrix_reasoning', 'figure_weights'];
      case 'WMI': return ['digit_span', 'running_digits'];
      case 'PSI': return ['coding', 'symbol_search'];
      default: return [];
    }
  } else {
    switch (idx) {
      case 'VCI': return ['similarities', 'vocabulary', 'information'];
      case 'PRI': return ['block_design', 'matrix_reasoning', 'visual_puzzles'];
      case 'WMI': return ['digit_span', 'arithmetic'];
      case 'PSI': return ['symbol_search', 'coding'];
      default: return [];
    }
  }
}

function getFullBatteryQueue(type: BatteryRunState['type']): SubtestId[] {
  if (type === 'wais5_fsiq7') {
    return ['similarities', 'vocabulary', 'block_design', 'matrix_reasoning', 'figure_weights', 'digit_span', 'coding'];
  }
  if (type === 'wais5_full10') {
    return ['similarities', 'vocabulary', 'block_design', 'visual_puzzles', 'matrix_reasoning', 'figure_weights', 'digit_span', 'running_digits', 'coding', 'symbol_search'];
  }
  return ['similarities', 'vocabulary', 'information', 'block_design', 'matrix_reasoning', 'visual_puzzles', 'digit_span', 'arithmetic', 'symbol_search', 'coding'];
}

// ============================================================================
// NUMBER FORMATTING & BILINGUAL HELPERS
// ============================================================================

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const PERSIAN_DIGIT_WORDS = ['صفر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];

function normalizeToAsciiDigits(str: string): string {
  return str
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function fmtNum(val: number | string, lang: Lang): string {
  const ascii = normalizeToAsciiDigits(String(val));
  if (lang === 'fa') {
    return ascii.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
  }
  return ascii;
}

function formatSeconds(sec: number, lang: Lang): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m > 0) {
    return fmtNum(`${m}:${r.toString().padStart(2, '0')}`, lang);
  }
  return lang === 'fa' ? `${fmtNum(r, 'fa')} ث` : `${r}s`;
}

// ============================================================================
// SAFE TIMERS & WEB AUDIO ACOUSTIC ENGINE
// ============================================================================

function useSafeTimers() {
  const timeoutsRef = useRef<Set<number>>(new Set());
  const intervalsRef = useRef<Set<number>>(new Set());

  const safeSetTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timeoutsRef.current.delete(id);
      fn();
    }, ms);
    timeoutsRef.current.add(id);
    return id;
  }, []);

  const safeSetInterval = useCallback((fn: () => void, ms: number) => {
    const id = window.setInterval(fn, ms);
    intervalsRef.current.add(id);
    return id;
  }, []);

  const clearTimeouts = useCallback(() => {
    timeoutsRef.current.forEach((id) => window.clearTimeout(id));
    timeoutsRef.current.clear();
  }, []);

  const clearIntervals = useCallback(() => {
    intervalsRef.current.forEach((id) => window.clearInterval(id));
    intervalsRef.current.clear();
  }, []);

  const clearAll = useCallback(() => {
    clearTimeouts();
    clearIntervals();
  }, [clearTimeouts, clearIntervals]);

  useEffect(() => clearAll, [clearAll]);

  return { safeSetTimeout, safeSetInterval, clearTimeouts, clearIntervals, clearAll };
}

class AcousticEngine {
  private ctx: AudioContext | null = null;
  private noiseNode: AudioNode | null = null;
  private gainNode: GainNode | null = null;
  private metroId: number | null = null;
  private mode: 'off' | 'brown' | 'metronome' = 'off';

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public stop() {
    this.mode = 'off';
    if (this.metroId !== null) {
      window.clearInterval(this.metroId);
      this.metroId = null;
    }
    const noise = this.noiseNode as AudioBufferSourceNode | null;
    const gain = this.gainNode;
    this.noiseNode = null;
    this.gainNode = null;
    if (noise && gain && this.ctx) {
      // soft stop, so ending the sound does not click
      try {
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.linearRampToValueAtTime(0, t + 0.15);
      } catch {}
      window.setTimeout(() => {
        try { noise.stop(); } catch {}
        try { noise.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      }, 200);
    } else {
      if (noise) { try { noise.disconnect(); } catch {} }
      if (gain) { try { gain.disconnect(); } catch {} }
    }
  }

  public playTick(freq = 660, duration = 0.035, volume = 0.07) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration + 0.01);
    } catch {}
  }

  public setMode(mode: 'off' | 'brown' | 'metronome') {
    if (this.mode === mode) return;
    this.stop();
    this.mode = mode;
    if (mode === 'off') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (mode === 'brown') {
      try {
        // Seamless loop: make a little extra noise and cross-fade its end into the start, so the loop point cannot click.
        const bufferSize = Math.floor(ctx.sampleRate * 4);
        const fadeLen = Math.floor(ctx.sampleRate * 0.5);
        const raw = new Float32Array(bufferSize + fadeLen);
        let lastOut = 0.0;
        for (let i = 0; i < raw.length; i++) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.02 * white) / 1.02;
          raw[i] = lastOut * 2.8;
        }
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = raw[i];
        for (let i = 0; i < fadeLen; i++) {
          const w = i / fadeLen;
          data[i] = raw[i] * w + raw[bufferSize + i] * (1 - w);
        }
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 340;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.8); // soft start
        source.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        source.start();
        this.noiseNode = source;
        this.gainNode = gain;
      } catch {}
    } else if (mode === 'metronome') {
      this.playTick(520, 0.04, 0.06);
      this.metroId = window.setInterval(() => {
        this.playTick(520, 0.04, 0.06);
      }, 1000);
    }
  }
}

const acousticEngine = new AcousticEngine();

// WMI Error Classifier for ADHD Coverage
function classifyWmiError(expected: number[], actual: number[]): WmiErrorType {
  if (actual.length < expected.length) {
    // Check if first 1-2 digits were lost (primacy drop) or last 1-2 digits were lost (recency drop)
    const expStr = expected.join('');
    const actStr = actual.join('');
    if (actStr.length >= 2 && expStr.endsWith(actStr)) return 'primacy_drop';
    if (actStr.length >= 2 && expStr.startsWith(actStr)) return 'recency_drop';
    return 'omission';
  }
  if (actual.length === expected.length) {
    const sExp = [...expected].sort().join(',');
    const sAct = [...actual].sort().join(',');
    if (sExp === sAct) return 'transposition';
    if (expected[0] !== actual[0] && expected[expected.length - 1] === actual[actual.length - 1]) {
      return 'primacy_drop';
    }
    if (expected[expected.length - 1] !== actual[actual.length - 1] && expected[0] === actual[0]) {
      return 'recency_drop';
    }
  }
  return 'intrusion';
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : Math.round(sorted[mid]);
}

function computeFastErrorRate(trials: { correct: boolean; rtMs: number }[]): number {
  const correctRts = trials.filter((t) => t.correct).map((t) => t.rtMs);
  const wrongTrials = trials.filter((t) => !t.correct);
  if (wrongTrials.length === 0 || correctRts.length === 0) return 0;
  const medCorrect = computeMedian(correctRts);
  const fastErrors = wrongTrials.filter((t) => t.rtMs < medCorrect).length;
  return Math.round((fastErrors / wrongTrials.length) * 100);
}
// ============================================================================
// PART 2: MATHEMATICALLY VERIFIED PROCEDURAL GENERATORS
// ============================================================================

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// @@PICKER-START
type VerbalKind = 'similarities' | 'vocabulary' | 'information';

/**
 * Chooses the questions for one run of a verbal exercise.
 *  - Questions you have never seen come first, so nothing repeats until you have seen the whole
 *    set (checked per difficulty tier). After that, the ones you saw longest ago come back first.
 *  - Practice mode only: a question you missed comes back as a "review" question once its review
 *    day has arrived, at most `maxReview` per run.
 *  - Each language keeps its own history (the English and Persian questions are different sets).
 */
function pickVerbalItems<T extends { id: string; tier: 1 | 2 | 3 }>(
  bank: T[],
  kind: VerbalKind,
  queue: MasteryItem[],
  lang: Lang,
  opts: { perTier: number; fullMark: number; review: boolean; maxReview?: number; now?: number }
): { items: T[]; reviewIds: Set<string> } {
  const now = opts.now ?? Date.now();
  const rec = new Map<string, MasteryItem>();
  for (const m of queue) {
    if (!m || m.subtestId !== kind || typeof m.itemId !== 'string') continue;
    if (m.lang !== undefined && m.lang !== lang) continue;
    const prev = rec.get(m.itemId);
    if (!prev || (prev.lang === undefined && m.lang !== undefined)) rec.set(m.itemId, m); // a language-specific record beats an old one
  }
  const seenAt = (id: string) => rec.get(id)?.lastSeen ?? 0;

  const perTier: T[][] = ([1, 2, 3] as const).map((tier) => {
    const pool = bank.filter((x) => x.tier === tier);
    const fresh = shuffle(pool.filter((x) => !rec.has(x.id)));
    const seen = shuffle(pool.filter((x) => rec.has(x.id))).sort((a, b) => seenAt(a.id) - seenAt(b.id));
    return [...fresh, ...seen].slice(0, opts.perTier);
  });

  const reviewIds = new Set<string>();
  if (opts.review) {
    const maxReview = opts.maxReview ?? 2;
    const due = bank
      .filter((x) => {
        const r = rec.get(x.id);
        return !!r && r.lastScore < opts.fullMark && (r.nextReview ?? 0) <= now;
      })
      .sort((a, b) => (rec.get(a.id)!.lastScore - rec.get(b.id)!.lastScore) || (seenAt(a.id) - seenAt(b.id)));
    for (const d of due) {
      if (reviewIds.size >= maxReview) break;
      const list = perTier[d.tier - 1];
      if (list.some((x) => x.id === d.id)) { reviewIds.add(d.id); continue; }
      // swap it in for the lowest-priority pick of its tier (never another review question)
      let at = list.length - 1;
      while (at >= 0 && reviewIds.has(list[at].id)) at--;
      if (at < 0) continue;
      list[at] = d;
      reviewIds.add(d.id);
    }
  }
  return { items: perTier.flatMap((list) => shuffle(list)), reviewIds };
}

/** Writes one answered question into the history (returns a new queue). */
function applyMastery(queue: MasteryItem[], subtestId: VerbalKind, itemId: string, score: number, lang: Lang, now: number = Date.now()): MasteryItem[] {
  const full = subtestId === 'information' ? 1 : 2;
  const nextReview = now + (score >= full ? 3 : 1) * 86400000; // missed: ask again tomorrow; fully right: in 3 days
  let at = queue.findIndex((m) => m.subtestId === subtestId && m.itemId === itemId && m.lang === lang);
  if (at < 0) at = queue.findIndex((m) => m.subtestId === subtestId && m.itemId === itemId && m.lang === undefined);
  if (at >= 0) {
    const m = queue[at];
    const next: MasteryItem = { ...m, lang, lastScore: score, attempts: (m.attempts || 0) + 1, lastSeen: now, nextReview };
    return queue.map((x, i) => (i === at ? next : x));
  }
  return [...queue, { subtestId, itemId, lang, lastScore: score, attempts: 1, lastSeen: now, nextReview }];
}
// @@PICKER-END

// ----------------------------------------------------------------------------
// 2A. VISUAL PUZZLES: EXACT ATOMIC TRIANGLE-DISSECTION LATTICE (X-SPLIT)
// ----------------------------------------------------------------------------
// Grid of N x N cells (N=2 for 16 triangles, N=3 for 36 triangles).
// Each cell (r, c) is divided by BOTH diagonals into 4 right triangles:
//   dir 0 = North (top), 1 = East (right), 2 = South (bottom), 3 = West (left).
// Every 90° clockwise rotation maps (r, c, dir) -> (c, N - 1 - r, (dir + 1) % 4).
// Uses Mask36 = [lo, hi] (lo: bits 0..29, hi: bits 30..35) for fast exact cover.

type Mask36 = [number, number];

function maskZero(): Mask36 { return [0, 0]; }
function maskBit(idx: number): Mask36 {
  return idx < 30 ? [1 << idx, 0] : [0, 1 << (idx - 30)];
}
function maskOr(a: Mask36, b: Mask36): Mask36 { return [a[0] | b[0], a[1] | b[1]]; }
function maskAnd(a: Mask36, b: Mask36): Mask36 { return [a[0] & b[0], a[1] & b[1]]; }
function maskIsZero(a: Mask36): boolean { return a[0] === 0 && a[1] === 0; }
function maskEq(a: Mask36, b: Mask36): boolean { return a[0] === b[0] && a[1] === b[1]; }
function maskSubset(sub: Mask36, sup: Mask36): boolean {
  return (sub[0] & sup[0]) === sub[0] && (sub[1] & sup[1]) === sub[1];
}
function maskHas(m: Mask36, idx: number): boolean {
  return idx < 30 ? ((m[0] >> idx) & 1) === 1 : ((m[1] >> (idx - 30)) & 1) === 1;
}
function maskKey(m: Mask36): string { return `${m[0]}:${m[1]}`; }

interface TriCoord { r: number; c: number; d: number; } // d: 0=N, 1=E, 2=S, 3=W

function triToIdx(r: number, c: number, d: number, gridN: number): number {
  return (r * gridN + c) * 4 + d;
}
function idxToTri(idx: number, gridN: number): TriCoord {
  const cell = Math.floor(idx / 4);
  return { r: Math.floor(cell / gridN), c: cell % gridN, d: idx % 4 };
}

function getTriNeighbors(idx: number, gridN: number): number[] {
  const { r, c, d } = idxToTri(idx, gridN);
  const res: number[] = [
    triToIdx(r, c, (d + 1) % 4, gridN),
    triToIdx(r, c, (d + 3) % 4, gridN),
  ];
  if (d === 0 && r > 0) res.push(triToIdx(r - 1, c, 2, gridN));
  if (d === 2 && r < gridN - 1) res.push(triToIdx(r + 1, c, 0, gridN));
  if (d === 1 && c < gridN - 1) res.push(triToIdx(r, c + 1, 3, gridN));
  if (d === 3 && c > 0) res.push(triToIdx(r, c - 1, 1, gridN));
  return res;
}

function coordsToMask(coords: TriCoord[], gridN: number): Mask36 {
  let m = maskZero();
  for (const t of coords) {
    if (t.r < 0 || t.r >= gridN || t.c < 0 || t.c >= gridN) return maskZero();
    m = maskOr(m, maskBit(triToIdx(t.r, t.c, t.d, gridN)));
  }
  return m;
}

function maskToCoords(m: Mask36, gridN: number): TriCoord[] {
  const out: TriCoord[] = [];
  const total = gridN * gridN * 4;
  for (let i = 0; i < total; i++) {
    if (maskHas(m, i)) out.push(idxToTri(i, gridN));
  }
  return out;
}

function rotateCoords90(coords: TriCoord[], gridN: number): TriCoord[] {
  return coords.map((t) => ({ r: t.c, c: gridN - 1 - t.r, d: (t.d + 1) % 4 }));
}

function getAllValidPlacements(piece: TriCoord[], targetMask: Mask36, gridN: number): Mask36[] {
  const seen = new Set<string>();
  const placements: Mask36[] = [];
  let cur = piece;
  for (let rot = 0; rot < 4; rot++) {
    let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
    for (const t of cur) {
      if (t.r < minR) minR = t.r;
      if (t.r > maxR) maxR = t.r;
      if (t.c < minC) minC = t.c;
      if (t.c > maxC) maxC = t.c;
    }
    for (let dr = -minR; dr < gridN - maxR; dr++) {
      for (let dc = -minC; dc < gridN - maxC; dc++) {
        let m = maskZero();
        for (const t of cur) {
          m = maskOr(m, maskBit(triToIdx(t.r + dr, t.c + dc, t.d, gridN)));
        }
        if (maskSubset(m, targetMask)) {
          const k = maskKey(m);
          if (!seen.has(k)) {
            seen.add(k);
            placements.push(m);
          }
        }
      }
    }
    cur = rotateCoords90(cur, gridN);
  }
  return placements;
}

function canonicalPieceSig(coords: TriCoord[], gridN: number): string {
  let best = '';
  let cur = coords;
  for (let rot = 0; rot < 4; rot++) {
    let minR = Infinity, minC = Infinity;
    for (const t of cur) {
      if (t.r < minR) minR = t.r;
      if (t.c < minC) minC = t.c;
    }
    const norm = cur
      .map((t) => `${t.r - minR},${t.c - minC},${t.d}`)
      .sort()
      .join(';');
    if (!best || norm < best) best = norm;
    cur = rotateCoords90(cur, gridN);
  }
  return best;
}

// Curated authentic geometric silhouettes on 2x2 (16-tri) and 3x3 (36-tri) X-split lattices
interface SilhouetteDef {
  gridN: number;
  nameEn: string;
  nameFa: string;
  coords: TriCoord[];
}

function buildCell(r: number, c: number, dirs: number[] = [0, 1, 2, 3]): TriCoord[] {
  return dirs.map((d) => ({ r, c, d }));
}

const VP_SILHOUETTES_T1: SilhouetteDef[] = [
  // Regular Diamond on 2x2 (8 triangles)
  {
    gridN: 2, nameEn: 'Diamond', nameFa: 'لوزی',
    coords: [
      ...buildCell(0, 0, [1, 2]), ...buildCell(0, 1, [2, 3]),
      ...buildCell(1, 0, [0, 1]), ...buildCell(1, 1, [0, 3]),
    ],
  },
  // Wide Hexagon on 2x2 (12 triangles)
  {
    gridN: 2, nameEn: 'Hexagon', nameFa: 'شش‌ضلعی',
    coords: [
      ...buildCell(0, 0, [1, 2, 3]), ...buildCell(0, 1, [1, 2, 3]),
      ...buildCell(1, 0, [0, 1, 3]), ...buildCell(1, 1, [0, 1, 3]),
    ],
  },
  // Octagon-like Full Square minus corners? Actually Full 2x2 minus 2 corners = Trapezoid (12 tris)
  {
    gridN: 2, nameEn: 'Trapezoid', nameFa: 'ذوزنقه',
    coords: [
      ...buildCell(0, 0, [1, 2]), ...buildCell(0, 1, [2, 3]),
      ...buildCell(1, 0, [0, 1, 2, 3]), ...buildCell(1, 1, [0, 1, 2, 3]),
    ],
  },
  // Arrowhead on 2x2 (11 triangles)
  {
    gridN: 2, nameEn: 'Arrowhead', nameFa: 'پیکان',
    coords: [
      ...buildCell(0, 0, [1, 2]), ...buildCell(0, 1, [0, 1, 2, 3]),
      ...buildCell(1, 0, [0, 1, 2]), ...buildCell(1, 1, [0, 3]),
    ],
  },
  // Notched Shield on 2x2 (14 triangles)
  {
    gridN: 2, nameEn: 'Notched Shield', nameFa: 'سپر بریده‌دار',
    coords: [
      ...buildCell(0, 0, [0, 1, 2, 3]), ...buildCell(0, 1, [0, 1, 2, 3]),
      ...buildCell(1, 0, [0, 1, 3]), ...buildCell(1, 1, [0, 1, 3]),
    ],
  },
];

const VP_SILHOUETTES_T2: SilhouetteDef[] = [
  // Grand Octagon on 3x3 (20 triangles: center + 4 edge cells inner 3 tris)
  {
    gridN: 3, nameEn: 'Octagon', nameFa: 'هشت‌ضلعی',
    coords: [
      ...buildCell(1, 1, [0, 1, 2, 3]),
      ...buildCell(0, 1, [1, 2, 3]), ...buildCell(2, 1, [0, 1, 3]),
      ...buildCell(1, 0, [0, 1, 2]), ...buildCell(1, 2, [0, 2, 3]),
      ...buildCell(0, 0, [1, 2]), ...buildCell(0, 2, [2, 3]),
      ...buildCell(2, 0, [0, 1]), ...buildCell(2, 2, [0, 3]),
    ],
  },
  // Tall Chevron / Crown on 3x3 (18 triangles)
  {
    gridN: 3, nameEn: 'Chevron', nameFa: 'شورون (هشتی)',
    coords: [
      ...buildCell(0, 1, [0, 1, 2, 3]),
      ...buildCell(1, 0, [1, 2]), ...buildCell(1, 1, [0, 1, 3]), ...buildCell(1, 2, [2, 3]),
      ...buildCell(2, 0, [0, 1, 2]), ...buildCell(2, 2, [0, 2, 3]),
      ...buildCell(2, 1, [1, 3]),
    ],
  },
  // Broad Trapezoid on 3x3 (20 triangles)
  {
    gridN: 3, nameEn: 'Broad Trapezoid', nameFa: 'ذوزنقه پهن',
    coords: [
      ...buildCell(0, 1, [0, 1, 2, 3]),
      ...buildCell(0, 0, [1, 2]), ...buildCell(0, 2, [2, 3]),
      ...buildCell(1, 0, [0, 1, 2, 3]), ...buildCell(1, 1, [0, 1, 2, 3]), ...buildCell(1, 2, [0, 1, 2, 3]),
    ],
  },
  // Diamond Cross on 3x3 (16 triangles)
  {
    gridN: 3, nameEn: 'Diamond Cross', nameFa: 'صلیب لوزی',
    coords: [
      ...buildCell(1, 1, [0, 1, 2, 3]),
      ...buildCell(0, 1, [1, 2, 3]), ...buildCell(2, 1, [0, 1, 3]),
      ...buildCell(1, 0, [0, 1, 2]), ...buildCell(1, 2, [0, 2, 3]),
    ],
  },
  // Winged Hexagon on 3x3 (18 triangles)
  {
    gridN: 3, nameEn: 'Winged Hexagon', nameFa: 'شش‌ضلعی بال‌دار',
    coords: [
      ...buildCell(0, 1, [1, 2, 3]),
      ...buildCell(1, 0, [0, 1, 2]), ...buildCell(1, 1, [0, 1, 2, 3]), ...buildCell(1, 2, [0, 2, 3]),
      ...buildCell(2, 1, [0, 1, 3]),
      ...buildCell(0, 0, [2]), ...buildCell(2, 2, [0]),
    ],
  },
];

export interface VisualPuzzleOption {
  id: number;
  coords: TriCoord[];
  gridN: number;
  rotationDeg: number;
}

export interface VisualPuzzleItem {
  gridN: number;
  targetCoords: TriCoord[];
  silhouetteNameEn: string;
  silhouetteNameFa: string;
  options: VisualPuzzleOption[]; // 6 options
  solutionIndices: number[]; // sorted 3 indices (0..5)
  tier: 1 | 2 | 3;
}

function partitionMaskInto3(targetMask: Mask36, gridN: number): TriCoord[][] | null {
  const allTris = maskToCoords(targetMask, gridN).map((t) => triToIdx(t.r, t.c, t.d, gridN));
  const total = allTris.length;
  if (total < 8) return null;
  const targetSet = new Set(allTris);
  const s1 = Math.max(2, Math.floor(total / 3) + randInt(-1, 1));
  const s2 = Math.max(2, Math.floor((total - s1) / 2) + randInt(-1, 1));
  const s3 = total - s1 - s2;
  if (s3 < 2) return null;

  const used = new Set<number>();
  const growPiece = (size: number, remaining: Set<number>): number[] | null => {
    const remArr = Array.from(remaining);
    if (remArr.length < size) return null;
    const start = pick(remArr);
    const piece = [start];
    const pSet = new Set<number>([start]);
    while (piece.length < size) {
      const frontier: number[] = [];
      for (const node of piece) {
        for (const nb of getTriNeighbors(node, gridN)) {
          if (remaining.has(nb) && !pSet.has(nb)) frontier.push(nb);
        }
      }
      if (frontier.length === 0) return null;
      const next = pick(frontier);
      piece.push(next);
      pSet.add(next);
    }
    return piece;
  };

  const rem1 = new Set(targetSet);
  const p1 = growPiece(s1, rem1);
  if (!p1) return null;
  p1.forEach((x) => { rem1.delete(x); used.add(x); });

  const p2 = growPiece(s2, rem1);
  if (!p2) return null;
  p2.forEach((x) => { rem1.delete(x); used.add(x); });

  const p3 = Array.from(rem1);
  if (p3.length !== s3) return null;
  // Check connectivity of p3 via BFS
  const p3Set = new Set(p3);
  const visited = new Set<number>([p3[0]]);
  const queue = [p3[0]];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of getTriNeighbors(cur, gridN)) {
      if (p3Set.has(nb) && !visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  if (visited.size !== p3.length) return null;

  return [
    p1.map((i) => idxToTri(i, gridN)),
    p2.map((i) => idxToTri(i, gridN)),
    p3.map((i) => idxToTri(i, gridN)),
  ];
}

function mutatePieceToDistractor(piece: TriCoord[], gridN: number): TriCoord[] | null {
  const idxs = piece.map((t) => triToIdx(t.r, t.c, t.d, gridN));
  const pSet = new Set(idxs);
  // Add 1 adjacent triangle or swap 1 triangle for an adjacent one
  const mode = Math.random() < 0.5 ? 'add' : 'swap';
  const frontier: number[] = [];
  for (const x of idxs) {
    for (const nb of getTriNeighbors(x, gridN)) {
      if (!pSet.has(nb)) frontier.push(nb);
    }
  }
  if (frontier.length === 0) return null;
  if (mode === 'add') {
    const added = pick(frontier);
    return [...idxs, added].map((i) => idxToTri(i, gridN));
  } else {
    // remove 1 leaf-like node and add 1 frontier node
    const candidateRem = shuffle(idxs);
    for (const rem of candidateRem) {
      const next = idxs.filter((x) => x !== rem);
      next.push(pick(frontier));
      const nSet = new Set(next);
      // Verify connectivity
      const vis = new Set<number>([next[0]]);
      const q = [next[0]];
      while (q.length) {
        const cur = q.shift()!;
        for (const nb of getTriNeighbors(cur, gridN)) {
          if (nSet.has(nb) && !vis.has(nb)) { vis.add(nb); q.push(nb); }
        }
      }
      if (vis.size === next.length) {
        return next.map((i) => idxToTri(i, gridN));
      }
    }
    return null;
  }
}

function countExactCoverTriples(optionPlacements: Mask36[][], targetMask: Mask36): number[][] {
  const valid: number[][] = [];
  for (let i = 0; i < 6; i++) {
    if (optionPlacements[i].length === 0) continue;
    for (let j = i + 1; j < 6; j++) {
      if (optionPlacements[j].length === 0) continue;
      for (let k = j + 1; k < 6; k++) {
        if (optionPlacements[k].length === 0) continue;
        let found = false;
        for (const a of optionPlacements[i]) {
          for (const b of optionPlacements[j]) {
            if (!maskIsZero(maskAnd(a, b))) continue;
            const ab = maskOr(a, b);
            for (const c of optionPlacements[k]) {
              if (!maskIsZero(maskAnd(ab, c))) continue;
              if (maskEq(maskOr(ab, c), targetMask)) {
                found = true;
                break;
              }
            }
            if (found) break;
          }
          if (found) break;
        }
        if (found) valid.push([i, j, k]);
        if (valid.length > 1) return valid; // early exit
      }
    }
  }
  return valid;
}

function generateVisualPuzzle(tier: 1 | 2 | 3): VisualPuzzleItem {
  const pool = tier === 1 ? VP_SILHOUETTES_T1 : VP_SILHOUETTES_T2;
  for (let attempt = 0; attempt < 80; attempt++) {
    const sil = pick(pool);
    const gridN = sil.gridN;
    const targetMask = coordsToMask(sil.coords, gridN);
    const parts = partitionMaskInto3(targetMask, gridN);
    if (!parts) continue;

    // Require distinct canonical signatures for the 3 solution pieces if possible
    const sigs = new Set<string>(parts.map((p) => canonicalPieceSig(p, gridN)));
    const distractors: TriCoord[][] = [];
    for (let dTry = 0; dTry < 40 && distractors.length < 3; dTry++) {
      const base = pick(parts);
      const cand = mutatePieceToDistractor(base, gridN);
      if (!cand) continue;
      const sig = canonicalPieceSig(cand, gridN);
      if (sigs.has(sig)) continue;
      sigs.add(sig);
      distractors.push(cand);
    }
    if (distractors.length < 3) continue;

    const rawOptions = [
      { coords: parts[0], isSol: true },
      { coords: parts[1], isSol: true },
      { coords: parts[2], isSol: true },
      { coords: distractors[0], isSol: false },
      { coords: distractors[1], isSol: false },
      { coords: distractors[2], isSol: false },
    ];
    const shuffled = shuffle(rawOptions);
    const placements = shuffled.map((o) => getAllValidPlacements(o.coords, targetMask, gridN));
    const exactSolutions = countExactCoverTriples(placements, targetMask);
    if (exactSolutions.length === 1) {
      const solIndices = shuffled
        .map((o, idx) => (o.isSol ? idx : -1))
        .filter((x) => x >= 0)
        .sort((a, b) => a - b);
      // Confirm unique solution matches our intended 3 pieces
      if (
        exactSolutions[0][0] === solIndices[0] &&
        exactSolutions[0][1] === solIndices[1] &&
        exactSolutions[0][2] === solIndices[2]
      ) {
        const options: VisualPuzzleOption[] = shuffled.map((o, idx) => {
          const rotSteps = tier === 1 ? randInt(0, 1) : randInt(0, 3);
          let dispCoords = o.coords;
          for (let r = 0; r < rotSteps; r++) dispCoords = rotateCoords90(dispCoords, gridN);
          return {
            id: idx,
            coords: dispCoords,
            gridN,
            rotationDeg: rotSteps * 90,
          };
        });
        return {
          gridN,
          targetCoords: sil.coords,
          silhouetteNameEn: sil.nameEn,
          silhouetteNameFa: sil.nameFa,
          options,
          solutionIndices: solIndices,
          tier,
        };
      }
    }
  }
  // Guaranteed deterministic fallback (2x2 Diamond exact-cover verified)
  const fbSil = VP_SILHOUETTES_T1[0];
  const p1: TriCoord[] = [{ r: 0, c: 0, d: 1 }, { r: 0, c: 0, d: 2 }, { r: 0, c: 1, d: 3 }];
  const p2: TriCoord[] = [{ r: 0, c: 1, d: 2 }, { r: 1, c: 1, d: 0 }, { r: 1, c: 1, d: 3 }];
  const p3: TriCoord[] = [{ r: 1, c: 0, d: 0 }, { r: 1, c: 0, d: 1 }];
  const d1: TriCoord[] = [{ r: 0, c: 0, d: 0 }, { r: 0, c: 0, d: 1 }, { r: 0, c: 0, d: 2 }, { r: 0, c: 0, d: 3 }];
  const d2: TriCoord[] = [{ r: 0, c: 0, d: 1 }, { r: 0, c: 1, d: 3 }, { r: 0, c: 1, d: 0 }];
  const d3: TriCoord[] = [{ r: 1, c: 0, d: 2 }, { r: 1, c: 0, d: 3 }, { r: 1, c: 0, d: 0 }, { r: 1, c: 0, d: 1 }];
  return {
    gridN: 2,
    targetCoords: fbSil.coords,
    silhouetteNameEn: fbSil.nameEn,
    silhouetteNameFa: fbSil.nameFa,
    options: [p1, d1, p2, d2, p3, d3].map((coords, id) => ({ id, coords, gridN: 2, rotationDeg: 0 })),
    solutionIndices: [0, 2, 4],
    tier,
  };
}

// ----------------------------------------------------------------------------
// 2B. MATRIX REASONING: ASYMMETRIC-SAFE 4-TIER ENGINE
// ----------------------------------------------------------------------------

type AsymGlyph = 'arrow' | 'l_bracket' | 'notched_wedge' | 'corner_frame' | 'clock_hand' | 'flag_vane';
type SymShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'hexagon';
type FillStyle = 'solid' | 'outline' | 'striped';

const ASYMMETRIC_GLYPHS: AsymGlyph[] = [
  'arrow', 'l_bracket', 'notched_wedge', 'corner_frame', 'clock_hand', 'flag_vane',
];
const SYMMETRIC_SHAPES: SymShape[] = ['circle', 'square', 'triangle', 'diamond', 'hexagon'];
// 'corner_frame' with a solid fill is a plain black square, so turning it changes nothing the eye can see.
// Every item whose rule is a rotation uses only glyphs whose turn is always visible.
const ROTATABLE_GLYPHS: AsymGlyph[] = ASYMMETRIC_GLYPHS.filter((g) => g !== 'corner_frame');
const FILL_STYLES: FillStyle[] = ['solid', 'outline', 'striped'];

interface MatrixCell {
  kind: 'shape' | 'boolean_spokes' | 'boolean_dots' | 'triple';
  shape?: AsymGlyph | SymShape;
  fill?: FillStyle;
  rotation?: number; // 0, 90, 180, 270 — ONLY non-zero for AsymGlyph!
  count?: number; // 1..4
  spokesMask?: number; // 8-bit mask for 8 radial spokes/segments
  dotsMask?: number; // 9-bit mask for 3x3 dot matrix
  outerFrame?: SymShape;
  innerGlyph?: AsymGlyph;
  innerRot?: number;
  pipCount?: number;
}

export interface MatrixItem {
  tier: 1 | 2 | 3 | 4;
  layout: '1x5' | '2x2' | '3x3';
  cells: (MatrixCell | null)[]; // null is the missing '?' cell
  options: MatrixCell[]; // 5 options
  correctIndex: number; // 0..4
  ruleEn: string;
  ruleFa: string;
}

function matrixCellSig(c: MatrixCell): string {
  return JSON.stringify([
    c.kind, c.shape ?? '', c.fill ?? '', c.rotation ?? 0, c.count ?? 0,
    c.spokesMask ?? 0, c.dotsMask ?? 0, c.outerFrame ?? '', c.innerGlyph ?? '',
    c.innerRot ?? 0, c.pipCount ?? 0,
  ]);
}

// Signature of what the eye actually sees: a turn that cannot be seen does not make a different picture.
function matrixVisualSig(c: MatrixCell): string {
  const flat = c.kind === 'shape' && c.shape === 'corner_frame' && c.fill === 'solid';
  const innerFlat = c.kind === 'triple' && c.innerGlyph === 'corner_frame';
  return matrixCellSig({
    ...c,
    rotation: flat ? 0 : c.rotation,
    innerRot: innerFlat ? 0 : c.innerRot,
  });
}

// A random near-miss of the answer, used only when the planned wrong answers run out.
function mutateMatrixCell(a: MatrixCell): MatrixCell {
  const m: MatrixCell = { ...a };
  if (a.kind === 'shape') {
    const t = Math.floor(Math.random() * 3);
    if (t === 0) m.fill = pick(FILL_STYLES);
    else if (t === 1) m.shape = pick(ROTATABLE_GLYPHS);
    else m.rotation = pick([0, 90, 180, 270]);
  } else if (a.kind === 'triple') {
    const t = Math.floor(Math.random() * 3);
    if (t === 0) m.innerRot = pick([0, 90, 180, 270]);
    else if (t === 1) m.pipCount = ((a.pipCount ?? 1) % 3) + 1;
    else m.outerFrame = pick(SYMMETRIC_SHAPES);
  } else if (a.kind === 'boolean_spokes') {
    m.spokesMask = ((a.spokesMask ?? 0) ^ (1 << Math.floor(Math.random() * 8))) || 1;
  } else {
    m.dotsMask = ((a.dotsMask ?? 0) ^ (1 << Math.floor(Math.random() * 9))) || 1;
  }
  return m;
}

function buildUniqueOptions(answer: MatrixCell, candidates: MatrixCell[]): { options: MatrixCell[]; correctIndex: number } {
  const seen = new Set<string>([matrixVisualSig(answer)]);
  const distractors: MatrixCell[] = [];
  for (const cand of candidates) {
    const sig = matrixVisualSig(cand);
    if (!seen.has(sig)) {
      seen.add(sig);
      distractors.push(cand);
      if (distractors.length === 4) break;
    }
  }
  for (let guard = 0; distractors.length < 4 && guard < 400; guard++) {
    const cand = mutateMatrixCell(answer);
    const sig = matrixVisualSig(cand);
    if (!seen.has(sig)) {
      seen.add(sig);
      distractors.push(cand);
    }
  }
  const all = shuffle([answer, ...distractors]);
  const ansSig = matrixVisualSig(answer);
  const correctIndex = all.findIndex((o) => matrixVisualSig(o) === ansSig);
  return { options: all, correctIndex };
}

function generateMatrixItem(tier: 1 | 2 | 3 | 4): MatrixItem {
  if (tier === 1) {
    // Authentic 1x5 sequence OR 2x2 analogy using asymmetric rotation or count
    if (Math.random() < 0.55) {
      const glyph = pick(ROTATABLE_GLYPHS);
      const startRot = pick([0, 90, 180, 270]);
      const step = pick([90, 270]); // +90 CW or -90 CCW
      const fill = pick(FILL_STYLES);
      const seq: MatrixCell[] = [];
      for (let i = 0; i < 5; i++) {
        seq.push({ kind: 'shape', shape: glyph, fill, rotation: (startRot + step * i) % 360, count: 1 });
      }
      const answer = seq[4];
      const cells: (MatrixCell | null)[] = [seq[0], seq[1], seq[2], seq[3], null];
      const cands: MatrixCell[] = [
        { ...answer, rotation: (answer.rotation! + 90) % 360 },
        { ...answer, rotation: (answer.rotation! + 180) % 360 },
        { ...answer, rotation: (answer.rotation! + 270) % 360 },
        { ...answer, fill: FILL_STYLES.find((f) => f !== fill)! },
        { ...answer, shape: ASYMMETRIC_GLYPHS.find((g) => g !== glyph)! },
      ];
      const { options, correctIndex } = buildUniqueOptions(answer, cands);
      return {
        tier: 1, layout: '1x5', cells, options, correctIndex,
        ruleEn: `Sequential 90° ${step === 90 ? 'clockwise' : 'counter-clockwise'} rotation of an asymmetric glyph.`,
        ruleFa: `چرخش متوالی ۹۰ درجه ${step === 90 ? 'ساعت‌گرد' : 'پادساعت‌گرد'} یک نماد نامتقارن.`,
      };
    } else {
      // 2x2 analogy: row changes fill, col changes count or asymmetric rotation
      const glyph = pick(ROTATABLE_GLYPHS);
      const [f0, f1] = shuffle(FILL_STYLES);
      const r0 = pick([0, 90, 180, 270]);
      const r1 = (r0 + 90) % 360;
      const c00: MatrixCell = { kind: 'shape', shape: glyph, fill: f0, rotation: r0, count: 1 };
      const c01: MatrixCell = { kind: 'shape', shape: glyph, fill: f0, rotation: r1, count: 1 };
      const c10: MatrixCell = { kind: 'shape', shape: glyph, fill: f1, rotation: r0, count: 1 };
      const answer: MatrixCell = { kind: 'shape', shape: glyph, fill: f1, rotation: r1, count: 1 };
      const cands: MatrixCell[] = [
        { ...answer, rotation: r0 },
        { ...answer, rotation: (r1 + 90) % 360 },
        { ...answer, fill: f0 },
        { ...answer, rotation: (r1 + 180) % 360 },
        { ...answer, fill: FILL_STYLES.find((f) => f !== f0 && f !== f1)! },
      ];
      const { options, correctIndex } = buildUniqueOptions(answer, cands);
      return {
        tier: 1, layout: '2x2', cells: [c00, c01, c10, null], options, correctIndex,
        ruleEn: '2×2 visual analogy: moving right rotates 90° clockwise; moving down changes fill shading.',
        ruleFa: 'قیاس دیداری ۲×۲: حرکت به راست ۹۰ درجه ساعت‌گرد می‌چرخاند و حرکت به پایین نوع هاشور را تغییر می‌دهد.',
      };
    }
  }

  if (tier === 2) {
    // 3x3 Dual-rule Latin distribution (3 asymmetric glyphs x 3 fills) + 90° step rotation per column
    const useRot = Math.random() < 0.65;
    const glyphs = shuffle(useRot ? ROTATABLE_GLYPHS : ASYMMETRIC_GLYPHS).slice(0, 3);
    const fills = shuffle(FILL_STYLES);
    const baseRot = pick([0, 90, 180, 270]);
    const grid: MatrixCell[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        grid.push({
          kind: 'shape',
          shape: useRot ? glyphs[r] : glyphs[(r + c) % 3],
          fill: fills[(r + 2 * c) % 3],
          rotation: useRot ? (baseRot + c * 90) % 360 : 0,
          count: 1,
        });
      }
    }
    const answer = grid[8];
    const cells: (MatrixCell | null)[] = [...grid.slice(0, 8), null];
    const cands: MatrixCell[] = [
      { ...answer, fill: fills.find((f) => f !== answer.fill)! },
      { ...answer, shape: glyphs.find((g) => g !== answer.shape)! },
      { ...answer, rotation: ((answer.rotation ?? 0) + 90) % 360 },
      { ...answer, rotation: ((answer.rotation ?? 0) + 180) % 360 },
      { ...answer, shape: glyphs.find((g) => g !== answer.shape)!, fill: fills.find((f) => f !== answer.fill)! },
      { ...answer, rotation: ((answer.rotation ?? 0) + 270) % 360 },
    ];
    const { options, correctIndex } = buildUniqueOptions(answer, cands);
    return {
      tier: 2, layout: '3x3', cells, options, correctIndex,
      ruleEn: useRot
        ? '3×3: each row has its own shape that turns 90° clockwise with every step to the right; the fills form a Latin square (each fill once in every row and column).'
        : '3×3 dual-rule Latin square: every row and column contains each shape and each fill exactly once.',
      ruleFa: useRot
        ? '۳×۳: هر سطر شکل مخصوص خود را دارد که با هر قدم به راست ۹۰ درجه ساعت‌گرد می‌چرخد؛ نوع رنگ‌آمیزی‌ها مربع لاتین هستند (در هر سطر و ستون هر نوع دقیقاً یک بار).'
        : 'مربع لاتین دوقانونی ۳×۳: در هر سطر و ستون هر شکل و هر نوع رنگ‌آمیزی دقیقاً یک بار می‌آید.',
    };
  }

  if (tier === 3) {
    // 3x3 Boolean overlay (XOR, UNION, INTERSECTION) on crisp 8-spoke radial frames or 3x3 dots
    const op = pick<'XOR' | 'UNION' | 'INTERSECTION'>(['XOR', 'UNION', 'INTERSECTION']);
    const useSpokes = Math.random() < 0.6;
    const bitCount = useSpokes ? 8 : 9;
    const grid: MatrixCell[] = [];

    const makeRow = (): [number, number, number] => {
      for (let t = 0; t < 40; t++) {
        let a = 0, b = 0;
        for (let i = 0; i < bitCount; i++) {
          if (Math.random() < (op === 'INTERSECTION' ? 0.62 : 0.45)) a |= 1 << i;
          if (Math.random() < (op === 'INTERSECTION' ? 0.62 : 0.45)) b |= 1 << i;
        }
        const c = op === 'XOR' ? (a ^ b) : op === 'UNION' ? (a | b) : (a & b);
        const pop = (x: number) => { let k = 0; while (x) { x &= x - 1; k++; } return k; };
        if (pop(a) >= 2 && pop(b) >= 2 && pop(c) >= 2 && pop(c) <= bitCount - 1 && a !== b && c !== a && c !== b) {
          return [a, b, c];
        }
      }
      return op === 'XOR' ? [0b00110101, 0b01010110, 0b01100011] : op === 'UNION' ? [0b00010101, 0b01001010, 0b01011111] : [0b01110111, 0b01011101, 0b01010101];
    };

    for (let r = 0; r < 3; r++) {
      const [m1, m2, m3] = makeRow();
      for (const m of [m1, m2, m3]) {
        grid.push(useSpokes ? { kind: 'boolean_spokes', spokesMask: m } : { kind: 'boolean_dots', dotsMask: m });
      }
    }
    const answer = grid[8];
    const ansMask = useSpokes ? answer.spokesMask! : answer.dotsMask!;
    const cands: MatrixCell[] = [];
    const bitOrder = shuffle(Array.from({ length: bitCount }, (_, i) => i));
    for (const bit of bitOrder) {
      const mutated = ansMask ^ (1 << bit);
      if (mutated > 0 && mutated !== ansMask) {
        cands.push(useSpokes ? { kind: 'boolean_spokes', spokesMask: mutated } : { kind: 'boolean_dots', dotsMask: mutated });
      }
    }
    if (cands.length < 4) {
      for (let i = 0; i < bitOrder.length && cands.length < 8; i++) {
        for (let j = i + 1; j < bitOrder.length && cands.length < 8; j++) {
          const mutated = ansMask ^ (1 << bitOrder[i]) ^ (1 << bitOrder[j]);
          if (mutated > 0 && mutated !== ansMask) {
            cands.push(useSpokes ? { kind: 'boolean_spokes', spokesMask: mutated } : { kind: 'boolean_dots', dotsMask: mutated });
          }
        }
      }
    }
    const { options, correctIndex } = buildUniqueOptions(answer, cands);
    const opNameEn = op === 'XOR' ? 'XOR (keep segments appearing in only one of Col 1 or Col 2)' : op === 'UNION' ? 'Union (combine all segments from Col 1 and Col 2)' : 'Intersection (keep only segments shared by Col 1 and Col 2)';
    const opNameFa = op === 'XOR' ? 'انحصاری (حذف بخش‌های مشترک ستون ۱ و ۲ و حفظ بخش‌های غیرمشترک)' : op === 'UNION' ? 'اجتماع (ترکیب تمام بخش‌های ستون ۱ و ۲)' : 'اشتراک (حفظ تنها بخش‌های مشترک بین ستون ۱ و ۲)';
    return {
      tier: 3, layout: '3x3', cells: [...grid.slice(0, 8), null], options, correctIndex,
      ruleEn: `Row-wise Boolean overlay: Col 3 = Col 1 ${opNameEn}.`,
      ruleFa: `هم‌پوشانی بولی سطری: ستون ۳ حاصل ${opNameFa} است.`,
    };
  }

  // Tier 4: Triple-rule synthesis (outer frame Latin square + inner asymmetric glyph 90° rotation + pip count 1-2-3 Latin square)
  const frames = shuffle(SYMMETRIC_SHAPES).slice(0, 3);
  const innerGlyph = pick(ROTATABLE_GLYPHS);
  const startRot = pick([0, 90, 180, 270]);
  const grid: MatrixCell[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      grid.push({
        kind: 'triple',
        outerFrame: frames[(r + c) % 3],
        innerGlyph,
        innerRot: (startRot + c * 90 + r * 180) % 360,
        pipCount: ((r + 2 * c) % 3) + 1,
      });
    }
  }
  const answer = grid[8];
  const cands: MatrixCell[] = [
    { ...answer, innerRot: (answer.innerRot! + 90) % 360 },
    { ...answer, innerRot: (answer.innerRot! + 180) % 360 },
    { ...answer, outerFrame: frames.find((f) => f !== answer.outerFrame)! },
    { ...answer, pipCount: (answer.pipCount! % 3) + 1 },
    { ...answer, outerFrame: frames.find((f) => f !== answer.outerFrame)!, pipCount: (answer.pipCount! % 3) + 1 },
  ];
  const { options, correctIndex } = buildUniqueOptions(answer, cands);
  return {
    tier: 4, layout: '3x3', cells: [...grid.slice(0, 8), null], options, correctIndex,
    ruleEn: 'Triple-rule synthesis: outer frame follows a Latin square, inner glyph rotates +90° across columns (+180° down rows), and corner dots distribute 1-2-3.',
    ruleFa: 'ترکیب سه‌قانونی: قاب بیرونی مربع لاتین است، نماد داخلی در ستون‌ها ۹۰ درجه (و در سطرها ۱۸۰ درجه) می‌چرخد و تعداد نقطه‌ها به صورت ۱-۲-۳ توزیع می‌شود.',
  };
}

// ----------------------------------------------------------------------------
// 2C. FIGURE WEIGHTS: EXACT RATIONAL RREF LINEAR-SYSTEM ENGINE
// ----------------------------------------------------------------------------

interface Frac { n: number; d: number; }

function gcd(a: number, b: number): number {
  let x = Math.abs(a), y = Math.abs(b);
  while (y !== 0) { const t = y; y = x % y; x = t; }
  return x || 1;
}
function frac(n: number, d = 1): Frac {
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
function fSub(a: Frac, b: Frac): Frac { return frac(a.n * b.d - b.n * a.d, a.d * b.d); }
function fMul(a: Frac, b: Frac): Frac { return frac(a.n * b.n, a.d * b.d); }
function fDiv(a: Frac, b: Frac): Frac { return frac(a.n * b.d, a.d * b.n); }

// Computes RREF over Q and returns rank of matrix
function rationalRank(rows: number[][]): number {
  const m = rows.length;
  if (m === 0) return 0;
  const n = rows[0].length;
  const mat: Frac[][] = rows.map((r) => r.map((v) => frac(v, 1)));
  let lead = 0;
  for (let r = 0; r < m && lead < n; r++) {
    let i = r;
    while (i < m && mat[i][lead].n === 0) i++;
    if (i === m) {
      lead++;
      r--;
      continue;
    }
    [mat[r], mat[i]] = [mat[i], mat[r]];
    const lv = mat[r][lead];
    for (let j = 0; j < n; j++) mat[r][j] = fDiv(mat[r][j], lv);
    for (let k = 0; k < m; k++) {
      if (k !== r && mat[k][lead].n !== 0) {
        const factor = mat[k][lead];
        for (let j = 0; j < n; j++) {
          mat[k][j] = fSub(mat[k][j], fMul(factor, mat[r][j]));
        }
      }
    }
    lead++;
  }
  let rank = 0;
  for (let r = 0; r < m; r++) {
    if (mat[r].some((v) => v.n !== 0)) rank++;
  }
  return rank;
}

// Verify via exact rational RREF that targetDiffVec (leftPan - rightPan) is uniquely forced to 0
// i.e. rank([eqs; targetDiffVec]) === rank(eqs) for the true answer, and > rank(eqs) for any false weight!
function isLinearlyForced(eqRows: number[][], targetDiffVec: number[]): boolean {
  const baseRank = rationalRank(eqRows);
  const augRank = rationalRank([...eqRows, targetDiffVec]);
  return augRank === baseRank;
}

type WeightShapeId = 0 | 1 | 2 | 3 | 4;
const WEIGHT_SHAPES: { id: WeightShapeId; color: string; en: string; fa: string; glyph: 'circle' | 'square' | 'triangle' | 'diamond' | 'pentagon' }[] = [
  { id: 0, color: '#dc2626', en: 'Red Circle', fa: 'دایره قرمز', glyph: 'circle' },
  { id: 1, color: '#2563eb', en: 'Blue Square', fa: 'مربع آبی', glyph: 'square' },
  { id: 2, color: '#d97706', en: 'Amber Triangle', fa: 'مثلث زرد', glyph: 'triangle' },
  { id: 3, color: '#059669', en: 'Green Diamond', fa: 'لوزی سبز', glyph: 'diamond' },
  { id: 4, color: '#7c3aed', en: 'Violet Pentagon', fa: 'پنج‌ضلعی بنفش', glyph: 'pentagon' },
];

export interface ScaleBalance {
  left: WeightShapeId[];
  right: WeightShapeId[];
}

export interface FigureWeightItem {
  tier: 1 | 2 | 3;
  scales: ScaleBalance[]; // 2 or 3 balanced given scales
  targetLeft: WeightShapeId[];
  options: WeightShapeId[][]; // 5 options
  correctIndex: number;
  timeLimitSec: number;
  walkthroughEn: string;
  walkthroughFa: string;
}

function panWeight(pan: WeightShapeId[], weights: number[]): number {
  return pan.reduce<number>((s, id) => s + weights[id], 0);
}
function panVec(left: WeightShapeId[], right: WeightShapeId[], numShapes: number): number[] {
  const v = new Array(numShapes).fill(0);
  for (const x of left) v[x] += 1;
  for (const x of right) v[x] -= 1;
  return v;
}
function panSig(pan: WeightShapeId[]): string {
  return [...pan].sort((a, b) => a - b).join(',');
}

function formatPanText(pan: WeightShapeId[], lang: Lang): string {
  const counts = new Map<WeightShapeId, number>();
  for (const x of pan) counts.set(x, (counts.get(x) || 0) + 1);
  const parts: string[] = [];
  counts.forEach((cnt, id) => {
    const label = lang === 'fa' ? WEIGHT_SHAPES[id].fa : WEIGHT_SHAPES[id].en;
    parts.push(cnt > 1 ? `${fmtNum(cnt, lang)}× ${label}` : label);
  });
  return parts.join(' + ');
}

function generateFigureWeightItem(tier: 1 | 2 | 3): FigureWeightItem {
  const numShapes = tier === 1 ? 3 : tier === 2 ? 4 : 5;
  const timeLimitSec = tier === 1 ? 20 : tier === 2 ? 30 : 40;

  for (let attempt = 0; attempt < 120; attempt++) {
    // Generate clean distinct integer weights
    const weights = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]).slice(0, numShapes);
    const activeIds = Array.from({ length: numShapes }, (_, i) => i as WeightShapeId);

    // Helper to build a random small pan (1..4 shapes)
    const randPan = (minLen: number, maxLen: number): WeightShapeId[] => {
      const len = randInt(minLen, maxLen);
      const out: WeightShapeId[] = [];
      for (let i = 0; i < len; i++) out.push(pick(activeIds));
      return out.sort((a, b) => a - b);
    };

    // Build candidate balanced scales
    const scales: ScaleBalance[] = [];
    const eqRows: number[][] = [];
    const neededScales = tier === 1 ? 2 : 3;

    // Pre-enumerate all small pans up to size 4 grouped by weight
    const pansByWeight = new Map<number, WeightShapeId[][]>();
    const pushPan = (p: WeightShapeId[]) => {
      const w = panWeight(p, weights);
      if (!pansByWeight.has(w)) pansByWeight.set(w, []);
      pansByWeight.get(w)!.push(p);
    };
    for (let a = 0; a < numShapes; a++) {
      pushPan([a as WeightShapeId]);
      for (let b = a; b < numShapes; b++) {
        pushPan([a as WeightShapeId, b as WeightShapeId]);
        for (let c = b; c < numShapes; c++) {
          pushPan([a as WeightShapeId, b as WeightShapeId, c as WeightShapeId]);
        }
      }
    }

    const weightKeys = shuffle(Array.from(pansByWeight.keys()));
    for (const w of weightKeys) {
      if (scales.length >= neededScales) break;
      const group = shuffle(pansByWeight.get(w)!);
      for (let i = 0; i < group.length && scales.length < neededScales; i++) {
        for (let j = i + 1; j < group.length && scales.length < neededScales; j++) {
          let L = [...group[i]];
          let R = [...group[j]];
          // Avoid trivial identity or overlapping pans unless Tier 3 cancellation trap
          const hasOverlap = L.some((x) => R.includes(x));
          if (hasOverlap) continue;
          const vec = panVec(L, R, numShapes);
          if (rationalRank([...eqRows, vec]) > rationalRank(eqRows)) {
            // Optional Tier 3 cancellation trap: add 1 identical shape to both sides on scale 1
            if (tier === 3 && scales.length === 0 && L.length <= 2 && R.length <= 2) {
              const trap = pick(activeIds);
              L = [...L, trap].sort((a, b) => a - b);
              R = [...R, trap].sort((a, b) => a - b);
            }
            scales.push({ left: L, right: R });
            eqRows.push(vec);
            break;
          }
        }
      }
    }
    if (scales.length < neededScales) continue;

    // Pick a targetLeft and targetRight that is NOT already a given scale, and IS linearly forced via exact RREF!
    const givenSigs = new Set(scales.map((s) => `${panSig(s.left)}=${panSig(s.right)}`));
    scales.forEach((s) => givenSigs.add(`${panSig(s.right)}=${panSig(s.left)}`));

    let targetLeft: WeightShapeId[] | null = null;
    let targetRight: WeightShapeId[] | null = null;

    for (let t = 0; t < 40; t++) {
      const L = randPan(tier === 1 ? 1 : 2, tier === 3 ? 3 : 2);
      const w = panWeight(L, weights);
      const matches = shuffle(pansByWeight.get(w) || []);
      for (const R of matches) {
        if (panSig(L) === panSig(R)) continue;
        if (L.some((x) => R.includes(x))) continue;
        if (givenSigs.has(`${panSig(L)}=${panSig(R)}`)) continue;
        const diff = panVec(L, R, numShapes);
        if (isLinearlyForced(eqRows, diff)) {
          targetLeft = L;
          targetRight = R;
          break;
        }
      }
      if (targetLeft && targetRight) break;
    }

    if (!targetLeft || !targetRight) continue;

    // Generate 4 plausible distractors with strictly different weights (within ±1..±4)
    const targetW = panWeight(targetLeft, weights);
    const seenSigs = new Set<string>([panSig(targetRight), panSig(targetLeft)]);
    const distractors: WeightShapeId[][] = [];

    const deltaPool = shuffle([-1, 1, -2, 2, -3, 3, -4, 4]);
    for (const delta of deltaPool) {
      if (distractors.length >= 4) break;
      const candList = shuffle(pansByWeight.get(targetW + delta) || []);
      for (const cand of candList) {
        const sig = panSig(cand);
        if (!seenSigs.has(sig) && cand.length <= 3) {
          seenSigs.add(sig);
          distractors.push(cand);
          break;
        }
      }
    }
    if (distractors.length < 4) continue;

    const allOptions = shuffle([targetRight, ...distractors]);
    const ansSig = panSig(targetRight);
    const correctIndex = allOptions.findIndex((o) => panSig(o) === ansSig);

    // Build step-by-step Algebraic Elimination & Cancellation Walkthrough locked to active language
    const stepsEn: string[] = [];
    const stepsFa: string[] = [];
    scales.forEach((sc, idx) => {
      const common: WeightShapeId[] = [];
      const remL = [...sc.left];
      const remR = [...sc.right];
      for (let i = remL.length - 1; i >= 0; i--) {
        const j = remR.indexOf(remL[i]);
        if (j !== -1) {
          common.push(remL[i]);
          remL.splice(i, 1);
          remR.splice(j, 1);
        }
      }
      if (common.length > 0) {
        stepsEn.push(
          `Step ${fmtNum(idx + 1, 'en')}: Cancel ${formatPanText(common, 'en')} from both pans of Scale ${fmtNum(idx + 1, 'en')} → ${formatPanText(remL, 'en')} = ${formatPanText(remR, 'en')}.`
        );
        stepsFa.push(
          `گام ${fmtNum(idx + 1, 'fa')}: حذف ${formatPanText(common, 'fa')} از دو کفه ترازوی ${fmtNum(idx + 1, 'fa')} ← ${formatPanText(remL, 'fa')} = ${formatPanText(remR, 'fa')}.`
        );
      } else {
        stepsEn.push(
          `Scale ${fmtNum(idx + 1, 'en')}: ${formatPanText(sc.left, 'en')} = ${formatPanText(sc.right, 'en')}.`
        );
        stepsFa.push(
          `ترازوی ${fmtNum(idx + 1, 'fa')}: ${formatPanText(sc.left, 'fa')} = ${formatPanText(sc.right, 'fa')}.`
        );
      }
    });

    const usedIds = Array.from(
      new Set<WeightShapeId>([
        ...scales.flatMap((sc) => [...sc.left, ...sc.right]),
        ...targetLeft,
        ...targetRight,
      ])
    ).sort((a, b) => a - b);

    const ratioEn = usedIds.map((id) => `${WEIGHT_SHAPES[id].en} = ${fmtNum(weights[id], 'en')}`).join(', ');
    const ratioFa = usedIds.map((id) => `${WEIGHT_SHAPES[id].fa} = ${fmtNum(weights[id], 'fa')}`).join('، ');

    stepsEn.push(
      `Substitute integer ratios (${ratioEn}): target pan ${formatPanText(targetLeft, 'en')} totals ${fmtNum(targetW, 'en')}, uniquely balanced by ${formatPanText(targetRight, 'en')}.`
    );
    stepsFa.push(
      `جایگذاری نسبت‌های وزنی (${ratioFa}): کفه هدف (${formatPanText(targetLeft, 'fa')}) مجموعاً ${fmtNum(targetW, 'fa')} واحد است که به‌طور یکتا با ${formatPanText(targetRight, 'fa')} برابر می‌شود.`
    );

    const walkthroughEn = stepsEn.join(' ');
    const walkthroughFa = stepsFa.join(' ');

    return {
      tier,
      scales,
      targetLeft,
      options: allOptions,
      correctIndex,
      timeLimitSec,
      walkthroughEn,
      walkthroughFa,
    };
  }

  // Deterministic verified fallback (weights: 0=2, 1=4, 2=6)
  return {
    tier,
    scales: [
      { left: [0, 0], right: [1] },
      { left: [0, 1], right: [2] },
    ],
    targetLeft: [2],
    options: [[0, 0, 0], [0, 0], [1, 1], [0, 1, 1], [0]],
    correctIndex: 0,
    timeLimitSec,
    walkthroughEn: `Scale ${fmtNum(1, 'en')}: ${fmtNum(2, 'en')}× Red Circle = Blue Square. Scale ${fmtNum(2, 'en')}: Red Circle + Blue Square = Amber Triangle, so Amber Triangle = ${fmtNum(3, 'en')}× Red Circle.`,
    walkthroughFa: `ترازوی ${fmtNum(1, 'fa')}: ${fmtNum(2, 'fa')}× دایره قرمز = مربع آبی. ترازوی ${fmtNum(2, 'fa')}: دایره قرمز + مربع آبی = مثلث زرد، بنابراین مثلث زرد برابر ${fmtNum(3, 'fa')}× دایره قرمز است.`,
  };
}

// ----------------------------------------------------------------------------
// 2D. MENTAL ARITHMETIC: 16 PARAMETERIZED INTEGER-VERIFIED TEMPLATES
// ----------------------------------------------------------------------------

export interface ArithmeticItem {
  tier: 1 | 2 | 3;
  promptEn: string;
  promptFa: string;
  answer: number;
  shortcutEn: string;
  shortcutFa: string;
  timeLimitSec: number;
}

function generateArithmeticItem(tier: 1 | 2 | 3): ArithmeticItem {
  const fFa = (n: number) => fmtNum(n, 'fa');
  const fEn = (n: number) => fmtNum(n, 'en');

  if (tier === 1) {
    const tpl = randInt(0, 4);
    if (tpl === 0) {
      // Unit pricing + change
      const qty = randInt(3, 7);
      const price = randInt(4, 12);
      const paid = Math.ceil((qty * price + 5) / 10) * 10;
      const ans = paid - qty * price;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `You buy ${fEn(qty)} notebooks at $${fEn(price)} each and pay with $${fEn(paid)}. How much change do you get back?`,
        promptFa: `${fFa(qty)} دفترچه هر کدام به قیمت ${fFa(price)} هزار تومان می‌خرید و ${fFa(paid)} هزار تومان می‌دهید. چقدر باقی‌مانده می‌گیرید؟`,
        shortcutEn: `Multiply ${qty} × ${price} = ${qty * price}, then subtract from ${paid} → ${ans}.`,
        shortcutFa: `${fFa(qty)} × ${fFa(price)} = ${fFa(qty * price)}، سپس کم کردن از ${fFa(paid)} ← ${fFa(ans)}.`,
      };
    }
    if (tpl === 1) {
      // Shared bill
      const people = randInt(3, 6);
      const each = randInt(12, 28);
      const tip = people * randInt(2, 5);
      const total = people * each + tip;
      const ans = total / people;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `${fEn(people)} friends split a $${fEn(total)} dinner bill equally. How much does each person pay?`,
        promptFa: `${fFa(people)} دوست صورت‌حساب ${fFa(total)} هزار تومانی شام را به‌طور مساوی تقسیم می‌کنند. سهم هر نفر چقدر است؟`,
        shortcutEn: `Split ${total} into clean multiples of ${people}: ${total} ÷ ${people} = ${ans}.`,
        shortcutFa: `تقسیم ${fFa(total)} بر ${fFa(people)} به‌صورت بخش‌بخش ← ${fFa(ans)}.`,
      };
    }
    if (tpl === 2) {
      // Clock / time elapsed
      const startH = randInt(8, 11);
      const startM = pick([15, 20, 30, 45]);
      const addM = pick([45, 50, 75, 95, 110]);
      const ans = addM;
      const endTotal = startH * 60 + startM + addM;
      const endH = Math.floor(endTotal / 60);
      const endM = endTotal % 60;
      const sStr = `${startH}:${startM.toString().padStart(2, '0')}`;
      const eStr = `${endH}:${endM.toString().padStart(2, '0')}`;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `A meeting starts at ${sStr} and ends at ${eStr}. How many minutes did it last?`,
        promptFa: `جلسه‌ای ساعت ${fmtNum(sStr, 'fa')} شروع می‌شود و ساعت ${fmtNum(eStr, 'fa')} پایان می‌یابد. چند دقیقه طول کشیده است؟`,
        shortcutEn: `Jump to the next full hour first, then add remaining minutes → ${ans} min.`,
        shortcutFa: `ابتدا تا ساعت کامل بعدی بشمارید و سپس دقیقه‌های باقی‌مانده را اضافه کنید ← ${fFa(ans)} دقیقه.`,
      };
    }
    if (tpl === 3) {
      // Perimeter of rectangle
      const w = randInt(6, 15);
      const l = w + randInt(4, 11);
      const ans = 2 * (w + l);
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `A rectangular garden is ${fEn(l)} meters long and ${fEn(w)} meters wide. What is its perimeter in meters?`,
        promptFa: `باغچه‌ای مستطیل‌شکل به طول ${fFa(l)} متر و عرض ${fFa(w)} متر است. محیط آن چند متر است؟`,
        shortcutEn: `Add length + width (${l} + ${w} = ${l + w}), then double it → ${ans}.`,
        shortcutFa: `طول و عرض را جمع کنید (${fFa(l)} + ${fFa(w)} = ${fFa(l + w)}) و سپس دو برابر کنید ← ${fFa(ans)}.`,
      };
    }
    // Age difference / future age
    const now = randInt(14, 28);
    const diff = randInt(6, 14);
    const yrs = randInt(5, 12);
    const ans = now + diff + yrs;
    return {
      tier, answer: ans, timeLimitSec: 30,
      promptEn: `Sara is ${fEn(now)} years old, and her brother is ${fEn(diff)} years older. How old will her brother be in ${fEn(yrs)} years?`,
      promptFa: `سارا ${fFa(now)} سال دارد و برادرش ${fFa(diff)} سال از او بزرگ‌تر است. ${fFa(yrs)} سال دیگر برادرش چند ساله خواهد بود؟`,
      shortcutEn: `Add all three directly: ${now} + ${diff} = ${now + diff}, then + ${yrs} = ${ans}.`,
      shortcutFa: `هر سه عدد را جمع کنید: ${fFa(now)} + ${fFa(diff)} = ${fFa(now + diff)}، سپس + ${fFa(yrs)} = ${fFa(ans)}.`,
    };
  }

  if (tier === 2) {
    const tpl = randInt(0, 5);
    if (tpl === 0) {
      // Percentage discount
      const pct = pick([10, 15, 20, 25, 30]);
      const base = pick([40, 60, 80, 120, 160, 200]);
      const ans = base - (base * pct) / 100;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `A jacket normally costs $${fEn(base)} and is on sale for ${fEn(pct)}% off. What is the sale price?`,
        promptFa: `قیمت اصلی یک کت ${fFa(base)} هزار تومان است و ${fFa(pct)} درصد تخفیف خورده است. قیمت با تخفیف چقدر است؟`,
        shortcutEn: `Find 10% (${base / 10}), scale to ${pct}% (${(base * pct) / 100}), subtract from ${base} → ${ans}.`,
        shortcutFa: `۱۰٪ برابر ${fFa(base / 10)} است؛ پس ${fFa(pct)}٪ می‌شود ${fFa((base * pct) / 100)} و از ${fFa(base)} کم می‌کنیم ← ${fFa(ans)}.`,
      };
    }
    if (tpl === 1) {
      // Relative speed / closing distance
      const v1 = randInt(40, 65);
      const v2 = randInt(35, 60);
      const hrs = randInt(2, 4);
      const ans = (v1 + v2) * hrs;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `Two cars start from the same point and drive in opposite directions at ${fEn(v1)} km/h and ${fEn(v2)} km/h. How many km apart are they after ${fEn(hrs)} hours?`,
        promptFa: `دو خودرو از یک نقطه در خلاف جهت هم با سرعت‌های ${fFa(v1)} و ${fFa(v2)} کیلومتر بر ساعت حرکت می‌کنند. پس از ${fFa(hrs)} ساعت چقدر از هم فاصله دارند؟`,
        shortcutEn: `Combine speeds first: (${v1} + ${v2}) = ${v1 + v2} km/h, then × ${hrs} = ${ans} km.`,
        shortcutFa: `ابتدا سرعت‌ها را جمع کنید: ${fFa(v1 + v2)} کیلومتر بر ساعت، سپس ضرب در ${fFa(hrs)} ← ${fFa(ans)}.`,
      };
    }
    if (tpl === 2) {
      // Ratio / proportion
      const a = randInt(2, 5);
      const b = randInt(3, 7);
      const k = randInt(4, 9);
      const given = a * k;
      const ans = b * k;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `A recipe uses flour and sugar in a ${fEn(a)}:${fEn(b)} ratio. If you use ${fEn(given)} cups of flour, how many cups of sugar do you need?`,
        promptFa: `در یک دستور پخت نسبت آرد به شکر ${fFa(a)} به ${fFa(b)} است. اگر ${fFa(given)} پیمانه آرد استفاده کنید، چند پیمانه شکر لازم است؟`,
        shortcutEn: `Find the multiplier: ${given} ÷ ${a} = ${k}, then multiply ${b} × ${k} = ${ans}.`,
        shortcutFa: `ضریب را بیابید: ${fFa(given)} ÷ ${fFa(a)} = ${fFa(k)}، سپس ${fFa(b)} × ${fFa(k)} = ${fFa(ans)}.`,
      };
    }
    if (tpl === 3) {
      // Bulk pack savings
      const single = randInt(6, 11);
      const packQty = 6;
      const packPrice = single * packQty - randInt(5, 12);
      const packs = randInt(2, 4);
      const ans = (single * packQty - packPrice) * packs;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `Bottles cost $${fEn(single)} individually or $${fEn(packPrice)} for a 6-pack. How much do you save by buying ${fEn(packs)} six-packs instead of individual bottles?`,
        promptFa: `هر بطری به‌صورت تکی ${fFa(single)} تومان و بسته ۶تایی آن ${fFa(packPrice)} تومان است. با خرید ${fFa(packs)} بسته ۶تایی به جای خرید تکی چقدر صرفه‌جویی می‌کنید؟`,
        shortcutEn: `Savings per pack = (6 × ${single}) − ${packPrice} = ${single * 6 - packPrice}. Multiply by ${packs} → ${ans}.`,
        shortcutFa: `صرفه‌جویی در هر بسته = ${fFa(single * 6)} − ${fFa(packPrice)} = ${fFa(single * 6 - packPrice)}، ضرب در ${fFa(packs)} ← ${fFa(ans)}.`,
      };
    }
    if (tpl === 4) {
      // Average score required
      const s1 = randInt(72, 88);
      const s2 = randInt(74, 90);
      const targetAvg = randInt(80, 90);
      const ans = 3 * targetAvg - s1 - s2;
      return {
        tier, answer: ans, timeLimitSec: 30,
        promptEn: `You scored ${fEn(s1)} and ${fEn(s2)} on two tests. What score do you need on the third test to average ${fEn(targetAvg)}?`,
        promptFa: `در دو آزمون نمره‌های ${fFa(s1)} و ${fFa(s2)} گرفته‌اید. در آزمون سوم چه نمره‌ای لازم است تا میانگین شما ${fFa(targetAvg)} شود؟`,
        shortcutEn: `Use deviations from ${targetAvg}: (${targetAvg - s1}) + (${targetAvg - s2}) + ${targetAvg} = ${ans}.`,
        shortcutFa: `اختلاف هر نمره تا ${fFa(targetAvg)} را جمع کرده و به ${fFa(targetAvg)} اضافه کنید ← ${fFa(ans)}.`,
      };
    }
    // Fraction split
    const denom = pick([4, 5, 6, 8]);
    const numer = randInt(2, denom - 1);
    const total = denom * randInt(8, 18);
    const ans = total - (total / denom) * numer;
    return {
      tier, answer: ans, timeLimitSec: 30,
      promptEn: `A library has ${fEn(total)} books on a shelf. If ${fEn(numer)}/${fEn(denom)} of them are checked out, how many books remain?`,
      promptFa: `در قفسه‌ای ${fFa(total)} کتاب وجود دارد. اگر ${fFa(numer)}/${fFa(denom)} آن‌ها امانت برده شوند، چند کتاب باقی می‌ماند؟`,
      shortcutEn: `Compute the remaining fraction (${denom - numer}/${denom}) directly: (${total} ÷ ${denom}) × ${denom - numer} = ${ans}.`,
      shortcutFa: `کسر باقی‌مانده (${fFa(denom - numer)}/${fFa(denom)}) را مستقیم حساب کنید: (${fFa(total)} ÷ ${fFa(denom)}) × ${fFa(denom - numer)} = ${fFa(ans)}.`,
    };
  }

  // Tier 3: High-ceiling multi-step work rate, profit margin, catch-up, tank fill/drain, compound change
  const tpl = randInt(0, 4);
  if (tpl === 0) {
    // Work rate (workers & days)
    const w1 = pick([4, 6, 8]);
    const d1 = pick([6, 9, 12]);
    const w2 = pick([3, 4, 6, 8, 9, 12].filter((x) => x !== w1 && (w1 * d1) % x === 0));
    const ans = (w1 * d1) / w2;
    return {
      tier, answer: ans, timeLimitSec: 30,
      promptEn: `${fEn(w1)} workers can finish a project in ${fEn(d1)} days. At the same rate, how many days will ${fEn(w2)} workers need?`,
      promptFa: `${fFa(w1)} کارگر پروژه‌ای را در ${fFa(d1)} روز تمام می‌کنند. با همان سرعت، ${fFa(w2)} کارگر آن را در چند روز تمام می‌کنند؟`,
      shortcutEn: `Total worker-days = ${w1} × ${d1} = ${w1 * d1}. Divide by ${w2} → ${ans} days.`,
      shortcutFa: `کل نفر-روز = ${fFa(w1)} × ${fFa(d1)} = ${fFa(w1 * d1)}، تقسیم بر ${fFa(w2)} ← ${fFa(ans)} روز.`,
    };
  }
  if (tpl === 1) {
    // Multi-step profit / margin
    const qty = randInt(12, 24);
    const buy = randInt(8, 15);
    const sell = buy + randInt(4, 9);
    const fixedCost = randInt(15, 45);
    const ans = qty * (sell - buy) - fixedCost;
    return {
      tier, answer: ans, timeLimitSec: 30,
      promptEn: `A vendor buys ${fEn(qty)} lamps at $${fEn(buy)} each, pays $${fEn(fixedCost)} for shipping, and sells every lamp for $${fEn(sell)}. What is the net profit?`,
      promptFa: `فروشنده‌ای ${fFa(qty)} چراغ را دانه‌ای ${fFa(buy)} هزار تومان می‌خرد، ${fFa(fixedCost)} هزار تومان هزینه حمل می‌دهد و هر کدام را ${fFa(sell)} هزار تومان می‌فروشد. سود خالص چقدر است؟`,
      shortcutEn: `Margin per unit = ${sell} − ${buy} = ${sell - buy}. Gross = ${qty} × ${sell - buy} = ${qty * (sell - buy)}, minus ${fixedCost} → ${ans}.`,
      shortcutFa: `سود هر عدد = ${fFa(sell - buy)}، سود ناخالص = ${fFa(qty * (sell - buy))}، منهای ${fFa(fixedCost)} ← ${fFa(ans)}.`,
    };
  }
  if (tpl === 2) {
    // Train catch-up (guaranteed integer-divisible tuples)
    const [slow, diff, headStartHrs] = pick<[number, number, number]>([
      [40, 20, 1], [60, 20, 1], [45, 15, 1], [50, 25, 1], [60, 30, 1],
      [40, 20, 2], [45, 15, 2], [50, 25, 2], [60, 20, 2], [60, 15, 1],
    ]);
    const fast = slow + diff;
    const leadDist = headStartHrs * slow;
    const ans = leadDist / diff;
    return {
      tier, answer: ans, timeLimitSec: 30,
      promptEn: `Train A leaves at ${fEn(slow)} km/h. ${fEn(headStartHrs)} hour(s) later, Train B leaves the same station on the same track at ${fEn(fast)} km/h. After how many hours will Train B catch Train A?`,
      promptFa: `قطار الف با سرعت ${fFa(slow)} کیلومتر بر ساعت حرکت می‌کند. ${fFa(headStartHrs)} ساعت بعد، قطار ب از همان ایستگاه با سرعت ${fFa(fast)} کیلومتر بر ساعت به دنبال آن می‌رود. پس از چند ساعت به آن می‌رسد؟`,
      shortcutEn: `Lead distance = ${leadDist} km. Closing speed = ${fast} − ${slow} = ${diff} km/h. ${leadDist} ÷ ${diff} = ${ans} hrs.`,
      shortcutFa: `فاصله اولیه = ${fFa(leadDist)} کیلومتر، سرعت نزدیک‌شدن = ${fFa(diff)} کیلومتر بر ساعت ← ${fFa(ans)} ساعت.`,
    };
  }
  if (tpl === 3) {
    // Tank fill and drain
    const fillRate = randInt(14, 24);
    const drainRate = randInt(5, 10);
    const net = fillRate - drainRate;
    const mins = randInt(6, 15);
    const cap = net * mins;
    return {
      tier, answer: mins, timeLimitSec: 30,
      promptEn: `A pipe fills a ${fEn(cap)}-liter tank at ${fEn(fillRate)} L/min while a leak drains ${fEn(drainRate)} L/min. How many minutes to fill the empty tank?`,
      promptFa: `لوله‌ای مخزن ${fFa(cap)} لیتری را با سرعت ${fFa(fillRate)} لیتر در دقیقه پر می‌کند و هم‌زمان نشتی ${fFa(drainRate)} لیتر در دقیقه خالی می‌کند. پر شدن مخزن چند دقیقه طول می‌کشد؟`,
      shortcutEn: `Net fill rate = ${fillRate} − ${drainRate} = ${net} L/min. ${cap} ÷ ${net} = ${mins} min.`,
      shortcutFa: `سرعت خالص پر شدن = ${fFa(net)} لیتر در دقیقه. ${fFa(cap)} ÷ ${fFa(net)} = ${fFa(mins)} دقیقه.`,
    };
  }
  // Compound successive % change
  const base = pick([100, 200, 300, 400]);
  const up = pick([10, 20, 25]);
  const down = pick([10, 20]);
  const afterUp = base + (base * up) / 100;
  const ans = afterUp - (afterUp * down) / 100;
  return {
    tier, answer: ans, timeLimitSec: 30,
    promptEn: `A stock starts at $${fEn(base)}, rises by ${fEn(up)}%, and then drops by ${fEn(down)}%. What is its final price?`,
    promptFa: `سهمی با قیمت ${fFa(base)} تومان ابتدا ${fFa(up)} درصد رشد می‌کند و سپس ${fFa(down)} درصد افت می‌کند. قیمت نهایی آن چقدر است؟`,
    shortcutEn: `After +${up}%: ${afterUp}. Then −${down}% of ${afterUp} (${(afterUp * down) / 100}) → ${ans}.`,
    shortcutFa: `پس از +${fFa(up)}٪ می‌شود ${fFa(afterUp)}، سپس ${fFa(down)}٪ از آن کم می‌کنیم ← ${fFa(ans)}.`,
  };
}

// ----------------------------------------------------------------------------
// 2E. BLOCK DESIGN (KOHS CUBES) & PSI GLYPH GENERATORS
// ----------------------------------------------------------------------------

// 6 Kohs cube faces:
// 'R' = Solid Red, 'W' = Solid White
// 'TL' = Red Top-Left diagonal, 'TR' = Red Top-Right, 'BR' = Red Bottom-Right, 'BL' = Red Bottom-Left
type KohsFace = 'R' | 'W' | 'TL' | 'TR' | 'BR' | 'BL';
const KOHS_FACES: KohsFace[] = ['R', 'W', 'TL', 'TR', 'BR', 'BL'];

interface BlockDesignItem {
  size: 2 | 3;
  tilted45: boolean;
  target: KohsFace[]; // length 4 or 9
  timeLimitSec: number;
  maxPoints: number;
  titleEn: string;
  titleFa: string;
}

const BLOCK_DESIGN_BANK: BlockDesignItem[] = [
  // 2x2 patterns (60s, max 4 pts)
  { size: 2, tilted45: false, target: ['R', 'W', 'W', 'R'], timeLimitSec: 60, maxPoints: 4, titleEn: '2×2 Checker', titleFa: 'شطرنجی ۲×۲' },
  { size: 2, tilted45: false, target: ['BR', 'BL', 'TR', 'TL'], timeLimitSec: 60, maxPoints: 4, titleEn: '2×2 Central Diamond', titleFa: 'لوزی مرکزی ۲×۲' },
  { size: 2, tilted45: false, target: ['TL', 'TR', 'BL', 'BR'], timeLimitSec: 60, maxPoints: 4, titleEn: '2×2 Hollow Diamond', titleFa: 'لوزی توخالی ۲×۲' },
  { size: 2, tilted45: false, target: ['R', 'BL', 'TR', 'W'], timeLimitSec: 60, maxPoints: 4, titleEn: '2×2 Diagonal Stripe', titleFa: 'نوار مورب ۲×۲' },
  // 3x3 patterns (120s, max 7 pts with time bonus)
  { size: 3, tilted45: false, target: ['W', 'R', 'W', 'R', 'R', 'R', 'W', 'R', 'W'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Red Cross', titleFa: 'صلیب قرمز ۳×۳' },
  { size: 3, tilted45: false, target: ['BR', 'R', 'BL', 'R', 'W', 'R', 'TR', 'R', 'TL'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Framed Octagon', titleFa: 'هشت‌ضلعی قاب‌دار ۳×۳' },
  { size: 3, tilted45: false, target: ['TL', 'TR', 'W', 'BL', 'R', 'TR', 'W', 'BL', 'BR'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Diagonal Ribbon', titleFa: 'روبان مورب ۳×۳' },
  { size: 3, tilted45: false, target: ['R', 'BL', 'BR', 'TR', 'W', 'TL', 'BR', 'TR', 'R'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Pinwheel', titleFa: 'فرفره ۳×۳' },
  // High-ceiling 45°-tilted diamond 3x3 plates!
  { size: 3, tilted45: true, target: ['BR', 'R', 'BL', 'R', 'R', 'R', 'TR', 'R', 'TL'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Diamond Plate (45°)', titleFa: 'صفحه لوزی ۴۵ درجه ۳×۳' },
  { size: 3, tilted45: true, target: ['TL', 'W', 'TR', 'W', 'R', 'W', 'BL', 'W', 'BR'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Starburst (45°)', titleFa: 'ستاره ۴۵ درجه ۳×۳' },
  { size: 3, tilted45: true, target: ['R', 'TL', 'W', 'BR', 'W', 'TL', 'W', 'BR', 'R'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Broken Chevron (45°)', titleFa: 'شورون شکسته ۴۵ درجه ۳×۳' },
  { size: 3, tilted45: true, target: ['BR', 'TR', 'BL', 'TL', 'R', 'BR', 'TR', 'BL', 'TL'], timeLimitSec: 120, maxPoints: 7, titleEn: '3×3 Master Mosaic (45°)', titleFa: 'موزاییک پیشرفته ۴۵ درجه ۳×۳' },
];

function scoreBlockDesignTime(size: 2 | 3, elapsedSec: number, limitSec: number): number {
  if (elapsedSec > limitSec) return 0;
  if (size === 2) return 4;
  // Authentic WAIS-IV / WAIS-5 3x3 time-bonus tiers
  if (elapsedSec <= 30) return 7;
  if (elapsedSec <= 50) return 6;
  if (elapsedSec <= 75) return 5;
  return 4;
}

// @@BD-START
// Fresh plates for Practice mode. Exam Sim keeps the fixed benchmark set above, so its levels stay comparable between runs.
const KOHS_MIRROR_LR: Record<KohsFace, KohsFace> = { R: 'R', W: 'W', TL: 'TR', TR: 'TL', BL: 'BR', BR: 'BL' };
const KOHS_MIRROR_UD: Record<KohsFace, KohsFace> = { R: 'R', W: 'W', TL: 'BL', BL: 'TL', TR: 'BR', BR: 'TR' };
const KOHS_ROTATE_180: Record<KohsFace, KohsFace> = { R: 'R', W: 'W', TL: 'BR', BR: 'TL', TR: 'BL', BL: 'TR' };
type KohsSymmetry = 'lr' | 'ud' | 'rot' | 'none';

function isDiagonalFace(x: KohsFace): boolean {
  return x !== 'R' && x !== 'W';
}

/** One random plate. `diag` is the chance that a free cube is a split (diagonal) cube. */
function generateKohsPlate(size: 2 | 3, symmetry: KohsSymmetry, diag: number): KohsFace[] {
  const n = size;
  const cells: KohsFace[] = new Array(n * n).fill('W');
  const done: boolean[] = new Array(n * n).fill(false);
  const randomFace = (allowDiag: boolean): KohsFace =>
    allowDiag && Math.random() < diag ? pick<KohsFace>(['TL', 'TR', 'BL', 'BR']) : (Math.random() < 0.5 ? 'R' : 'W');
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      if (done[i]) continue;
      let pr = r;
      let pc = c;
      let map: Record<KohsFace, KohsFace> | null = null;
      if (symmetry === 'lr') { pc = n - 1 - c; map = KOHS_MIRROR_LR; }
      else if (symmetry === 'ud') { pr = n - 1 - r; map = KOHS_MIRROR_UD; }
      else if (symmetry === 'rot') { pr = n - 1 - r; pc = n - 1 - c; map = KOHS_ROTATE_180; }
      const j = pr * n + pc;
      if (!map) { cells[i] = randomFace(true); done[i] = true; continue; }
      if (j === i) { cells[i] = randomFace(false); done[i] = true; continue; } // a cube on the mirror line cannot be a split cube
      const face = randomFace(true);
      cells[i] = face;
      cells[j] = map[face];
      done[i] = true;
      done[j] = true;
    }
  }
  return cells;
}

function kohsPlateIsGood(t: KohsFace[], size: 2 | 3, tilted: boolean): boolean {
  const diag = t.filter(isDiagonalFace).length;
  const kinds = new Set(t).size;
  if (size === 2) return diag >= 1 && kinds >= 2;
  return diag >= (tilted ? 3 : 2) && diag <= (tilted ? 7 : 6) && kinds >= 3;
}

/** 12 plates in the same shape as the benchmark set: four 2x2, four flat 3x3, four tilted 3x3, getting harder. */
function generateBlockDesignSet(): BlockDesignItem[] {
  const used = new Set<string>();
  const make = (size: 2 | 3, tilted: boolean, diag: number, syms: KohsSymmetry[]): KohsFace[] => {
    for (let tries = 0; tries < 300; tries++) {
      const t = generateKohsPlate(size, pick(syms), diag);
      const key = t.join(',');
      if (!kohsPlateIsGood(t, size, tilted) || used.has(key)) continue;
      used.add(key);
      return t;
    }
    return pick(BLOCK_DESIGN_BANK.filter((b) => b.size === size && b.tilted45 === tilted)).target; // never expected
  };
  const items: BlockDesignItem[] = [];
  const add = (size: 2 | 3, tilted: boolean, diag: number, syms: KohsSymmetry[], n: number) => {
    const target = make(size, tilted, diag, syms);
    const base = size === 2 ? 2 : 3;
    items.push({
      size,
      tilted45: tilted,
      target,
      timeLimitSec: size === 2 ? 60 : 120,
      maxPoints: size === 2 ? 4 : 7,
      titleEn: tilted ? `3×3 diamond plate (45°) ${n}` : `${base}×${base} plate ${n}`,
      titleFa: tilted ? `صفحه لوزی ۴۵ درجه ۳×۳ شماره ${fmtNum(n, 'fa')}` : `صفحه ${fmtNum(base, 'fa')}×${fmtNum(base, 'fa')} شماره ${fmtNum(n, 'fa')}`,
    });
  };
  [0.4, 0.5, 0.6, 0.7].forEach((d, i) => add(2, false, d, ['lr', 'ud', 'rot', 'none'], i + 1));
  [0.3, 0.4, 0.5, 0.55].forEach((d, i) => add(3, false, d, ['lr', 'ud', 'rot'], i + 5));
  [0.5, 0.55, 0.6, 0.65].forEach((d, i) => add(3, true, d, ['lr', 'rot', 'none', 'none'], i + 9));
  return items;
}
// @@BD-END

// Crisp clinical monochrome geometric SVG paths (viewBox 0 0 36 36)
// Coding symbols: every run draws 9 of these 22 at random (and shuffles which digit each one stands for),
// so the key cannot be memorised from one run to the next.
const CODING_SYMBOL_POOL: string[] = [
  'M8 26 L18 10 L28 26',                  // Inverted V
  'M10 10 H26 V26 H10',                   // Open C-box right
  'M8 18 H28 M18 8 V28',                  // Plus
  'M10 10 L26 26 M26 10 L10 26',          // Cross X
  'M10 10 V26 H26',                       // L-angle
  'M10 14 H26 M10 22 H26',                // Equals
  'M18 8 L28 18 L18 28 L8 18 Z',          // Diamond
  'M10 26 V10 H26 V26',                   // Arch / Pi
  'M10 10 H26 L10 26 H26',                // Z-zig
  'M8 18 A10 10 0 1 1 28 18 A10 10 0 1 1 8 18', // Circle
  'M10 8 V28 M10 8 C32 8 32 28 10 28',    // D-curve
  'M8 10 H28 L18 28 Z',                   // Down triangle
  'M11 10 V26 M18 10 V26 M25 10 V26',     // Three bars
  'M8 19 L15 26 L28 10',                  // Tick
  'M6 24 L12 12 L18 24 L24 12 L30 24',    // W-zigzag
  'M8 18 H28 M20 10 L28 18 L20 26',       // Arrow
  'M20 8 L12 19 H24 L16 29',              // Bolt
  'M12 10 H28 L24 26 H8 Z',               // Parallelogram
  'M8 10 H28 M18 10 V28',                 // T
  'M26 10 C8 8 8 18 18 18 C28 18 28 28 10 26', // S-curve
  'M26 10 H10 V26 H22 V16 H16',           // Square spiral
  'M8 26 H16 V18 H24 V10 H28',            // Steps
];
function pickCodingKey(): string[] {
  return shuffle(CODING_SYMBOL_POOL).slice(0, 9);
}

// Asymmetric monochrome glyphs for Symbol Search (pairs include visually confusable mirrors/rotations)
interface SearchGlyph {
  id: number;
  path: string;
  flipX?: boolean;
  rot?: number;
}

const BASE_SEARCH_PATHS: string[] = [
  'M9 27 V9 H23 L17 18 H27',
  'M9 9 H27 V18 H15 V27',
  'M11 27 L11 9 L26 16 L11 21',
  'M9 12 H25 M17 12 V27 H26',
  'M10 9 V27 M10 18 L25 9 M17 14 L26 27',
  'M9 24 L18 9 L27 24 M14 19 H27',
  'M10 10 H24 L10 26 H26 M18 10 V18',
  'M9 18 A9 9 0 0 1 27 18 H18 V27',
  'M12 9 V27 M12 10 H25 M12 19 H21',
  'M9 9 L26 9 L14 27 M11 18 H24',
  'M10 26 V12 L18 18 L26 10 V26',
  'M9 14 H26 V26 H16 V19',
];

interface SymbolSearchRow {
  targets: SearchGlyph[]; // 2 targets
  search: SearchGlyph[];  // 5 search glyphs
  hasMatch: boolean;
}

function generateSymbolSearchRows(count: number): SymbolSearchRow[] {
  const rows: SymbolSearchRow[] = [];
  for (let r = 0; r < count; r++) {
    const hasMatch = Math.random() < 0.5;
    const chosenIndices = shuffle(BASE_SEARCH_PATHS.map((_, i) => i)).slice(0, 7);
    const t0: SearchGlyph = { id: chosenIndices[0] * 10, path: BASE_SEARCH_PATHS[chosenIndices[0]], flipX: Math.random() < 0.5, rot: pick([0, 90, 180, 270]) };
    const t1: SearchGlyph = { id: chosenIndices[1] * 10 + 1, path: BASE_SEARCH_PATHS[chosenIndices[1]], flipX: Math.random() < 0.5, rot: pick([0, 90, 180, 270]) };

    const search: SearchGlyph[] = [];
    // Add 1 or 2 confusable mirrored/rotated distractors of targets!
    const confusableBase = Math.random() < 0.5 ? t0 : t1;
    search.push({
      id: 900 + r,
      path: confusableBase.path,
      flipX: !confusableBase.flipX,
      rot: ((confusableBase.rot || 0) + pick([90, 180])) % 360,
    });

    if (hasMatch) {
      const matched = Math.random() < 0.5 ? t0 : t1;
      search.push({ ...matched });
      for (let k = 2; k < 5; k++) {
        search.push({
          id: chosenIndices[k] * 10 + k,
          path: BASE_SEARCH_PATHS[chosenIndices[k]],
          flipX: Math.random() < 0.5,
          rot: pick([0, 90, 180, 270]),
        });
      }
    } else {
      for (let k = 2; k < 6; k++) {
        search.push({
          id: chosenIndices[k] * 10 + k,
          path: BASE_SEARCH_PATHS[chosenIndices[k]],
          flipX: Math.random() < 0.5,
          rot: pick([0, 90, 180, 270]),
        });
      }
    }
    rows.push({ targets: [t0, t1], search: shuffle(search), hasMatch });
  }
  return rows;
}
// ============================================================================
// PART 3: CURATED BILINGUAL VERBAL BANKS (36 SIMILARITIES, 36 VOCABULARY, 36 INFORMATION)
// ============================================================================

interface SimilarityItem {
  id: string;
  tier: 1 | 2 | 3;
  pairEn: [string, string];
  pairFa: [string, string];
  pt2En: string;
  pt1En: string;
  pt0En: string;
  pt2Fa: string;
  pt1Fa: string;
  pt0Fa: string;
}

const SIMILARITIES_BANK: SimilarityItem[] = [
  // Tier 1 (Concrete Superordinates)
  { id: 'sim01', tier: 1, pairEn: ['Apple', 'Banana'], pairFa: ['سیب', 'موز'], pt2En: 'Both are fruits.', pt1En: 'Both are foods you eat / sweet snacks.', pt0En: 'Both have peels / grow on trees.', pt2Fa: 'هر دو میوه هستند.', pt1Fa: 'هر دو خوراکی و شیرین هستند.', pt0Fa: 'هر دو پوست دارند.' },
  { id: 'sim02', tier: 1, pairEn: ['Dog', 'Lion'], pairFa: ['سگ', 'شیر'], pt2En: 'Both are mammals / animals.', pt1En: 'Both have four legs and fur.', pt0En: 'Both can bite or run fast.', pt2Fa: 'هر دو پستاندار / حیوان هستند.', pt1Fa: 'هر دو چهار پا و خز دارند.', pt0Fa: 'هر دو تند می‌دوند.' },
  { id: 'sim03', tier: 1, pairEn: ['Hammer', 'Screwdriver'], pairFa: ['چکش', 'پیچ‌گوشتی'], pt2En: 'Both are hand tools.', pt1En: 'Used to fix or build things.', pt0En: 'Made of metal and have handles.', pt2Fa: 'هر دو ابزار دستی هستند.', pt1Fa: 'برای ساختن یا تعمیر کردن به کار می‌روند.', pt0Fa: 'دسته و فلز دارند.' },
  { id: 'sim04', tier: 1, pairEn: ['Train', 'Bicycle'], pairFa: ['قطار', 'دوچرخه'], pt2En: 'Both are modes of transportation / vehicles.', pt1En: 'Both take you places / move people.', pt0En: 'Both have wheels.', pt2Fa: 'هر دو وسیله نقلیه هستند.', pt1Fa: 'آدم‌ها را جابه‌جا می‌کنند.', pt0Fa: 'هر دو چرخ دارند.' },
  { id: 'sim05', tier: 1, pairEn: ['Piano', 'Drum'], pairFa: ['پیانو', 'طبل'], pt2En: 'Both are musical instruments.', pt1En: 'Both make music / rhythm.', pt0En: 'You hit both with your hands.', pt2Fa: 'هر دو ساز موسیقی هستند.', pt1Fa: 'با هر دو موسیقی می‌نوازند.', pt0Fa: 'با دست به آن‌ها ضربه می‌زنند.' },
  { id: 'sim06', tier: 1, pairEn: ['Coat', 'Sweater'], pairFa: ['پالتو', 'پلیور'], pt2En: 'Both are articles of clothing / garments.', pt1En: 'Both keep you warm in winter.', pt0En: 'Both have sleeves.', pt2Fa: 'هر دو پوشاک / لباس هستند.', pt1Fa: 'در سرما بدن را گرم نگه می‌دارند.', pt0Fa: 'هر دو آستین دارند.' },
  { id: 'sim07', tier: 1, pairEn: ['Eye', 'Ear'], pairFa: ['چشم', 'گوش'], pt2En: 'Both are sensory organs.', pt1En: 'Parts of the head / body.', pt0En: 'You have two of each.', pt2Fa: 'هر دو اندام حسی هستند.', pt1Fa: 'اجزای سر یا بدن هستند.', pt0Fa: 'از هر کدام دو تا داریم.' },
  { id: 'sim08', tier: 1, pairEn: ['Table', 'Chair'], pairFa: ['میز', 'صندلی'], pt2En: 'Both are pieces of furniture.', pt1En: 'Found in a dining room or office.', pt0En: 'Made of wood with four legs.', pt2Fa: 'هر دو جزو مبلمان / اثاثیه هستند.', pt1Fa: 'در اتاق یا خانه استفاده می‌شوند.', pt0Fa: 'چوبی و چهارپایه هستند.' },
  { id: 'sim09', tier: 1, pairEn: ['Rose', 'Oak'], pairFa: ['گل رز', 'درخت بلوط'], pt2En: 'Both are plants / living flora.', pt1En: 'Both grow in soil and need sunlight.', pt0En: 'Both are outdoors in nature.', pt2Fa: 'هر دو گیاه هستند.', pt1Fa: 'در خاک رشد می‌کنند و نور می‌خواهند.', pt0Fa: 'در طبیعت دیده می‌شوند.' },
  { id: 'sim10', tier: 1, pairEn: ['Clock', 'Ruler'], pairFa: ['ساعت', 'خط‌کش'], pt2En: 'Both are measuring instruments.', pt1En: 'Both have numbers and marks on them.', pt0En: 'Both are used in school.', pt2Fa: 'هر دو ابزار اندازه‌گیری هستند.', pt1Fa: 'هر دو عدد و درجه‌بندی دارند.', pt0Fa: 'در مدرسه استفاده می‌شوند.' },
  { id: 'sim11', tier: 1, pairEn: ['Milk', 'Water'], pairFa: ['شیر', 'آب'], pt2En: 'Both are liquids / beverages.', pt1En: 'Things you drink to stay hydrated.', pt0En: 'Found in the kitchen.', pt2Fa: 'هر دو مایع / نوشیدنی هستند.', pt1Fa: 'برای رفع تشنگی نوشیده می‌شوند.', pt0Fa: 'در آشپزخانه هستند.' },
  { id: 'sim12', tier: 1, pairEn: ['North', 'West'], pairFa: ['شمال', 'غرب'], pt2En: 'Both are cardinal compass directions.', pt1En: 'Ways to tell where you are going.', pt0En: 'Words on a map.', pt2Fa: 'هر دو جهت اصلی جغرافیایی هستند.', pt1Fa: 'مسیر را نشان می‌دهند.', pt0Fa: 'روی نقشه نوشته می‌شوند.' },

  // Tier 2 (Functional & Abstract Categories)
  { id: 'sim13', tier: 2, pairEn: ['Poem', 'Statue'], pairFa: ['شعر', 'مجسمه'], pt2En: 'Both are works of art / creative expressions.', pt1En: 'Created by artists to express beauty.', pt0En: 'Found in museums or books.', pt2Fa: 'هر دو اثر هنری هستند.', pt1Fa: 'ساخته هنرمندان برای بیان زیبایی‌اند.', pt0Fa: 'در موزه یا کتاب دیده می‌شوند.' },
  { id: 'sim14', tier: 2, pairEn: ['Praise', 'Punishment'], pairFa: ['تشویق', 'تنبیه'], pt2En: 'Both are methods of behavioral reinforcement / discipline.', pt1En: 'Ways parents or teachers react to behavior.', pt0En: 'Things that make you feel good or bad.', pt2Fa: 'هر دو روش‌های تربیتی و تغییر رفتار هستند.', pt1Fa: 'واکنش به کار خوب یا بد هستند.', pt0Fa: 'باعث خوشحالی یا ناراحتی می‌شوند.' },
  { id: 'sim15', tier: 2, pairEn: ['Anchor', 'Fence'], pairFa: ['لنگر', 'نرده'], pt2En: 'Both are devices that restrict movement or keep things in place.', pt1En: 'Both stop things from drifting or leaving.', pt0En: 'Both are heavy or made of iron.', pt2Fa: 'هر دو محدودکننده حرکت و ایجادکننده مهار هستند.', pt1Fa: 'جلوی دور شدن یا عبور را می‌گیرند.', pt0Fa: 'معمولاً از فلز ساخته می‌شوند.' },
  { id: 'sim16', tier: 2, pairEn: ['Bud', 'Infant'], pairFa: ['غنچه', 'نوزاد'], pt2En: 'Both are early developmental stages of a living organism.', pt1En: 'Both are young and will grow bigger.', pt0En: 'Both are small and delicate.', pt2Fa: 'هر دو مرحله آغازین رشد یک موجود زنده هستند.', pt1Fa: 'هر دو کوچک‌اند و رشد می‌کنند.', pt0Fa: 'هر دو ظریف هستند.' },
  { id: 'sim17', tier: 2, pairEn: ['Steam', 'Ice'], pairFa: ['بخار', 'یخ'], pt2En: 'Both are physical states (phases) of water.', pt1En: 'Both are made from water at different temperatures.', pt0En: 'One is hot and one is cold.', pt2Fa: 'هر دو حالت‌های فیزیکی ماده آب هستند.', pt1Fa: 'از آب با تغییر دما به وجود می‌آیند.', pt0Fa: 'یکی گرم است و یکی سرد.' },
  { id: 'sim18', tier: 2, pairEn: ['Map', 'Blueprint'], pairFa: ['نقشه جغرافیایی', 'نقشه معماری'], pt2En: 'Both are scaled visual representations / schematics of spatial layouts.', pt1En: 'Both guide you in navigating or building something.', pt0En: 'Both are drawn on large paper.', pt2Fa: 'هر دو بازنمایی مقیاس‌دار و شماتیک از فضا هستند.', pt1Fa: 'برای راهنمایی در مسیر یا ساخت به کار می‌روند.', pt0Fa: 'روی کاغذ کشیده می‌شوند.' },
  { id: 'sim19', tier: 2, pairEn: ['Democracy', 'Monarchy'], pairFa: ['دموکراسی', 'پادشاهی'], pt2En: 'Both are systems of political governance.', pt1En: 'Ways countries are ruled by leaders.', pt0En: 'Both have governments and laws.', pt2Fa: 'هر دو نظام‌های حکومتی و سیاسی هستند.', pt1Fa: 'روش‌های اداره کشور هستند.', pt0Fa: 'در کتاب تاریخ خوانده می‌شوند.' },
  { id: 'sim20', tier: 2, pairEn: ['Telescope', 'Microscope'], pairFa: ['تلسکوپ', 'میکروسکوپ'], pt2En: 'Both are optical magnifying instruments for observing beyond naked-eye limits.', pt1En: 'Science tools with lenses to see better.', pt0En: 'Both are tubes with glass.', pt2Fa: 'هر دو ابزار اپتیکی بزرگ‌نمایی برای مشاهده فراتر از توان چشم هستند.', pt1Fa: 'وسیله‌های علمی با عدسی هستند.', pt0Fa: 'لوله‌های شیشه‌ای دارند.' },
  { id: 'sim21', tier: 2, pairEn: ['Grief', 'Joy'], pairFa: ['اندوه', 'شادی'], pt2En: 'Both are fundamental human emotions / affective states.', pt1En: 'Feelings people experience inside.', pt0En: 'They are opposites.', pt2Fa: 'هر دو هیجان و حالت عاطفی انسانی هستند.', pt1Fa: 'احساساتی هستند که انسان تجربه می‌کند.', pt0Fa: 'متضاد یکدیگرند.' },
  { id: 'sim22', tier: 2, pairEn: ['Dam', 'Valve'], pairFa: ['سد', 'شیر آب'], pt2En: 'Both are flow-control structures regulating fluids.', pt1En: 'Both stop or release water.', pt0En: 'Both hold water back.', pt2Fa: 'هر دو سازوکارهای کنترل و تنظیم جریان سیالات هستند.', pt1Fa: 'جریان آب را باز و بسته می‌کنند.', pt0Fa: 'جلوی آب را می‌گیرند.' },
  { id: 'sim23', tier: 2, pairEn: ['Vaccine', 'Firewall'], pairFa: ['واکسن', 'دیواره آتش (فایروال)'], pt2En: 'Both are preventive defense mechanisms against external threats.', pt1En: 'Both protect a system from viruses or harm.', pt0En: 'Both stop viruses.', pt2Fa: 'هر دو مکانیسم‌های دفاعی پیشگیرانه در برابر تهدیدهای بیرونی هستند.', pt1Fa: 'از بدن یا رایانه در برابر ویروس محافظت می‌کنند.', pt0Fa: 'جلوی ویروس را می‌گیرند.' },
  { id: 'sim24', tier: 2, pairEn: ['Bridge', 'Translator'], pairFa: ['پل', 'مترجم'], pt2En: 'Both serve as intermediaries connecting two separated domains.', pt1En: 'Both help people cross a gap or barrier.', pt0En: 'Both connect two sides.', pt2Fa: 'هر دو واسطه‌ای برای پیوند دادن دو حوزه جدا از هم هستند.', pt1Fa: 'به عبور از یک مانع یا شکاف کمک می‌کنند.', pt0Fa: 'دو طرف را وصل می‌کنند.' },

  // Tier 3 (High-Ceiling Abstract Superordinates)
  { id: 'sim25', tier: 3, pairEn: ['Allow', 'Forbid'], pairFa: ['اجازه دادن', 'ممنوع کردن'], pt2En: 'Both are exercises of authority regulating permission / boundaries.', pt1En: 'Rules about what someone can or cannot do.', pt0En: 'They are opposite actions.', pt2Fa: 'هر دو اعمال اقتدار برای تعیین حدود و مجوز رفتار هستند.', pt1Fa: 'قوانینی درباره انجام دادن یا ندادن کارها هستند.', pt0Fa: 'معنای متضاد دارند.' },
  { id: 'sim26', tier: 3, pairEn: ['Reality', 'Dream'], pairFa: ['واقعیت', 'رویا'], pt2En: 'Both are states of conscious experience / mental perception.', pt1En: 'Things that happen in your mind or life.', pt0En: 'You wake up from a dream into reality.', pt2Fa: 'هر دو ساحت‌های تجربه ذهنی و ادراک آگاهانه هستند.', pt1Fa: 'چیزهایی هستند که انسان تجربه می‌کند.', pt0Fa: 'رویا در خواب است و واقعیت در بیداری.' },
  { id: 'sim27', tier: 3, pairEn: ['Shadow', 'Echo'], pairFa: ['سایه', 'پژواک'], pt2En: 'Both are secondary physical phenomena produced by the obstruction or reflection of waves.', pt1En: 'Copies or traces left by light and sound.', pt0En: 'Both follow you around.', pt2Fa: 'هر دو پدیده‌های فیزیکی ثانویه ناشی از بازتاب یا مانع‌گذاری امواج هستند.', pt1Fa: 'ردپا یا بازتابی از نور و صدا هستند.', pt0Fa: 'هر دو دنبال ما می‌آیند.' },
  { id: 'sim28', tier: 3, pairEn: ['Space', 'Time'], pairFa: ['فضا', 'زمان'], pt2En: 'Both are fundamental dimensions of the physical continuum.', pt1En: 'Measurable frameworks in physics and the universe.', pt0En: 'Both are infinite.', pt2Fa: 'هر دو ابعاد بنیادین پیوستار فیزیکی هستی هستند.', pt1Fa: 'چهارچوب‌های قابل اندازه‌گیری در فیزیک هستند.', pt0Fa: 'هر دو بی‌نهایت‌اند.' },
  { id: 'sim29', tier: 3, pairEn: ['Peace', 'War'], pairFa: ['صلح', 'جنگ'], pt2En: 'Both are geopolitical states of relations between nations or groups.', pt1En: 'Conditions describing whether countries are fighting.', pt0En: 'They are opposites in history.', pt2Fa: 'هر دو وضعیت‌های روابط سیاسی و بین‌المللی میان ملت‌ها هستند.', pt1Fa: 'نشان می‌دهند کشورها در حال درگیری هستند یا نه.', pt0Fa: 'متضاد هم هستند.' },
  { id: 'sim30', tier: 3, pairEn: ['Memory', 'Archive'], pairFa: ['حافظه', 'بایگانی (آرشیو)'], pt2En: 'Both are systems for encoding, storing, and retrieving past information.', pt1En: 'Places where old records or facts are kept.', pt0En: 'Both hold things from the past.', pt2Fa: 'هر دو سامانه‌هایی برای ذخیره، نگهداری و بازیابی اطلاعات گذشته هستند.', pt1Fa: 'جاهایی برای نگه داشتن سوابق قدیمی هستند.', pt0Fa: 'چیزهای گذشته را نگه می‌دارند.' },
  { id: 'sim31', tier: 3, pairEn: ['Habit', 'Instinct'], pairFa: ['عادت', 'غریزه'], pt2En: 'Both are automatic behavioral patterns requiring minimal conscious deliberation.', pt1En: 'Things organisms do without thinking.', pt0En: 'Both are hard to change.', pt2Fa: 'هر دو الگوهای رفتاری خودکار با حداقل نیاز به تصمیم آگاهانه هستند.', pt1Fa: 'کارهایی که بدون فکر انجام می‌شوند.', pt0Fa: 'ترک کردنشان سخت است.' },
  { id: 'sim32', tier: 3, pairEn: ['Hypothesis', 'Compass'], pairFa: ['فرضیه', 'قطب‌نما'], pt2En: 'Both are heuristic instruments that orient systematic inquiry or navigation.', pt1En: 'Tools that point you in a direction to explore.', pt0En: 'Both help you find things.', pt2Fa: 'هر دو ابزارهای جهت‌دهی برای هدایت کاوش یا مسیر هستند.', pt1Fa: 'مسیر جست‌وجو یا حرکت را نشان می‌دهند.', pt0Fa: 'برای پیدا کردن چیزها کمک می‌کنند.' },
  { id: 'sim33', tier: 3, pairEn: ['Silence', 'Zero'], pairFa: ['سکوت', 'صفر'], pt2En: 'Both represent a null baseline / absence of magnitude within a measurable scale.', pt1En: 'Both mean nothing is there.', pt0En: 'Both are empty.', pt2Fa: 'هر دو نمایانگر نقطه مبدأ تهی و نبودِ مقدار در یک مقیاس هستند.', pt1Fa: 'هر دو به معنای نبودن چیزی هستند.', pt0Fa: 'هر دو خالی‌اند.' },
  { id: 'sim34', tier: 3, pairEn: ['Currency', 'Language'], pairFa: ['پول', 'زبان'], pt2En: 'Both are symbolic social conventions enabling exchange and coordination.', pt1En: 'Systems people agree on to trade or communicate.', pt0En: 'Every country has its own.', pt2Fa: 'هر دو قراردادهای نمادین اجتماعی برای مبادله و هماهنگی میان انسان‌ها هستند.', pt1Fa: 'ابزارهایی برای معامله و ارتباط در جامعه هستند.', pt0Fa: 'هر کشوری نوع خاص خودش را دارد.' },
  { id: 'sim35', tier: 3, pairEn: ['Erosion', 'Forgetting'], pairFa: ['فرسایش', 'فراموشی'], pt2En: 'Both are gradual processes of attrition / loss of structure over time.', pt1En: 'Things slowly wearing away or disappearing.', pt0En: 'Both happen when time passes.', pt2Fa: 'هر دو فرایندهای تدریجی تحلیل‌رفتن و از دست رفتن ساختار در گذر زمان هستند.', pt1Fa: 'چیزهایی که کم‌کم محو یا خراب می‌شوند.', pt0Fa: 'با گذشت زمان رخ می‌دهند.' },
  { id: 'sim36', tier: 3, pairEn: ['Privilege', 'Obligation'], pairFa: ['امتیاز', 'تکلیف (الزام)'], pt2En: 'Both are normative social or legal entitlements/duties assigned by status or contract.', pt1En: 'Things society expects of you or grants to you.', pt0En: 'One is good and one is hard.', pt2Fa: 'هر دو جایگاه‌های هنجاری یا حقوقی ناشی از قرارداد یا نقش اجتماعی هستند.', pt1Fa: 'چیزهایی که جامعه به فرد می‌دهد یا از او می‌خواهد.', pt0Fa: 'یکی خوب است و دیگری سخت.' },
];

interface VocabItem {
  id: string;
  tier: 1 | 2 | 3;
  wordEn: string;
  wordFa: string;
  pt2En: string;
  pt1En: string;
  pt0En: string;
  pt2Fa: string;
  pt1Fa: string;
  pt0Fa: string;
}

const VOCABULARY_BANK: VocabItem[] = [
  // Tier 1
  { id: 'voc01', tier: 1, wordEn: 'Glove', wordFa: 'دستکش', pt2En: 'A fitted garment worn on the hand for warmth or protection.', pt1En: 'Something you wear on your hands.', pt0En: 'You put it on in winter.', pt2Fa: 'پوششی متناسب با دست برای محافظت یا گرم نگه داشتن آن.', pt1Fa: 'چیزی که دست می‌کنند.', pt0Fa: 'در زمستان استفاده می‌شود.' },
  { id: 'voc02', tier: 1, wordEn: 'Repair', wordFa: 'تعمیر کردن', pt2En: 'To restore something damaged or broken to working condition.', pt1En: 'To fix something.', pt0En: 'What a mechanic does.', pt2Fa: 'بازگرداندن چیزی آسیب‌دیده یا خراب به وضعیت کارکرد سالم.', pt1Fa: 'درست کردن چیز خراب.', pt0Fa: 'کار مکانیک است.' },
  { id: 'voc03', tier: 1, wordEn: 'Breakfast', wordFa: 'صبحانه', pt2En: 'The first meal eaten in the morning after waking.', pt1En: 'Morning food like eggs or bread.', pt0En: 'Eating when you wake up.', pt2Fa: 'نخستین وعده غذایی که در آغاز روز پس از بیداری صرف می‌شود.', pt1Fa: 'غذای صبح مثل نان و پنیر.', pt0Fa: 'غذا خوردن.' },
  { id: 'voc04', tier: 1, wordEn: 'Island', wordFa: 'جزیره', pt2En: 'A landmass completely surrounded by water.', pt1En: 'Land in the middle of the ocean.', pt0En: 'A tropical vacation spot.', pt2Fa: 'قطعه خشکی که از تمام جهات با آب احاطه شده است.', pt1Fa: 'زمینی وسط دریا.', pt0Fa: 'جایی با ساحل و نخل.' },
  { id: 'voc05', tier: 1, wordEn: 'Borrow', wordFa: 'قرض گرفتن', pt2En: 'To take and use something temporarily with the intention of returning it.', pt1En: 'To use someone else’s item for a while.', pt0En: 'Getting money from a friend.', pt2Fa: 'دریافت موقت مال یا وسیله دیگری به قصد بازگرداندن آن.', pt1Fa: 'گرفتن وسیله کسی برای مدتی.', pt0Fa: 'پول گرفتن.' },
  { id: 'voc06', tier: 1, wordEn: 'Consume', wordFa: 'مصرف کردن', pt2En: 'To use up a resource, or to ingest food or drink.', pt1En: 'To eat or spend something.', pt0En: 'To buy groceries.', pt2Fa: 'به کار بردن و به پایان رساندن یک منبع یا خوردن خوراکی.', pt1Fa: 'خوردن یا استفاده کردن.', pt0Fa: 'خرید کردن.' },
  { id: 'voc07', tier: 1, wordEn: 'Assemble', wordFa: 'مونتاژ کردن / گردآوردن', pt2En: 'To fit component parts together into a whole, or gather people into one place.', pt1En: 'To put pieces together.', pt0En: 'Building furniture.', pt2Fa: 'کنار هم قرار دادن اجزا برای ساخت یک کل، یا گرد هم آمدن افراد.', pt1Fa: 'سرهم کردن قطعات.', pt0Fa: 'ساختن میز.' },
  { id: 'voc08', tier: 1, wordEn: 'Courage', wordFa: 'شجاعت', pt2En: 'The mental or moral strength to face danger, fear, or difficulty.', pt1En: 'Being brave when scared.', pt0En: 'Fighting a monster.', pt2Fa: 'توانایی ذهنی یا اخلاقی برای روبه‌رو شدن با ترس، خطر یا دشواری.', pt1Fa: 'نترسیدن و دلیر بودن.', pt0Fa: 'جنگیدن.' },
  { id: 'voc09', tier: 1, wordEn: 'Terminate', wordFa: 'خاتمه دادن', pt2En: 'To bring an activity, contract, or process to a definitive end.', pt1En: 'To stop or finish something.', pt0En: 'Getting fired.', pt2Fa: 'به پایان قطعی رساندن یک قرارداد، فرایند یا فعالیت.', pt1Fa: 'تمام کردن یا متوقف کردن.', pt0Fa: 'اخراج شدن.' },
  { id: 'voc10', tier: 1, wordEn: 'Transparent', wordFa: 'شفاف', pt2En: 'Allowing light to pass through clearly so objects behind are distinct; or open and honest.', pt1En: 'Clear like glass / see-through.', pt0En: 'Like a window.', pt2Fa: 'عبوردهنده کامل نور به‌گونه‌ای که پشت آن آشکار باشد؛ یا صادقانه و بی‌ابهام.', pt1Fa: 'مثل شیشه که پشتش پیداست.', pt0Fa: 'پنجره.' },
  { id: 'voc11', tier: 1, wordEn: 'Migrate', wordFa: 'مهاجرت کردن', pt2En: 'To move periodically or permanently from one region or habitat to another.', pt1En: 'Moving to a new country or flying south.', pt0En: 'Birds flying.', pt2Fa: 'جابه‌جایی فصلی یا دائمی از یک زیستگاه یا سرزمین به سرزمینی دیگر.', pt1Fa: 'رفتن به کشور یا شهر دیگر.', pt0Fa: 'پرواز پرندگان.' },
  { id: 'voc12', tier: 1, wordEn: 'Remorse', wordFa: 'پشیمانی عمیق (ندامت)', pt2En: 'Deep, painful regret and guilt for a moral wrong committed.', pt1En: 'Feeling sorry for a mistake.', pt0En: 'Being sad.', pt2Fa: 'تاسف و عذاب وجدان عمیق به سبب ارتکاب خطا یا گناه.', pt1Fa: 'ناراحت شدن از کار اشتباه.', pt0Fa: 'غمگین بودن.' },

  // Tier 2
  { id: 'voc13', tier: 2, wordEn: 'Reluctant', wordFa: 'بی‌میل / اکراه‌دار', pt2En: 'Unwilling and hesitant to do something due to doubt or aversion.', pt1En: 'Not really wanting to do it.', pt0En: 'Being slow.', pt2Fa: 'دارای تردید و بی‌میلی در انجام کاری به دلیل اکراه یا دودلی.', pt1Fa: 'دوست نداشتن انجام یک کار.', pt0Fa: 'تنبلی کردن.' },
  { id: 'voc14', tier: 2, wordEn: 'Ponder', wordFa: 'تامل کردن', pt2En: 'To think carefully, deeply, and deliberately about a question or decision.', pt1En: 'To think about something for a while.', pt0En: 'Daydreaming.', pt2Fa: 'اندیشیدن عمیق، دقیق و طولانی درباره یک پرسش یا تصمیم.', pt1Fa: 'فکر کردن درباره چیزی.', pt0Fa: 'خیال‌پردازی.' },
  { id: 'voc15', tier: 2, wordEn: 'Sanctuary', wordFa: 'پناهگاه / حریم امن', pt2En: 'A protected place offering refuge, safety, or sacred immunity from harm.', pt1En: 'A safe place for animals or people.', pt0En: 'A church building.', pt2Fa: 'مکانی امن و مصون که پناه، آرامش یا حفاظت در برابر آسیب فراهم می‌کند.', pt1Fa: 'جای امن برای حیوانات یا انسان‌ها.', pt0Fa: 'یک ساختمان قدیمی.' },
  { id: 'voc16', tier: 2, wordEn: 'Tangible', wordFa: 'ملموس', pt2En: 'Perceptible by touch; or concrete, real, and measurable rather than abstract.', pt1En: 'Something physical you can touch.', pt0En: 'Something solid.', pt2Fa: 'قابل درک با حس لامسه؛ یا عینی، واقعی و قابل سنجش.', pt1Fa: 'چیزی که می‌شود لمسش کرد.', pt0Fa: 'چیز سفت.' },
  { id: 'voc17', tier: 2, wordEn: 'Plagiarize', wordFa: 'سرقت ادبی کردن', pt2En: 'To appropriate another person’s words or ideas and present them as one’s own.', pt1En: 'Copying someone else’s writing.', pt0En: 'Cheating in school.', pt2Fa: 'برداشت آثار، جملات یا ایده‌های دیگری و ارائه آن‌ها به نام خود.', pt1Fa: 'کپی کردن نوشته دیگران.', pt0Fa: 'تقلب کردن.' },
  { id: 'voc18', tier: 2, wordEn: 'Calamity', wordFa: 'مصیبت / فاجعه', pt2En: 'A sudden, severe event causing widespread distress, destruction, or loss.', pt1En: 'A terrible disaster.', pt0En: 'Bad luck.', pt2Fa: 'رویداد ناگهانی و شدید که ویرانی، آسیب یا اندوه گسترده به بار می‌آورد.', pt1Fa: 'یک اتفاق خیلی بد.', pt0Fa: 'بدشانسی.' },
  { id: 'voc19', tier: 2, wordEn: 'Ambiguous', wordFa: 'مبهم / دوپهلو', pt2En: 'Open to more than one interpretation; lacking a single clear meaning.', pt1En: 'Unclear or confusing.', pt0En: 'Hard to read.', pt2Fa: 'دارای قابلیت بیش از یک برداشت و فاقد معنای یکتای روشن.', pt1Fa: 'نامشخص و گیج‌کننده.', pt0Fa: 'سخت.' },
  { id: 'voc20', tier: 2, wordEn: 'Pragmatic', wordFa: 'عمل‌گرا', pt2En: 'Dealing with problems practically and realistically rather than purely theoretically.', pt1En: 'Being practical and sensible.', pt0En: 'Being strict.', pt2Fa: 'رویکرد مبتنی بر نتایج عملی و واقع‌بینانه به جای نظریه‌پردازی صرف.', pt1Fa: 'واقع‌بین و کاربردی بودن.', pt0Fa: 'سخت‌گیر بودن.' },
  { id: 'voc21', tier: 2, wordEn: 'Altruism', wordFa: 'نوع‌دوستی', pt2En: 'Selfless concern and voluntary action aimed at the well-being of others.', pt1En: 'Helping other people kindly.', pt0En: 'Donating money.', pt2Fa: 'توجه بی‌چشمداشت و اقدام داوطلبانه در جهت خیر و رفاه دیگران.', pt1Fa: 'کمک کردن به دیگران.', pt0Fa: 'صدقه دادن.' },
  { id: 'voc22', tier: 2, wordEn: 'Meticulous', wordFa: 'وسواس‌گونه دقیق / موشکاف', pt2En: 'Showing extreme care, precision, and thoroughness toward minute details.', pt1En: 'Very neat and careful.', pt0En: 'Working slowly.', pt2Fa: 'دقت، ظرافت و پایبندی فوق‌العاده به ریزترین جزئیات.', pt1Fa: 'خیلی منظم و بادقت.', pt0Fa: 'کند کار کردن.' },
  { id: 'voc23', tier: 2, wordEn: 'Resilient', wordFa: 'تاب‌آور', pt2En: 'Capable of recovering quickly from adversity, stress, or deformation.', pt1En: 'Bouncing back after hard times.', pt0En: 'Being strong.', pt2Fa: 'توانمند در بازیابی سریع و سازگاری پس از فشار، بحران یا آسیب.', pt1Fa: 'دوام آوردن در سختی‌ها.', pt0Fa: 'قوی بودن.' },
  { id: 'voc24', tier: 2, wordEn: 'Fortitude', wordFa: 'استقامت / شکیبایی', pt2En: 'Steady mental strength and endurance in confronting prolonged pain or adversity.', pt1En: 'Staying strong during hardship.', pt0En: 'Building a fort.', pt2Fa: 'پایداری روحی و بردباری استوار در برابر رنج یا دشواری طولانی.', pt1Fa: 'تحمل سختی‌ها.', pt0Fa: 'قلعه ساختن.' },

  // Tier 3 (High-Ceiling Abstract / Academic)
  { id: 'voc25', tier: 3, wordEn: 'Ephemeral', wordFa: 'زودگذر / میرا', pt2En: 'Lasting for only a very brief, transitory period of time.', pt1En: 'Short-lived / goes away fast.', pt0En: 'Delicate or pretty.', pt2Fa: 'دارای عمر یا دوام بسیار کوتاه و گذرا.', pt1Fa: 'چیزی که زود تمام می‌شود.', pt0Fa: 'ظریف.' },
  { id: 'voc26', tier: 3, wordEn: 'Ubiquitous', wordFa: 'همه‌جاحاضر', pt2En: 'Present, appearing, or found everywhere simultaneously.', pt1En: 'Very common everywhere.', pt0En: 'Popular.', pt2Fa: 'موجود و فراگیر در همه‌جا به‌طور هم‌زمان.', pt1Fa: 'خیلی رایج در همه‌جا.', pt0Fa: 'محبوب.' },
  { id: 'voc27', tier: 3, wordEn: 'Equivocate', wordFa: 'طفره‌رفتن با ابهام', pt2En: 'To use deliberately ambiguous language to conceal the truth or avoid commitment.', pt1En: 'Talking around a question without answering.', pt0En: 'Lying outright.', pt2Fa: 'به‌کارگیری زبان عمداً دوپهلو برای پنهان کردن حقیقت یا گریز از تعهد.', pt1Fa: 'جواب روشن ندادن.', pt0Fa: 'دروغ گفتن.' },
  { id: 'voc28', tier: 3, wordEn: 'Parsimonious', wordFa: 'ممسک / امساک‌گر (مختصر)', pt2En: 'Excessively unwilling to spend resources; or in science, favoring the simplest explanation.', pt1En: 'Stingy with money.', pt0En: 'Being poor.', pt2Fa: 'بسیار ممسک در خرج منابع؛ یا در علم، ترجیح ساده‌ترین تبیین ممکن.', pt1Fa: 'خسیس در پول خرج کردن.', pt0Fa: 'فقیر بودن.' },
  { id: 'voc29', tier: 3, wordEn: 'Recalcitrant', wordFa: 'سرکش / نافرمان', pt2En: 'Obstinately uncooperative and resistant to authority, discipline, or control.', pt1En: 'Stubborn and refusing to obey.', pt0En: 'Angry.', pt2Fa: 'لجوجانه نافرمان و مقاوم در برابر اقتدار، نظم یا هدایت.', pt1Fa: 'لجباز و حرف‌گوش‌نکن.', pt0Fa: 'عصبانی.' },
  { id: 'voc30', tier: 3, wordEn: 'Magnanimous', wordFa: 'بزرگوار / بلندنظر', pt2En: 'Generous and forgiving, especially toward a defeated rival or less powerful person.', pt1En: 'Very kind and generous.', pt0En: 'Important or huge.', pt2Fa: 'بخشنده و باگذشت، به‌ویژه در برابر رقیب شکست‌خورده یا فرودست.', pt1Fa: 'بسیار مهربان و بخشنده.', pt0Fa: 'بزرگ‌جثه.' },
  { id: 'voc31', tier: 3, wordEn: 'Obfuscate', wordFa: 'مغشوش و مبهم کردن', pt2En: 'To deliberately render an issue unclear, obscure, or difficult to comprehend.', pt1En: 'To confuse people on purpose.', pt0En: 'To hide an object.', pt2Fa: 'عمداً پیچیده، تاریک و دشوارفهم کردن یک موضوع.', pt1Fa: 'گیج کردن دیگران.', pt0Fa: 'قایم کردن چیزی.' },
  { id: 'voc32', tier: 3, wordEn: 'Sycophant', wordFa: 'چاپلوس / متملق', pt2En: 'A person who acts obsequiously toward powerful figures to gain personal advantage.', pt1En: 'Someone who flatters bosses.', pt0En: 'A loyal friend.', pt2Fa: 'فردی که برای کسب منفعت شخصی در برابر صاحبان قدرت تملق و چاپلوسی می‌کند.', pt1Fa: 'کسی که مدام تعریف الکی می‌کند.', pt0Fa: 'دوست وفادار.' },
  { id: 'voc33', tier: 3, wordEn: 'Intransigent', wordFa: 'سازش‌ناپذیر', pt2En: 'Unwilling or refusing to moderate one’s views or compromise under any circumstance.', pt1En: 'Refusing to compromise.', pt0En: 'Unmoving physically.', pt2Fa: 'مصر و سرسخت در نپذیرفتن هیچ‌گونه تعدیل یا مصالحه در موضع خود.', pt1Fa: 'کوتاه نیامدن.', pt0Fa: 'بی‌حرکت.' },
  { id: 'voc34', tier: 3, wordEn: 'Perspicacious', wordFa: 'تیزبین / نکته‌سنج', pt2En: 'Having a ready, penetrating insight and acute discernment into complex matters.', pt1En: 'Very observant and sharp-minded.', pt0En: 'Sweating a lot.', pt2Fa: 'دارای بصیرت نافذ، تیزهوشی و تشخیص دقیق در مسائل پیچیده.', pt1Fa: 'بسیار باهوش و دقیق.', pt0Fa: 'عرق کردن.' },
  { id: 'voc35', tier: 3, wordEn: 'Fastidious', wordFa: 'سخت‌گیر و دقیقه‌سنج', pt2En: 'Very attentive to and concerned about accuracy, cleanliness, and fine detail; hard to please.', pt1En: 'Picky about neatness or quality.', pt0En: 'Moving quickly.', pt2Fa: 'بسیار حساس و مشکل‌پسند نسبت به پاکیزگی، ظرافت و جزئیات دقیق.', pt1Fa: 'ایرادگیر و حساس.', pt0Fa: 'سریع.' },
  { id: 'voc36', tier: 3, wordEn: 'Apocryphal', wordFa: 'مجعول / ناموثق', pt2En: 'Of doubtful authenticity, although widely circulated as though true.', pt1En: 'Probably a fake story or rumor.', pt0En: 'About the end of the world.', pt2Fa: 'دارای اصالت مشکوک و ناموثق با وجود شهرت و روایت گسترده به عنوان حقیقت.', pt1Fa: 'داستان احتمالاً ساختگی.', pt0Fa: 'مربوط به آخرالزمان.' },
];

interface InfoItem {
  id: string;
  tier: 1 | 2 | 3;
  qEn: string;
  aEn: string;
  choicesEn: string[];
  noteEn: string;
  qFa: string;
  aFa: string;
  choicesFa: string[];
  noteFa: string;
}

const INFORMATION_BANK: InfoItem[] = [
  // Tier 1 (Core Everyday & Foundational Knowledge — Culturally Adapted EN / FA)
  { id: 'inf01', tier: 1, qEn: 'Which continent is Brazil located in?', aEn: 'South America', choicesEn: ['South America', 'Africa', 'Europe', 'Central America'], noteEn: 'Brazil is the largest country in South America.', qFa: 'کشور برزیل در کدام قاره قرار دارد؟', aFa: 'آمریکای جنوبی', choicesFa: ['آمریکای جنوبی', 'آفریقا', 'اروپا', 'آمریکای مرکزی'], noteFa: 'برزیل بزرگ‌ترین کشور قاره آمریکای جنوبی است.' },
  { id: 'inf02', tier: 1, qEn: 'What gas do plants primarily absorb from the atmosphere for photosynthesis?', aEn: 'Carbon dioxide', choicesEn: ['Carbon dioxide', 'Oxygen', 'Nitrogen', 'Hydrogen'], noteEn: 'Plants take in CO₂ and release O₂ during photosynthesis.', qFa: 'گیاهان برای فتوسنتز عمدتاً کدام گاز را از هوا جذب می‌کنند؟', aFa: 'دی‌اکسید کربن', choicesFa: ['دی‌اکسید کربن', 'اکسیژن', 'نیتروژن', 'هیدروژن'], noteFa: 'گیاهان دی‌اکسید کربن جذب کرده و اکسیژن آزاد می‌کنند.' },
  { id: 'inf03', tier: 1, qEn: 'At what temperature (Celsius) does pure water boil at sea level?', aEn: '100°C', choicesEn: ['100°C', '90°C', '110°C', '80°C'], noteEn: 'Standard boiling point of water at 1 atm is 100°C (212°F).', qFa: 'آب خالص در سطح دریا در چه دمایی (سانتی‌گراد) به جوش می‌آید؟', aFa: '۱۰۰ درجه', choicesFa: ['۱۰۰ درجه', '۹۰ درجه', '۱۱۰ درجه', '۸۰ درجه'], noteFa: 'نقطه جوش استاندارد آب در فشار ۱ اتمسفر ۱۰۰ درجه سانتی‌گراد است.' },
  { id: 'inf04', tier: 1, qEn: 'Who wrote the play "Hamlet"?', aEn: 'William Shakespeare', choicesEn: ['William Shakespeare', 'Charles Dickens', 'Christopher Marlowe', 'Jane Austen'], noteEn: 'Shakespeare wrote Hamlet around 1600.', qFa: 'سراینده منظومه حماسی «شاهنامه» کیست؟', aFa: 'حکیم ابوالقاسم فردوسی', choicesFa: ['حکیم ابوالقاسم فردوسی', 'نظامی گنجوی', 'سعدی شیرازی', 'حافظ شیرازی'], noteFa: 'فردوسی شاهنامه را در حدود ۳۰ سال به نظم درآورد.' },
  { id: 'inf05', tier: 1, qEn: 'What is the largest ocean on Earth?', aEn: 'Pacific Ocean', choicesEn: ['Pacific Ocean', 'Atlantic Ocean', 'Indian Ocean', 'Arctic Ocean'], noteEn: 'The Pacific covers roughly one-third of Earth’s surface.', qFa: 'بزرگ‌ترین اقیانوس کره زمین کدام است؟', aFa: 'اقیانوس آرام', choicesFa: ['اقیانوس آرام', 'اقیانوس اطلس', 'اقیانوس هند', 'اقیانوس منجمد شمالی'], noteFa: 'اقیانوس آرام حدود یک‌سوم سطح زمین را می‌پوشاند.' },
  { id: 'inf06', tier: 1, qEn: 'Which organ in the human body pumps blood through the circulatory system?', aEn: 'Heart', choicesEn: ['Heart', 'Lungs', 'Liver', 'Kidney'], noteEn: 'The heart contracts rhythmically to circulate oxygenated blood.', qFa: 'کدام اندام در بدن انسان وظیفه پمپاژ خون در رگ‌ها را بر عهده دارد؟', aFa: 'قلب', choicesFa: ['قلب', 'ریه', 'کبد', 'کلیه'], noteFa: 'قلب با انقباض منظم، خون را در سراسر بدن به گردش درمی‌آورد.' },
  { id: 'inf07', tier: 1, qEn: 'What is the capital city of Japan?', aEn: 'Tokyo', choicesEn: ['Tokyo', 'Kyoto', 'Osaka', 'Seoul'], noteEn: 'Tokyo became Japan’s imperial capital in 1868.', qFa: 'پایتخت کشور ژاپن کدام شهر است؟', aFa: 'توکیو', choicesFa: ['توکیو', 'کیوتو', 'اوساکا', 'سئول'], noteFa: 'توکیو از سال ۱۸۶۸ پایتخت رسمی ژاپن است.' },
  { id: 'inf08', tier: 1, qEn: 'How many degrees are in the interior angles of any triangle?', aEn: '180°', choicesEn: ['180°', '360°', '90°', '270°'], noteEn: 'In Euclidean geometry, a triangle’s interior angles sum to 180°.', qFa: 'مجموع زوایای داخلی هر مثلث چند درجه است؟', aFa: '۱۸۰ درجه', choicesFa: ['۱۸۰ درجه', '۳۶۰ درجه', '۹۰ درجه', '۲۷۰ درجه'], noteFa: 'در هندسه اقلیدسی مجموع زوایای داخلی مثلث همیشه ۱۸۰ درجه است.' },
  { id: 'inf09', tier: 1, qEn: 'Which planet is closest to the Sun?', aEn: 'Mercury', choicesEn: ['Mercury', 'Venus', 'Mars', 'Earth'], noteEn: 'Mercury orbits closest to the Sun in 88 Earth days.', qFa: 'نزدیک‌ترین سیاره منظومه شمسی به خورشید کدام است؟', aFa: 'عطارد (تیر)', choicesFa: ['عطارد (تیر)', 'زهره (ناهید)', 'مریخ (بهرام)', 'زمین'], noteFa: 'عطارد کوچک‌ترین و نزدیک‌ترین سیاره به خورشید است.' },
  { id: 'inf10', tier: 1, qEn: 'What instrument measures atmospheric pressure?', aEn: 'Barometer', choicesEn: ['Barometer', 'Thermometer', 'Hygrometer', 'Anemometer'], noteEn: 'Barometers track air pressure to forecast weather changes.', qFa: 'کدام وسیله فشار جو (هوا) را اندازه‌گیری می‌کند؟', aFa: 'فشارسنج (بارومتر)', choicesFa: ['فشارسنج (بارومتر)', 'دماسنج', 'رطوبت‌سنج', 'بادسنج'], noteFa: 'بارومتر تغییرات فشار هوا را برای پیش‌بینی وضع هوا ثبت می‌کند.' },
  { id: 'inf11', tier: 1, qEn: 'Who painted the "Mona Lisa"?', aEn: 'Leonardo da Vinci', choicesEn: ['Leonardo da Vinci', 'Michelangelo', 'Raphael', 'Vincent van Gogh'], noteEn: 'Painted in the early 16th century during the Italian Renaissance.', qFa: 'تابلوی «مونالیزا» (لبخند ژوکوند) اثر کدام نقاش است؟', aFa: 'لئوناردو داوینچی', choicesFa: ['لئوناردو داوینچی', 'میکل‌آنژ', 'رافائل', 'ونسان ون گوگ'], noteFa: 'داوینچی این اثر را در دوره رنسانس ایتالیا خلق کرد.' },
  { id: 'inf12', tier: 1, qEn: 'Which mountain range forms the traditional boundary between Europe and Asia in Russia?', aEn: 'Ural Mountains', choicesEn: ['Ural Mountains', 'Alps', 'Carpathians', 'Andes'], noteEn: 'The Urals run north–south as the traditional geographic divide.', qFa: 'بلندترین قله ایران کدام است؟', aFa: 'دماوند', choicesFa: ['دماوند', 'سبلان', 'دنا', 'علم‌کوه'], noteFa: 'قله دماوند در رشته‌کوه البرز با ارتفاع حدود ۵۶۱۰ متر بلندترین قله ایران است.' },

  // Tier 2 (Intermediate Science, History, Literature & Geography)
  { id: 'inf13', tier: 2, qEn: 'Who formulated the three laws of motion and universal gravitation?', aEn: 'Isaac Newton', choicesEn: ['Isaac Newton', 'Galileo Galilei', 'Albert Einstein', 'Johannes Kepler'], noteEn: 'Published in Principia Mathematica (1687).', qFa: 'قوانین سه‌گانه حرکت و گرانش عمومی را کدام دانشمند تدوین کرد؟', aFa: 'آیزاک نیوتن', choicesFa: ['آیزاک نیوتن', 'گالیله', 'آلبرت اینشتین', 'کپلر'], noteFa: 'نیوتن این قوانین را در کتاب اصول ریاضی فلسفه طبیعی منتشر کرد.' },
  { id: 'inf14', tier: 2, qEn: 'Which scientist discovered penicillin in 1928?', aEn: 'Alexander Fleming', choicesEn: ['Alexander Fleming', 'Louis Pasteur', 'Robert Koch', 'Edward Jenner'], noteEn: 'Penicillin became the world’s first widely used antibiotic.', qFa: 'پنی‌سیلین در سال ۱۹۲۸ توسط کدام دانشمند کشف شد؟', aFa: 'الکساندر فلمینگ', choicesFa: ['الکساندر فلمینگ', 'لویی پاستور', 'رابرت کخ', 'ادوارد جنر'], noteFa: 'پنی‌سیلین نخستین آنتی‌بیوتیک گسترده در پزشکی مدرن بود.' },
  { id: 'inf15', tier: 2, qEn: 'In what year did World War II end?', aEn: '1945', choicesEn: ['1945', '1941', '1939', '1948'], noteEn: 'Ended in Europe in May 1945 and in the Pacific in September 1945.', qFa: 'جنگ جهانی دوم در چه سال میلادی به پایان رسید؟', aFa: '۱۹۴۵', choicesFa: ['۱۹۴۵', '۱۹۴۱', '۱۹۳۹', '۱۹۴۸'], noteFa: 'جنگ جهانی دوم در سال ۱۹۴۵ با تسلیم آلمان و ژاپن پایان یافت.' },
  { id: 'inf16', tier: 2, qEn: 'What is the chemical symbol for Gold?', aEn: 'Au', choicesEn: ['Au', 'Ag', 'Gd', 'Go'], noteEn: 'Derived from the Latin word "aurum".', qFa: 'نماد شیمیایی عنصر طلا چیست؟', aFa: 'Au', choicesFa: ['Au', 'Ag', 'Gd', 'Fe'], noteFa: 'نماد Au برگرفته از واژه لاتین Aurum است.' },
  { id: 'inf17', tier: 2, qEn: 'Which river flows through Cairo, Egypt?', aEn: 'Nile River', choicesEn: ['Nile River', 'Euphrates', 'Tigris', 'Congo River'], noteEn: 'The Nile flows northward into the Mediterranean Sea.', qFa: 'تخت جمشید (پارسه)، پایتخت تشریفاتی هخامنشیان، در کدام استان ایران قرار دارد؟', aFa: 'فارس', choicesFa: ['فارس', 'اصفهان', 'خوزستان', 'کرمانشاه'], noteFa: 'تخت جمشید (پارسه) در شهرستان مرودشت استان فارس واقع شده است.' },
  { id: 'inf18', tier: 2, qEn: 'Who wrote "The Origin of Species"?', aEn: 'Charles Darwin', choicesEn: ['Charles Darwin', 'Gregor Mendel', 'Carl Linnaeus', 'Jean-Baptiste Lamarck'], noteEn: 'Published in 1859, introducing evolution by natural selection.', qFa: 'کتاب پزشکی مشهور «قانون در طب» اثر کدام دانشمند ایرانی است؟', aFa: 'ابن‌سینا', choicesFa: ['ابن‌سینا', 'زکریای رازی', 'ابوریحان بیرونی', 'خواجه نصیرالدین طوسی'], noteFa: 'قانون ابن‌سینا قرن‌ها کتاب مرجع پزشکی در شرق و غرب بود.' },
  { id: 'inf19', tier: 2, qEn: 'Which layer of Earth lies directly beneath the crust?', aEn: 'Mantle', choicesEn: ['Mantle', 'Outer core', 'Inner core', 'Stratosphere'], noteEn: 'The silicate mantle makes up about 84% of Earth’s volume.', qFa: 'کدام لایه زمین بلافاصله زیر پوسته قرار دارد؟', aFa: 'گوشته', choicesFa: ['گوشته', 'هسته بیرونی', 'هسته درونی', 'استراتوسفر'], noteFa: 'گوشته حدود ۸۴ درصد حجم کره زمین را تشکیل می‌دهد.' },
  { id: 'inf20', tier: 2, qEn: 'What ancient civilization built Machu Picchu?', aEn: 'Inca', choicesEn: ['Inca', 'Maya', 'Aztec', 'Olmec'], noteEn: 'Built in the 15th century in the Peruvian Andes.', qFa: 'بنای تاریخی «ماچو پیچو» یادگار کدام تمدن باستانی است؟', aFa: 'اینکا', choicesFa: ['اینکا', 'مایا', 'آزتک', 'سومر'], noteFa: 'ماچو پیچو در سده پانزدهم میلادی در کوه‌های آند پرو ساخته شد.' },
  { id: 'inf21', tier: 2, qEn: 'Who composed the "Ninth Symphony" (Ode to Joy)?', aEn: 'Ludwig van Beethoven', choicesEn: ['Ludwig van Beethoven', 'Wolfgang Amadeus Mozart', 'Johann Sebastian Bach', 'Frédéric Chopin'], noteEn: 'Beethoven completed Symphony No. 9 in 1824 while completely deaf.', qFa: 'سمفونی نهم (سرود شادی) اثر کدام آهنگساز است؟', aFa: 'لودویگ فان بتهوون', choicesFa: ['لودویگ فان بتهوون', 'موتسارت', 'باخ', 'شوپن'], noteFa: 'بتهوون این سمفونی را در سال ۱۸۲۴ در حالی که ناشنوا بود به پایان رساند.' },
  { id: 'inf22', tier: 2, qEn: 'What is the main element found in diamonds and graphite?', aEn: 'Carbon', choicesEn: ['Carbon', 'Silicon', 'Calcium', 'Iron'], noteEn: 'Both are allotropes of carbon with different crystal lattices.', qFa: 'عنصر اصلی تشکیل‌دهنده الماس و گرافیت چیست؟', aFa: 'کربن', choicesFa: ['کربن', 'سیلیسیم', 'کلسیم', 'آهن'], noteFa: 'الماس و گرافیت هر دو دگرشکل‌های عنصر کربن هستند.' },
  { id: 'inf23', tier: 2, qEn: 'Which strait connects the Mediterranean Sea to the Atlantic Ocean?', aEn: 'Strait of Gibraltar', choicesEn: ['Strait of Gibraltar', 'Strait of Hormuz', 'Bosphorus', 'Strait of Malacca'], noteEn: 'Located between southern Spain and northern Morocco.', qFa: 'کدام تنگه دریای مدیترانه را به اقیانوس اطلس متصل می‌کند؟', aFa: 'تنگه جبل‌الطارق', choicesFa: ['تنگه جبل‌الطارق', 'تنگه هرمز', 'تنگه بسفر', 'تنگه مالاکا'], noteFa: 'جبل‌الطارق میان اسپانیا و مراکش قرار دارد.' },
  { id: 'inf24', tier: 2, qEn: 'Who wrote the novel "Crime and Punishment"?', aEn: 'Fyodor Dostoevsky', choicesEn: ['Fyodor Dostoevsky', 'Leo Tolstoy', 'Anton Chekhov', 'Nikolai Gogol'], noteEn: 'First published in 1866 in Russian.', qFa: 'نویسنده رمان «جنایت و مکافات» کیست؟', aFa: 'فئودور داستایفسکی', choicesFa: ['فئودور داستایفسکی', 'لئو تولستوی', 'آنتون چخوف', 'ماکسیم گورکی'], noteFa: 'این رمان نخستین بار در سال ۱۸۶۶ منتشر شد.' },

  // Tier 3 (High-Ceiling General Knowledge)
  { id: 'inf25', tier: 3, qEn: 'What is the speed of light in a vacuum (approximately)?', aEn: '300,000 km/s', choicesEn: ['300,000 km/s', '150,000 km/s', '30,000 km/s', '1,000,000 km/s'], noteEn: 'Exact value is 299,792,458 meters per second.', qFa: 'سرعت نور در خلأ تقریباً چقدر است؟', aFa: '۳۰۰٬۰۰۰ کیلومتر بر ثانیه', choicesFa: ['۳۰۰٬۰۰۰ کیلومتر بر ثانیه', '۱۵۰٬۰۰۰ کیلومتر بر ثانیه', '۳۰٬۰۰۰ کیلومتر بر ثانیه', '۱٬۰۰۰٬۰۰۰ کیلومتر بر ثانیه'], noteFa: 'مقدار دقیق سرعت نور در خلأ حدود ۲۹۹٬۷۹۲ کیلومتر بر ثانیه است.' },
  { id: 'inf26', tier: 3, qEn: 'Which ancient Greek philosopher founded the Lyceum and tutored Alexander the Great?', aEn: 'Aristotle', choicesEn: ['Aristotle', 'Plato', 'Socrates', 'Epicurus'], noteEn: 'Aristotle studied under Plato before founding the Lyceum in Athens.', qFa: 'کدام فیلسوف یونان باستان مدرسه لوکیوم را بنیان گذاشت و استاد اسکندر مقدونی بود؟', aFa: 'ارسطو', choicesFa: ['ارسطو', 'افلاطون', 'سقراط', 'اپیکور'], noteFa: 'ارسطو شاگرد افلاطون بود و آثار بنیادینی در منطق و فلسفه نوشت.' },
  { id: 'inf27', tier: 3, qEn: 'What is the SI unit of electrical resistance?', aEn: 'Ohm', choicesEn: ['Ohm', 'Volt', 'Ampere', 'Watt'], noteEn: 'Named after German physicist Georg Simon Ohm.', qFa: 'یکای مقاومت الکتریکی در دستگاه بین‌المللی یکاها چیست؟', aFa: 'اهم', choicesFa: ['اهم', 'ولت', 'آمپر', 'وات'], noteFa: 'این یکا به افتخار گئورگ زیمون اهم نام‌گذاری شده است.' },
  { id: 'inf28', tier: 3, qEn: 'Which treaty ended World War I between Germany and the Allied Powers in 1919?', aEn: 'Treaty of Versailles', choicesEn: ['Treaty of Versailles', 'Treaty of Westphalia', 'Treaty of Utrecht', 'Treaty of Tordesillas'], noteEn: 'Signed in the Hall of Mirrors at the Palace of Versailles.', qFa: 'کدام پیمان در سال ۱۹۱۹ به جنگ جهانی اول میان آلمان و متفقین پایان داد؟', aFa: 'پیمان ورسای', choicesFa: ['پیمان ورسای', 'پیمان وستفالیا', 'پیمان اوترخت', 'پیمان ترکمنچای'], noteFa: 'پیمان ورسای در تالار آینه کاخ ورسای فرانسه امضا شد.' },
  { id: 'inf29', tier: 3, qEn: 'Who was the first woman to win a Nobel Prize?', aEn: 'Marie Curie', choicesEn: ['Marie Curie', 'Rosalind Franklin', 'Ada Lovelace', 'Lise Meitner'], noteEn: 'Won Physics in 1903 and Chemistry in 1911.', qFa: 'نخستین زنی که برنده جایزه نوبل شد چه کسی بود؟', aFa: 'ماری کوری', choicesFa: ['ماری کوری', 'روزالیند فرانکلین', 'آدا لاولیس', 'لیزه مایتنر'], noteFa: 'ماری کوری در سال ۱۹۰۳ نوبل فیزیک و در ۱۹۱۱ نوبل شیمی گرفت.' },
  { id: 'inf30', tier: 3, qEn: 'What is the deepest known point in Earth’s oceans?', aEn: 'Challenger Deep (Mariana Trench)', choicesEn: ['Challenger Deep (Mariana Trench)', 'Tonga Trench', 'Puerto Rico Trench', 'Java Trench'], noteEn: 'Reaches nearly 10,935 meters below sea level in the western Pacific.', qFa: 'عمیق‌ترین نقطه شناخته‌شده اقیانوس‌های زمین کجاست؟', aFa: 'گودال ماریانا (چلنجر دیپ)', choicesFa: ['گودال ماریانا (چلنجر دیپ)', 'گودال تونگا', 'گودال پورتوریکو', 'گودال جاوه'], noteFa: 'عمق آن نزدیک به ۱۱ کیلومتر زیر سطح دریا است.' },
  { id: 'inf31', tier: 3, qEn: 'Which economist authored "The Wealth of Nations" (1776)?', aEn: 'Adam Smith', choicesEn: ['Adam Smith', 'John Maynard Keynes', 'David Ricardo', 'Karl Marx'], noteEn: 'Foundational text of classical economics.', qFa: 'رصدخانه مشهور مراغه در سده هفتم هجری به سرپرستی کدام دانشمند ساخته شد؟', aFa: 'خواجه نصیرالدین طوسی', choicesFa: ['خواجه نصیرالدین طوسی', 'عمر خیام', 'غیاث‌الدین جمشید کاشانی', 'ابوریحان بیرونی'], noteFa: 'رصدخانه مراغه یکی از بزرگ‌ترین مراکز علمی جهان در سده هفتم هجری بود.' },
  { id: 'inf32', tier: 3, qEn: 'In cellular biology, which organelle is primarily responsible for ATP synthesis?', aEn: 'Mitochondrion', choicesEn: ['Mitochondrion', 'Ribosome', 'Golgi apparatus', 'Lysosome'], noteEn: 'Mitochondria perform oxidative phosphorylation to generate ATP.', qFa: 'در زیست‌شناسی سلولی، کدام اندامک عمدتاً مسئول تولید انرژی (آدنوزین تری‌فسفات) است؟', aFa: 'میتوکندری', choicesFa: ['میتوکندری', 'ریبوزوم', 'دستگاه گلژی', 'لیزوزوم'], noteFa: 'میتوکندری از طریق تنفس سلولی بخش اصلی آدنوزین تری‌فسفات سلول را می‌سازد.' },
  { id: 'inf33', tier: 3, qEn: 'What term describes the phenomenon where light bends as it passes between media of different densities?', aEn: 'Refraction', choicesEn: ['Refraction', 'Diffraction', 'Polarization', 'Dispersion'], noteEn: 'Governed by Snell’s Law.', qFa: 'پدیده تغییر مسیر نور هنگام عبور از یک محیط شفاف به محیط دیگر با چگالی متفاوت چه نام دارد؟', aFa: 'شکست نور', choicesFa: ['شکست نور', 'پراش نور', 'قطبش نور', 'بازتاب کلی'], noteFa: 'شکست نور از قانون اسنل پیروی می‌کند.' },
  { id: 'inf34', tier: 3, qEn: 'Which dynasty built the majority of the surviving Great Wall of China?', aEn: 'Ming Dynasty', choicesEn: ['Ming Dynasty', 'Tang Dynasty', 'Han Dynasty', 'Qing Dynasty'], noteEn: 'The stone and brick sections seen today date largely to the Ming (1368–1644).', qFa: 'دیوان «مثنوی معنوی» اثر کدام شاعر و عارف بزرگ فارسی‌زبان است؟', aFa: 'مولانا جلال‌الدین بلخی', choicesFa: ['مولانا جلال‌الدین بلخی', 'عطار نیشابوری', 'سنایی غزنوی', 'سعدی شیرازی'], noteFa: 'مثنوی معنوی در شش دفتر و حدود ۲۶ هزار بیت سروده شده است.' },
  { id: 'inf35', tier: 3, qEn: 'What is the atomic number of Carbon?', aEn: '6', choicesEn: ['6', '12', '8', '14'], noteEn: 'Carbon has 6 protons; its most common isotope Carbon-12 has mass number 12.', qFa: 'عدد اتمی عنصر کربن چند است؟', aFa: '۶', choicesFa: ['۶', '۱۲', '۸', '۱۴'], noteFa: 'کربن دارای ۶ پروتون است و عدد جرمی رایج‌ترین ایزوتوپ آن ۱۲ است.' },
  { id: 'inf36', tier: 3, qEn: 'Which European city is home to the International Court of Justice?', aEn: 'The Hague', choicesEn: ['The Hague', 'Geneva', 'Brussels', 'Strasbourg'], noteEn: 'Seated at the Peace Palace in The Hague, Netherlands.', qFa: 'مقر دیوان بین‌المللی دادگستری در کدام شهر اروپا قرار دارد؟', aFa: 'لاهه (هلند)', choicesFa: ['لاهه (هلند)', 'ژنو', 'بروکسل', 'استراسبورگ'], noteFa: 'این دیوان در کاخ صلح در شهر لاهه هلند مستقر است.' },
];
// ============================================================================
// PART 4: CLINICAL SVG RENDERERS & SUBTESTS (PSI, VSI, FRI)
// ============================================================================

// Exam Sim only: the items you missed, kept in memory so they can be reviewed after the run (nothing here is saved to the device).
type ReviewItem =
  | { kind: 'mr'; n: number; item: MatrixItem; picked: number }
  | { kind: 'fw'; n: number; item: FigureWeightItem; picked: number; timedOut: boolean }
  | { kind: 'vp'; n: number; puzzle: VisualPuzzleItem; picks: number[]; timedOut: boolean }
  | { kind: 'ar'; n: number; item: ArithmeticItem; typed: string; timedOut: boolean };

interface SubtestRunProps {
  settings: UserSettings;
  isDarkPlate: boolean;
  onComplete: (record: SessionRecord, review?: ReviewItem[]) => void;
  onExit: () => void;
  onRecordMastery?: (subtestId: 'similarities' | 'vocabulary' | 'information', itemId: string, score: number) => void;
  masteryQueue?: MasteryItem[];
}

// --- Clinical Kohs Cube SVG ---
function KohsCubeSvg({ face, size = 56, showBevel = false }: { face: KohsFace; size?: number; showBevel?: boolean }) {
  const red = '#c81e1e';
  const white = '#ffffff';
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="block select-none">
      <rect x="0" y="0" width="100" height="100" fill={face === 'R' ? red : white} />
      {face === 'TL' && <polygon points="0,0 100,0 0,100" fill={red} />}
      {face === 'TR' && <polygon points="0,0 100,0 100,100" fill={red} />}
      {face === 'BR' && <polygon points="100,0 100,100 0,100" fill={red} />}
      {face === 'BL' && <polygon points="0,0 0,100 100,100" fill={red} />}
      {showBevel && (
        <>
          <rect x="1.5" y="1.5" width="97" height="97" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth="3" />
          <line x1="2" y1="2" x2="98" y2="2" stroke="rgba(255,255,255,0.35)" strokeWidth="2" />
          <line x1="2" y1="2" x2="2" y2="98" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
        </>
      )}
    </svg>
  );
}

// --- Triangle-Dissection Lattice SVG (Visual Puzzles) ---
function TriangleLatticeSvg({
  coords,
  gridN,
  size = 130,
  fill = '#1e293b',
  stroke = '#faf9f6',
  showInternalEdges = false,
  centerInBox = false,
}: {
  coords: TriCoord[];
  gridN: number;
  size?: number;
  fill?: string;
  stroke?: string;
  showInternalEdges?: boolean;
  centerInBox?: boolean;
}) {
  const cell = 40;
  const fullSide = gridN * cell;
  let shiftX = 0;
  let shiftY = 0;
  if (centerInBox && coords.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of coords) {
      const x0 = t.c * cell, y0 = t.r * cell, x1 = x0 + cell, y1 = y0 + cell;
      const cx = x0 + cell / 2, cy = y0 + cell / 2;
      const pts =
        t.d === 0 ? [[x0, y0], [x1, y0], [cx, cy]] :
        t.d === 1 ? [[x1, y0], [x1, y1], [cx, cy]] :
        t.d === 2 ? [[x1, y1], [x0, y1], [cx, cy]] :
                    [[x0, y1], [x0, y0], [cx, cy]];
      for (const [px, py] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    shiftX = fullSide / 2 - (minX + maxX) / 2;
    shiftY = fullSide / 2 - (minY + maxY) / 2;
  }

  const triPoints = (t: TriCoord): string => {
    const x0 = t.c * cell;
    const y0 = t.r * cell;
    const x1 = x0 + cell;
    const y1 = y0 + cell;
    const cx = x0 + cell / 2;
    const cy = y0 + cell / 2;
    if (t.d === 0) return `${x0},${y0} ${x1},${y0} ${cx},${cy}`;
    if (t.d === 1) return `${x1},${y0} ${x1},${y1} ${cx},${cy}`;
    if (t.d === 2) return `${x1},${y1} ${x0},${y1} ${cx},${cy}`;
    return `${x0},${y1} ${x0},${y0} ${cx},${cy}`;
  };

  return (
    <svg width={size} height={size} viewBox={`0 0 ${fullSide} ${fullSide}`} className="block mx-auto">
      <g transform={`translate(${shiftX}, ${shiftY})`}>
        {coords.map((t, i) => (
          <polygon
            key={i}
            points={triPoints(t)}
            fill={fill}
            stroke={showInternalEdges ? stroke : fill}
            strokeWidth={showInternalEdges ? 1.2 : 0.7}
            strokeLinejoin="round"
          />
        ))}
      </g>
    </svg>
  );
}

// Widest the stimulus plate may grow, by number of columns (small phones first, then sm and up)
const MATRIX_PLATE_MAX: Record<number, string> = {
  5: 'max-w-[458px] sm:max-w-[538px]',
  3: 'max-w-[282px] sm:max-w-[330px]',
  2: 'max-w-[194px] sm:max-w-[226px]',
};

// --- Matrix Reasoning Cell SVG ---
function MatrixCellSvg({ cell, size = 76, dark = false }: { cell: MatrixCell; size?: number; dark?: boolean }) {
  const ink = dark ? '#f3f4f6' : '#111827';
  const bg = dark ? '#1f2937' : '#ffffff';
  const patId = useId();

  const getFill = (f?: FillStyle) => {
    if (f === 'solid') return ink;
    if (f === 'striped') return `url(#${patId})`;
    return 'none';
  };

  const renderShapePath = (shape: AsymGlyph | SymShape, f: FillStyle, rot: number) => {
    const fillVal = getFill(f);
    return (
      <g transform={`rotate(${rot} 50 50)`}>
        {shape === 'arrow' && (
          <path d="M50 14 L80 46 H62 V84 H38 V46 H20 Z" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
        )}
        {shape === 'l_bracket' && (
          <path d="M24 16 H46 V60 H80 V82 H24 Z" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
        )}
        {shape === 'notched_wedge' && (
          <path d="M18 20 H82 V80 H46 L46 54 L18 54 Z" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
        )}
        {shape === 'corner_frame' && (
          <g>
            <rect x="20" y="20" width="60" height="60" fill={fillVal} stroke={ink} strokeWidth="4" />
            <rect x="20" y="20" width="24" height="24" fill={ink} />
          </g>
        )}
        {shape === 'clock_hand' && (
          <g>
            <circle cx="50" cy="50" r="32" fill={fillVal} stroke={ink} strokeWidth="4" />
            <line x1="50" y1="50" x2="50" y2="20" stroke={f === 'solid' ? bg : ink} strokeWidth="6" strokeLinecap="round" />
            <circle cx="50" cy="20" r="5" fill={f === 'solid' ? bg : ink} />
          </g>
        )}
        {shape === 'flag_vane' && (
          <g>
            <line x1="30" y1="16" x2="30" y2="84" stroke={ink} strokeWidth="5" strokeLinecap="round" />
            <polygon points="30,18 80,34 30,52" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
          </g>
        )}
        {shape === 'circle' && <circle cx="50" cy="50" r="32" fill={fillVal} stroke={ink} strokeWidth="4" />}
        {shape === 'square' && <rect x="20" y="20" width="60" height="60" fill={fillVal} stroke={ink} strokeWidth="4" />}
        {shape === 'triangle' && <polygon points="50,16 84,80 16,80" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />}
        {shape === 'diamond' && <polygon points="50,14 86,50 50,86 14,50" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />}
        {shape === 'hexagon' && <polygon points="50,14 82,32 82,68 50,86 18,68 18,32" fill={fillVal} stroke={ink} strokeWidth="4" strokeLinejoin="round" />}
      </g>
    );
  };

  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="block mx-auto" style={{ maxWidth: '100%', height: 'auto' }}>
      <defs>
        <pattern id={patId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke={ink} strokeWidth="3" />
        </pattern>
      </defs>
      {cell.kind === 'shape' && cell.shape && renderShapePath(cell.shape, cell.fill || 'outline', cell.rotation || 0)}
      {cell.kind === 'boolean_spokes' && (
        <g>
          <circle cx="50" cy="50" r="38" fill="none" stroke={ink} strokeWidth="2.5" opacity="0.28" />
          <circle cx="50" cy="50" r="4" fill={ink} />
          {Array.from({ length: 8 }, (_, i) => {
            if (!((cell.spokesMask || 0) & (1 << i))) return null;
            const ang = (i * 45 - 90) * (Math.PI / 180);
            const x2 = 50 + Math.cos(ang) * 38;
            const y2 = 50 + Math.sin(ang) * 38;
            return <line key={i} x1="50" y1="50" x2={x2} y2={y2} stroke={ink} strokeWidth="4.5" strokeLinecap="round" />;
          })}
        </g>
      )}
      {cell.kind === 'boolean_dots' && (
        <g>
          <rect x="14" y="14" width="72" height="72" fill="none" stroke={ink} strokeWidth="2" opacity="0.25" rx="4" />
          {Array.from({ length: 9 }, (_, i) => {
            const r = Math.floor(i / 3);
            const c = i % 3;
            const cx = 28 + c * 22;
            const cy = 28 + r * 22;
            const on = Boolean((cell.dotsMask || 0) & (1 << i));
            return (
              <circle
                key={i}
                cx={cx}
                cy={cy}
                r={on ? 7 : 2.5}
                fill={on ? ink : 'none'}
                stroke={ink}
                strokeWidth={on ? 0 : 1.5}
                opacity={on ? 1 : 0.25}
              />
            );
          })}
        </g>
      )}
      {cell.kind === 'triple' && cell.outerFrame && cell.innerGlyph && (
        <g>
          {renderShapePath(cell.outerFrame, 'outline', 0)}
          <g transform="translate(50,50) scale(0.46) translate(-50,-50)">
            {renderShapePath(cell.innerGlyph, 'solid', cell.innerRot || 0)}
          </g>
          {Array.from({ length: cell.pipCount || 1 }, (_, i) => (
            <circle key={i} cx={16 + i * 11} cy={12} r="3.6" fill={ink} />
          ))}
        </g>
      )}
    </svg>
  );
}

// --- Figure Weights Shape & Scale SVG ---
function WeightShapeSvg({ id, size = 24 }: { id: WeightShapeId; size?: number }) {
  const s = WEIGHT_SHAPES[id];
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" className="inline-block shrink-0">
      {s.glyph === 'circle' && <circle cx="18" cy="18" r="13" fill={s.color} stroke="#111827" strokeWidth="1.8" />}
      {s.glyph === 'square' && <rect x="6" y="6" width="24" height="24" rx="2" fill={s.color} stroke="#111827" strokeWidth="1.8" />}
      {s.glyph === 'triangle' && <polygon points="18,4 32,30 4,30" fill={s.color} stroke="#111827" strokeWidth="1.8" strokeLinejoin="round" />}
      {s.glyph === 'diamond' && <polygon points="18,3 33,18 18,33 3,18" fill={s.color} stroke="#111827" strokeWidth="1.8" strokeLinejoin="round" />}
      {s.glyph === 'pentagon' && <polygon points="18,3 32,14 27,31 9,31 4,14" fill={s.color} stroke="#111827" strokeWidth="1.8" strokeLinejoin="round" />}
    </svg>
  );
}

function BalanceScaleCard({
  left,
  right,
  isTarget = false,
  dark = false,
}: {
  left: WeightShapeId[];
  right: WeightShapeId[] | null;
  isTarget?: boolean;
  dark?: boolean;
}) {
  const ink = dark ? '#e5e7eb' : '#1f2937';
  const border = dark ? 'border-slate-700 bg-slate-800/70' : 'border-stone-300 bg-white';
  return (
    <div className={`rounded-lg border ${border} p-3 flex flex-col items-center justify-between min-h-[116px]`}>
      <div className="w-full flex items-end justify-between gap-2 px-1" dir="ltr">
        {/* Left Pan */}
        <div className="flex-1 flex flex-col items-center">
          <div className="flex flex-wrap items-center justify-center gap-1 min-h-[30px] pb-1">
            {left.map((id, idx) => <WeightShapeSvg key={idx} id={id} size={22} />)}
          </div>
          <div className="w-full h-1 rounded-full" style={{ backgroundColor: ink }} />
        </div>
        <div className="text-xs font-mono opacity-60 pb-1">=</div>
        {/* Right Pan */}
        <div className="flex-1 flex flex-col items-center">
          <div className="flex flex-wrap items-center justify-center gap-1 min-h-[30px] pb-1">
            {right ? (
              right.map((id, idx) => <WeightShapeSvg key={idx} id={id} size={22} />)
            ) : (
              <span className={`font-mono font-bold text-lg ${isTarget ? 'text-amber-600' : ''}`}>?</span>
            )}
          </div>
          <div className="w-full h-1 rounded-full" style={{ backgroundColor: ink }} />
        </div>
      </div>
      {/* Fulcrum beam */}
      <svg width="160" height="24" viewBox="0 0 160 24" className="mt-0.5">
        <line x1="20" y1="6" x2="140" y2="6" stroke={ink} strokeWidth="2.5" />
        <polygon points="80,6 70,22 90,22" fill={ink} />
      </svg>
    </div>
  );
}

// --- Coding & Symbol Search Glyph SVG ---
function GlyphSvg({
  path,
  size = 26,
  flipX = false,
  rot = 0,
  stroke = 'currentColor',
}: {
  path: string;
  size?: number;
  flipX?: boolean;
  rot?: number;
  stroke?: string;
}) {
  const transform = `translate(18,18) rotate(${rot}) scale(${flipX ? -1 : 1}, 1) translate(-18,-18)`;
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" className="block mx-auto">
      <g transform={transform}>
        <path d={path} fill="none" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

// ============================================================================
// SUBTEST 1: CODING (DIGIT-SYMBOL SUBSTITUTION — 120s)
// ============================================================================

function CodingSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, clearAll } = useSafeTimers();

  const TOTAL_ITEMS = 135;
  const ROW_LEN = 15;
  const DURATION = 120;

  const [started, setStarted] = useState(false);
  const [shufflePad, setShufflePad] = useState(false);
  const [memoryFade, setMemoryFade] = useState(false);
  const [peeking, setPeeking] = useState(false);
  const peekTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (peekTimerRef.current) window.clearTimeout(peekTimerRef.current); }, []);
  const [timeLeft, setTimeLeft] = useState(DURATION);
  const [items, setItems] = useState<number[]>(() => Array.from({ length: TOTAL_ITEMS }, () => randInt(1, 9)));
  const [answers, setAnswers] = useState<(number | null)[]>(() => new Array(TOTAL_ITEMS).fill(null));
  const [cursor, setCursor] = useState(0);
  const [padOrder, setPadOrder] = useState<number[]>([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const [showPrintSheet, setShowPrintSheet] = useState(false);
  // A new digit-to-symbol key every run, so the key cannot simply be memorised between runs.
  const [glyphs, setGlyphs] = useState<string[]>(() => pickCodingKey());

  const trialsRef = useRef<{ correct: boolean; rtMs: number; elapsedSec: number }[]>([]);
  const lastStepRef = useRef<number>(Date.now());
  const startTimeRef = useRef<number>(Date.now());
  const finishedRef = useRef(false);

  const finishSession = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearAll();
    const trials = trialsRef.current;
    const correct = trials.filter((t) => t.correct).length;
    const accuracy = trials.length > 0 ? Math.round((correct / trials.length) * 100) : 0;
    const medianRtMs = computeMedian(trials.map((t) => t.rtMs));
    const fastErrorRate = computeFastErrorRate(trials);
    const buckets: DecayBucket[] = [0, 30, 60, 90].map((start) => {
      const slice = trials.filter((t) => t.elapsedSec >= start && t.elapsedSec < start + 30);
      const c = slice.filter((t) => t.correct).length;
      return {
        bucket: `${start}–${start + 30}s`,
        startSec: start,
        endSec: start + 30,
        attempts: slice.length,
        correct: c,
        accuracy: slice.length > 0 ? Math.round((c / slice.length) * 100) : 0,
      };
    });
    const ss = computeScaledScore('coding', correct, ageBand);
    onComplete({
      id: `cd_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'coding',
      rawScore: correct,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy,
      medianRtMs,
      fastErrorRate,
      decayBuckets: buckets,
      itemsCompleted: trials.length,
    });
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const finishSessionRef = useRef(finishSession);
  finishSessionRef.current = finishSession;

  useEffect(() => {
    if (!started) return;
    startTimeRef.current = Date.now();
    lastStepRef.current = Date.now();
    safeSetInterval(() => {
      const elapsed = (Date.now() - startTimeRef.current) / 1000;
      const rem = Math.max(0, DURATION - elapsed);
      setTimeLeft(rem);
      if (rem <= 0) finishSessionRef.current();
    }, 100);
    return clearAll;
  }, [started, safeSetInterval, clearAll]);

  // Hold Shift to peek during Memory-Key Fade
  useEffect(() => {
    if (!started || !memoryFade) return;
    const onDown = (e: KeyboardEvent) => { if (e.key === 'Shift') setPeeking(true); };
    const onUp = (e: KeyboardEvent) => { if (e.key === 'Shift') setPeeking(false); };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [started, memoryFade]);

  const handleSelectSymbol = useCallback((symDigit: number) => {
    if (!started || finishedRef.current || cursor >= TOTAL_ITEMS) return;
    const now = Date.now();
    const rtMs = now - lastStepRef.current;
    const elapsedSec = (now - startTimeRef.current) / 1000;
    lastStepRef.current = now;
    const expected = items[cursor];
    const correct = symDigit === expected;
    trialsRef.current.push({ correct, rtMs, elapsedSec });

    setAnswers((prev) => {
      const next = [...prev];
      next[cursor] = symDigit;
      return next;
    });

    const nextCursor = cursor + 1;
    setCursor(nextCursor);
    if (shufflePad && nextCursor % ROW_LEN === 0) {
      setPadOrder(shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    }
    if (nextCursor >= TOTAL_ITEMS) {
      finishSession();
    }
  }, [cursor, finishSession, items, shufflePad, started]);

  const keyBlurred = started && memoryFade && (DURATION - timeLeft) >= 15 && !peeking;
  const activeRow = Math.floor(cursor / ROW_LEN);
  const visibleRowStart = Math.max(0, activeRow - 1);
  const visibleRows = [visibleRowStart, visibleRowStart + 1, visibleRowStart + 2].filter((r) => r * ROW_LEN < TOTAL_ITEMS);

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';
  const cellBg = isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300';

  if (showPrintSheet) {
    return (
      <div className="bg-white text-black p-6 rounded-xl border border-stone-300 print-sheet">
        <div className="flex items-center justify-between mb-4 no-print">
          <h3 className="font-semibold text-base">{isFa ? 'برگه چاپی تمرین رمزنگاری (۱۳۵ خانه)' : 'Printable Coding Practice Sheet (135 Boxes)'}</h3>
          <div className="flex gap-2">
            <button onClick={() => { setItems(Array.from({ length: TOTAL_ITEMS }, () => randInt(1, 9))); setGlyphs(pickCodingKey()); }} className="px-3 py-1.5 text-xs border border-stone-300 rounded-md hover:bg-stone-100">
              {isFa ? 'تولید تصادفی جدید' : 'Randomize'}
            </button>
            <button onClick={() => window.print()} className="px-3 py-1.5 text-xs bg-stone-900 text-white rounded-md flex items-center gap-1.5">
              <Printer className="w-3.5 h-3.5" /> {isFa ? 'چاپ برگه' : 'Print Sheet'}
            </button>
            <button onClick={() => setShowPrintSheet(false)} className="px-3 py-1.5 text-xs border border-stone-300 rounded-md">
              {isFa ? 'بازگشت' : 'Back'}
            </button>
          </div>
        </div>
        <div className="text-center mb-3">
          <div className="text-sm font-bold uppercase tracking-wide">{isFa ? 'برگه تمرین رمزنگاری وکسلر — ۱۲۰ ثانیه' : 'WAIS Coding Practice Sheet — 120 Seconds'}</div>
        </div>
        {/* Reference Key */}
        <div className="grid grid-cols-9 border border-black mb-5 max-w-2xl mx-auto" dir="ltr">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
            <div key={d} className="border-r last:border-r-0 border-black text-center">
              <div className="border-b border-black py-1 font-mono font-bold text-sm">{f(d)}</div>
              <div className="py-1.5"><GlyphSvg path={glyphs[d - 1]} size={22} stroke="#000" /></div>
            </div>
          ))}
        </div>
        {/* 9 rows of 15 */}
        <div className="space-y-3" dir="ltr">
          {Array.from({ length: 9 }, (_, r) => (
            <div key={r} className="grid grid-cols-15 border border-black" style={{ gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }}>
              {items.slice(r * 15, (r + 1) * 15).map((d, c) => (
                <div key={c} className="border-r last:border-r-0 border-black text-center">
                  <div className="border-b border-black py-0.5 font-mono text-xs font-semibold">{f(d)}</div>
                  <div className="h-7" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs uppercase tracking-wider opacity-60 font-mono">
            {isFa ? 'خرده‌آزمون سرعت پردازش • ۱۲۰ ثانیه' : 'PROCESSING SPEED • 120 SECONDS'}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.coding.faName : SUBTESTS.coding.enName}</h2>
        </div>
        <div className="flex items-center gap-3">
          {started && !hiddenTimer && (
            <div className={`font-mono text-base font-semibold px-3 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          {started && hiddenTimer && (
            <div className={`text-xs px-2.5 py-1 rounded ${isDarkPlate ? 'bg-amber-900/40 text-amber-200' : 'bg-amber-100 text-amber-900'}`}>
              {isFa ? 'زمان‌سنج مخفی فعال' : 'Hidden Timer Active'}
            </div>
          )}
          <div className="text-xs font-mono opacity-75" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            {f(cursor)} / {f(TOTAL_ITEMS)}
          </div>
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600 hover:bg-slate-800' : 'border-stone-300 hover:bg-stone-100'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {!started ? (
        <div className="space-y-4">
          <p className="text-sm opacity-85 leading-relaxed">
            {isFa
              ? 'با استفاده از کلید بالای صفحه، نماد متناظر با هر عدد را به ترتیب و با بیشترین سرعت و دقت وارد کنید. نمایش چندردیفی به شما اجازه می‌دهد اعداد بعدی را مانند دفترچه کاغذی ببینید.'
              : 'Match each digit in sequence to its geometric symbol using the reference key above. The multi-row sheet lets you visually preview upcoming digits just like the paper WAIS booklet.'}
          </p>
          {mode === 'training' && (
            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <label className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${cellBg}`}>
                <input type="checkbox" checked={shufflePad} onChange={(e) => setShufflePad(e.target.checked)} className="mt-1" />
                <div>
                  <div className="text-sm font-medium">{isFa ? 'برزدن صفحه کلید در هر ردیف' : 'Shuffle Input Pad Every Row'}</div>
                  <div className="text-xs opacity-70">{isFa ? 'ضد حافظه عضلانی: تقویت رمزگذاری دیداری به جای حفظ جای دکمه.' : 'Anti-muscle-memory: forces visual symbol-digit encoding.'}</div>
                </div>
              </label>
              <label className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${cellBg}`}>
                <input type="checkbox" checked={memoryFade} onChange={(e) => setMemoryFade(e.target.checked)} className="mt-1" />
                <div>
                  <div className="text-sm font-medium">{isFa ? 'محو شدن کلید (پس از ۱۵ ثانیه)' : 'Memory-Key Fade (After 15s)'}</div>
                  <div className="text-xs opacity-70">{isFa ? 'کلید بالا پس از ۱۵ ثانیه محو می‌شود؛ برای نگاه لحظه‌ای کلید شیفت را نگه دارید، نشانگر را روی آن ببرید یا روی آن بزنید.' : 'Blurs the key after 15s; hold Shift, hover, or tap the key to peek.'}</div>
                </div>
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={() => setStarted(true)}
              className={`px-5 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 hover:opacity-90 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
            >
              <Play className="w-4 h-4" /> {isFa ? 'شروع آزمون ۱۲۰ ثانیه‌ای' : 'Start 120s Administration'}
            </button>
            <button
              onClick={() => setShowPrintSheet(true)}
              className={`px-4 py-2.5 rounded-lg border text-sm flex items-center gap-2 ${isDarkPlate ? 'border-slate-600 hover:bg-slate-800' : 'border-stone-300 hover:bg-stone-100'}`}
            >
              <Printer className="w-4 h-4" /> {isFa ? 'برگه تمرین چاپی (مداد و کاغذ)' : 'Printable Practice Sheet'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Reference Key */}
          <div
            onPointerEnter={(e) => { if (memoryFade && e.pointerType === 'mouse') setPeeking(true); }}
            onPointerLeave={(e) => { if (memoryFade && e.pointerType === 'mouse') setPeeking(false); }}
            onPointerDown={(e) => {
              if (!memoryFade || e.pointerType === 'mouse') return;
              setPeeking(true);
              if (peekTimerRef.current) window.clearTimeout(peekTimerRef.current);
              peekTimerRef.current = window.setTimeout(() => setPeeking(false), 1500);
            }}
            data-testid="coding-key"
            className="relative"
          >
            <div className="text-[11px] uppercase tracking-wider opacity-60 mb-1 flex justify-between">
              <span>{isFa ? 'کلید مرجع' : 'REFERENCE KEY'}</span>
              {keyBlurred && <span className="text-amber-600">{isFa ? 'برای مشاهده، کلید شیفت را نگه دارید یا روی کلید بزنید' : 'Hold Shift, hover, or tap to peek'}</span>}
            </div>
            <div
              className={`grid grid-cols-9 border rounded-md overflow-hidden transition-all ${isDarkPlate ? 'border-slate-600' : 'border-stone-800'} ${keyBlurred ? 'blur-md opacity-40' : ''}`}
              dir="ltr"
              style={{ unicodeBidi: 'isolate' }}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <div key={d} className={`border-r last:border-r-0 text-center ${isDarkPlate ? 'border-slate-600 bg-slate-800' : 'border-stone-800 bg-white'}`}>
                  <div className={`border-b py-1 font-mono font-bold text-sm ${isDarkPlate ? 'border-slate-600 bg-slate-700/60' : 'border-stone-800 bg-stone-100'}`}>
                    {f(d)}
                  </div>
                  <div className="py-2">
                    <GlyphSvg path={glyphs[d - 1]} size={24} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Multi-Row Response Sheet */}
          <div className="overflow-x-auto pb-1">
          <div className="space-y-2.5 min-w-[540px]" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            {visibleRows.map((rowIdx) => {
              const start = rowIdx * ROW_LEN;
              const slice = items.slice(start, start + ROW_LEN);
              return (
                <div
                  key={rowIdx}
                  className={`grid border rounded overflow-hidden ${isDarkPlate ? 'border-slate-600' : 'border-stone-400'}`}
                  style={{ gridTemplateColumns: `repeat(${ROW_LEN}, minmax(0, 1fr))` }}
                >
                  {slice.map((digit, cIdx) => {
                    const globalIdx = start + cIdx;
                    const isCurrent = globalIdx === cursor;
                    const ans = answers[globalIdx];
                    const isWrong = mode === 'training' && ans !== null && ans !== digit;
                    return (
                      <div
                        key={globalIdx}
                        className={`border-r last:border-r-0 text-center transition-colors ${isDarkPlate ? 'border-slate-700' : 'border-stone-300'} ${
                          isCurrent ? (isDarkPlate ? 'ring-2 ring-inset ring-amber-400 bg-amber-900/30' : 'ring-2 ring-inset ring-stone-900 bg-amber-50') : ''
                        }`}
                      >
                        <div className={`border-b py-0.5 font-mono text-xs font-semibold ${isDarkPlate ? 'border-slate-700' : 'border-stone-300'}`}>
                          {f(digit)}
                        </div>
                        <div className={`h-8 flex items-center justify-center ${isWrong ? (isDarkPlate ? 'bg-red-900/40 text-red-300' : 'bg-red-100 text-red-700') : ''}`}>
                          {ans !== null ? <GlyphSvg path={glyphs[ans - 1]} size={20} /> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          </div>

          {/* Symbol Input Pad */}
          <div>
            <div className="text-[11px] uppercase tracking-wider opacity-60 mb-1.5">
              {isFa ? 'نماد متناظر با خانه فعال را انتخاب کنید' : 'SELECT MATCHING SYMBOL FOR ACTIVE BOX'}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5 sm:gap-2" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
              {padOrder.map((symDigit) => (
                <button
                  key={symDigit}
                  onClick={() => handleSelectSymbol(symDigit)}
                  className={`py-2.5 sm:py-3 rounded-lg border flex items-center justify-center transition-transform active:scale-95 ${
                    isDarkPlate
                      ? 'bg-slate-800 border-slate-600 hover:bg-slate-700 text-slate-100'
                      : 'bg-white border-stone-300 hover:bg-stone-100 text-stone-900 shadow-xs'
                  }`}
                >
                  <GlyphSvg path={glyphs[symDigit - 1]} size={26} />
                </button>
              ))}
            </div>
          </div>

          {adhdCoverage && (
            <div className="text-[11px] opacity-60 text-center">
              {isFa ? 'تله‌متری افت عملکرد ۳۰ ثانیه‌ای در پس‌زمینه ثبت می‌شود.' : '30-second vigilance decay telemetry is recording silently.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 2: SYMBOL SEARCH (MULTI-ROW CLINICAL BOOKLET — 120s)
// ============================================================================

function SymbolSearchSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, clearAll } = useSafeTimers();

  const TOTAL_ROWS = 60;
  const ROWS_PER_PAGE = 8;
  const DURATION = 120;

  const [started, setStarted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(DURATION);
  const [rows] = useState<SymbolSearchRow[]>(() => generateSymbolSearchRows(TOTAL_ROWS));
  const [cursor, setCursor] = useState(0);
  const [responses, setResponses] = useState<(boolean | null)[]>(() => new Array(TOTAL_ROWS).fill(null));

  const trialsRef = useRef<{ correct: boolean; rtMs: number; elapsedSec: number }[]>([]);
  const startTimeRef = useRef<number>(Date.now());
  const lastStepRef = useRef<number>(Date.now());
  const finishedRef = useRef(false);

  const finishSession = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearAll();
    const trials = trialsRef.current;
    const correct = trials.filter((t) => t.correct).length;
    const incorrect = trials.length - correct;
    const netRaw = Math.max(0, correct - incorrect);
    const accuracy = trials.length > 0 ? Math.round((correct / trials.length) * 100) : 0;
    const medianRtMs = computeMedian(trials.map((t) => t.rtMs));
    const fastErrorRate = computeFastErrorRate(trials);
    const buckets: DecayBucket[] = [0, 30, 60, 90].map((start) => {
      const slice = trials.filter((t) => t.elapsedSec >= start && t.elapsedSec < start + 30);
      const c = slice.filter((t) => t.correct).length;
      return {
        bucket: `${start}–${start + 30}s`,
        startSec: start,
        endSec: start + 30,
        attempts: slice.length,
        correct: c,
        accuracy: slice.length > 0 ? Math.round((c / slice.length) * 100) : 0,
      };
    });
    const ss = computeScaledScore('symbol_search', netRaw, ageBand);
    onComplete({
      id: `ss_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'symbol_search',
      rawScore: netRaw,
      maxRaw: TOTAL_ROWS,
      scaledScore: ss,
      accuracy,
      medianRtMs,
      fastErrorRate,
      decayBuckets: buckets,
      itemsCompleted: trials.length,
    });
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const finishSessionRef = useRef(finishSession);
  finishSessionRef.current = finishSession;

  useEffect(() => {
    if (!started) return;
    startTimeRef.current = Date.now();
    lastStepRef.current = Date.now();
    safeSetInterval(() => {
      const rem = Math.max(0, DURATION - (Date.now() - startTimeRef.current) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) finishSessionRef.current();
    }, 100);
    return clearAll;
  }, [started, safeSetInterval, clearAll]);

  const answerRow = useCallback((choiceYes: boolean) => {
    if (!started || finishedRef.current || cursor >= TOTAL_ROWS) return;
    const now = Date.now();
    const rtMs = now - lastStepRef.current;
    const elapsedSec = (now - startTimeRef.current) / 1000;
    lastStepRef.current = now;
    const correct = rows[cursor].hasMatch === choiceYes;
    trialsRef.current.push({ correct, rtMs, elapsedSec });
    setResponses((prev) => {
      const next = [...prev];
      next[cursor] = choiceYes;
      return next;
    });
    const nextIdx = cursor + 1;
    setCursor(nextIdx);
    if (nextIdx >= TOTAL_ROWS) finishSession();
  }, [cursor, finishSession, rows, started]);

  // Strict physical key mapping: ArrowLeft = physical LEFT button (NO), ArrowRight = physical RIGHT button (YES)
  useEffect(() => {
    if (!started) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); answerRow(false); }
      if (e.key === 'ArrowRight') { e.preventDefault(); answerRow(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [started, answerRow]);

  const pageIdx = Math.floor(cursor / ROWS_PER_PAGE);
  const pageStart = pageIdx * ROWS_PER_PAGE;
  const pageRows = rows.slice(pageStart, pageStart + ROWS_PER_PAGE);
  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs uppercase tracking-wider opacity-60 font-mono">
            {isFa ? 'جستجوی نماد • نمره خالص (درست − غلط) • ۱۲۰ ثانیه' : 'SYMBOL SEARCH • NET SCORE (CORRECT − INCORRECT) • 120s'}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.symbol_search.faName : SUBTESTS.symbol_search.enName}</h2>
        </div>
        <div className="flex items-center gap-3">
          {started && !hiddenTimer && (
            <div className={`font-mono text-base font-semibold px-3 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          <div className="text-xs font-mono opacity-75" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            {f(cursor)} / {f(TOTAL_ROWS)}
          </div>
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {!started ? (
        <div className="space-y-4">
          <p className="text-sm opacity-85 leading-relaxed">
            {isFa
              ? 'در هر ردیف بررسی کنید که آیا یکی از ۲ نماد هدف (سمت چپ) دقیقاً با همان جهت و بدون قرینه‌شدن در میان ۵ نماد جستجو وجود دارد یا خیر. از کلیدهای چپ (خیر) و راست (بله) صفحه کلید نیز می‌توانید استفاده کنید.'
              : 'For each row, decide if either of the 2 target symbols appears identically (same orientation, not mirrored) among the 5 search symbols. Use ← for NO (left) and → for YES (right).'}
          </p>
          <button
            onClick={() => setStarted(true)}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
          >
            <Play className="w-4 h-4" /> {isFa ? 'شروع آزمون ۱۲۰ ثانیه‌ای' : 'Start 120s Booklet'}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Multi-row clinical page (dir="ltr" preserves physical left=targets, right=YES/NO alignment) */}
          <div className="space-y-1.5" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            {pageRows.map((row, localIdx) => {
              const globalIdx = pageStart + localIdx;
              const isActive = globalIdx === cursor;
              const resp = responses[globalIdx];
              const isWrong = mode === 'training' && resp !== null && resp !== row.hasMatch;
              return (
                <div
                  key={globalIdx}
                  className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border transition-all ${
                    isActive
                      ? (isDarkPlate ? 'border-amber-400 bg-slate-800 shadow-sm' : 'border-stone-900 bg-white shadow-sm')
                      : (isDarkPlate ? 'border-slate-800 bg-slate-900/50 opacity-55' : 'border-stone-200 bg-stone-50/70 opacity-60')
                  }`}
                >
                  <span className="text-[11px] font-mono w-6 opacity-50">{f(globalIdx + 1)}</span>
                  {/* 2 Targets */}
                  <div className={`flex items-center gap-2 pr-3 border-r-2 ${isDarkPlate ? 'border-slate-500' : 'border-stone-400'}`}>
                    {row.targets.map((g, i) => (
                      <div key={i} className="w-8 h-8 flex items-center justify-center">
                        <GlyphSvg path={g.path} flipX={g.flipX} rot={g.rot} size={24} />
                      </div>
                    ))}
                  </div>
                  {/* 5 Search Glyphs */}
                  <div className="flex-1 flex items-center justify-around gap-1">
                    {row.search.map((g, i) => (
                      <div key={i} className="w-8 h-8 flex items-center justify-center">
                        <GlyphSvg path={g.path} flipX={g.flipX} rot={g.rot} size={24} />
                      </div>
                    ))}
                  </div>
                  {/* Row Status */}
                  <div className="w-16 text-right text-xs font-mono">
                    {resp !== null ? (
                      <span className={isWrong ? 'text-red-600 font-bold' : 'opacity-70'}>
                        {resp ? (isFa ? 'بله' : 'YES') : (isFa ? 'خیر' : 'NO')}
                      </span>
                    ) : isActive ? (
                      <span className="text-amber-600 font-bold">◀</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Physical Left = NO (←), Physical Right = YES (→) — Zero RTL inversion */}
          <div className="grid grid-cols-2 gap-3 pt-1" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            <button
              onClick={() => answerRow(false)}
              className={`py-3.5 rounded-xl border-2 font-semibold text-sm flex items-center justify-center gap-2 transition-transform active:scale-98 ${
                isDarkPlate
                  ? 'border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100'
                  : 'border-stone-800 bg-white hover:bg-stone-100 text-stone-900'
              }`}
            >
              <span className={`font-mono text-xs px-1.5 py-0.5 rounded ${isDarkPlate ? 'bg-slate-700' : 'bg-stone-200'}`}>←</span>
              <span>{isFa ? 'خیر' : 'NO'}</span>
            </button>
            <button
              onClick={() => answerRow(true)}
              className={`py-3.5 rounded-xl border-2 font-semibold text-sm flex items-center justify-center gap-2 transition-transform active:scale-98 ${
                isDarkPlate
                  ? 'border-emerald-500 bg-emerald-900/40 hover:bg-emerald-900/60 text-emerald-100'
                  : 'border-stone-900 bg-stone-900 hover:bg-stone-800 text-white'
              }`}
            >
              <span>{isFa ? 'بله' : 'YES'}</span>
              <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-white/20">→</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 3: BLOCK DESIGN (KOHS CUBES + 45° DIAMOND + TIME BONUSES)
// ============================================================================

function BlockDesignSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, clearAll } = useSafeTimers();

  // Practice: fresh plates every run. Exam Sim: the fixed benchmark plates, so levels stay comparable between runs.
  const [plates] = useState<BlockDesignItem[]>(() => (mode === 'exam' ? BLOCK_DESIGN_BANK : generateBlockDesignSet()));
  const [itemIdx, setItemIdx] = useState(0);
  const item = plates[itemIdx];
  const [board, setBoard] = useState<KohsFace[]>(() => new Array(item.size * item.size).fill('W'));
  const [selectedFace, setSelectedFace] = useState<KohsFace>('R');
  const [showGridLines, setShowGridLines] = useState(false); // Training aid
  const [tiltWorkspace, setTiltWorkspace] = useState(false);
  const [timeLeft, setTimeLeft] = useState(item.timeLimitSec);
  const [feedback, setFeedback] = useState<{ pts: number; elapsed: number; correct: boolean } | null>(null);

  const scoreRef = useRef(0);
  const streakZeroRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const itemStartRef = useRef<number>(Date.now());
  const maxRawPossible = plates.reduce((a, b) => a + b.maxPoints, 0);

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const ss = computeScaledScore('block_design', scoreRef.current, ageBand, maxRawPossible);
    onComplete({
      id: `bd_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'block_design',
      rawScore: scoreRef.current,
      maxRaw: maxRawPossible,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      discontinued,
      itemsCompleted: trials.length,
    });
  }, [ageBand, clearAll, edition, maxRawPossible, mode, onComplete]);

  const loadItem = useCallback((nextIdx: number) => {
    if (nextIdx >= plates.length) {
      finishSubtest(false);
      return;
    }
    const next = plates[nextIdx];
    setItemIdx(nextIdx);
    setBoard(new Array(next.size * next.size).fill('W'));
    setTimeLeft(next.timeLimitSec);
    setFeedback(null);
    itemStartRef.current = Date.now();
  }, [finishSubtest, plates]);

  const submitBoard = useCallback((timedOut = false) => {
    if (feedback) return;
    const elapsedSec = (Date.now() - itemStartRef.current) / 1000;
    const matches = !timedOut && board.every((v, i) => v === item.target[i]);
    const pts = matches ? scoreBlockDesignTime(item.size, elapsedSec, item.timeLimitSec) : 0;
    scoreRef.current += pts;
    trialsRef.current.push({ correct: matches, rtMs: Math.round(elapsedSec * 1000) });

    if (pts === 0) streakZeroRef.current += 1;
    else streakZeroRef.current = 0;

    if (mode === 'exam') {
      // WAIS Block Design discontinue rule: 2 consecutive 0-point items
      if (streakZeroRef.current >= 2) {
        finishSubtest(true);
      } else {
        loadItem(itemIdx + 1);
      }
    } else {
      setFeedback({ pts, elapsed: Math.round(elapsedSec), correct: matches });
    }
  }, [board, feedback, finishSubtest, item, itemIdx, loadItem, mode]);

  const submitBoardRef = useRef(submitBoard);
  submitBoardRef.current = submitBoard;

  useEffect(() => {
    itemStartRef.current = Date.now();
  }, [itemIdx]);

  useEffect(() => {
    if (feedback) return;
    safeSetInterval(() => {
      const rem = Math.max(0, item.timeLimitSec - (Date.now() - itemStartRef.current) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) submitBoardRef.current(true);
    }, 150);
    return clearAll;
  }, [itemIdx, feedback, item.timeLimitSec, safeSetInterval, clearAll]);

  // Enter submits in Exam Mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !feedback) {
        e.preventDefault();
        submitBoard(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [feedback, submitBoard]);

  const handleCellClick = (idx: number) => {
    if (feedback) return;
    setBoard((prev) => {
      const next = [...prev];
      if (next[idx] === selectedFace) {
        const curPos = KOHS_FACES.indexOf(next[idx]);
        next[idx] = KOHS_FACES[(curPos + 1) % KOHS_FACES.length];
      } else {
        next[idx] = selectedFace;
      }
      return next;
    });
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';
  const tilePx = item.size === 2 ? 72 : 54;

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `آیتم ${f(itemIdx + 1)} از ${f(plates.length)} • ${item.titleFa}` : `Item ${f(itemIdx + 1)} / ${f(plates.length)} • ${item.titleEn}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.block_design.faName : SUBTESTS.block_design.enName}</h2>
        </div>
        <div className="flex items-center gap-2.5">
          {mode === 'training' && (
            <>
              <button
                onClick={() => setShowGridLines((v) => !v)}
                className={`px-2.5 py-1 text-xs rounded border ${showGridLines ? (isDarkPlate ? 'bg-amber-600 text-white border-amber-600' : 'bg-stone-900 text-white border-stone-900') : (isDarkPlate ? 'border-slate-600' : 'border-stone-300')}`}
              >
                {isFa ? (showGridLines ? 'خطوط شبکه: روشن' : 'خطوط شبکه: خاموش') : (showGridLines ? 'Grid Lines: ON' : 'Grid Lines: OFF')}
              </button>
              {item.tilted45 && (
                <button
                  onClick={() => setTiltWorkspace((v) => !v)}
                  className={`px-2.5 py-1 text-xs rounded border ${tiltWorkspace ? (isDarkPlate ? 'bg-amber-600 text-white border-amber-600' : 'bg-stone-900 text-white border-stone-900') : (isDarkPlate ? 'border-slate-600' : 'border-stone-300')}`}
                >
                  {isFa ? (tiltWorkspace ? `میز کار ${f(45)}°: روشن` : `میز کار ${f(45)}°: صاف`) : (tiltWorkspace ? 'Tilt Workspace: 45°' : 'Workspace: Upright')}
                </button>
              )}
            </>
          )}
          {!hiddenTimer && (
            <div className={`font-mono text-sm font-semibold px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6 items-center">
        {/* Target Stimulus Plate */}
        <div className="flex flex-col items-center">
          <div className="text-xs uppercase tracking-wider opacity-60 mb-3">
            {isFa ? 'صفحه محرک (الگوی هدف)' : 'STIMULUS PLATE (TARGET)'}
            {item.tilted45 && <span className="ms-2 text-amber-600 font-semibold">{f(45)}°</span>}
          </div>
          <div className={`p-8 rounded-xl border flex items-center justify-center ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
            <div
              className="grid border-2 border-stone-900 overflow-hidden transition-transform"
              style={{
                gridTemplateColumns: `repeat(${item.size}, ${tilePx}px)`,
                transform: item.tilted45 ? 'rotate(45deg) scale(0.78)' : undefined,
              }}
              dir="ltr"
            >
              {item.target.map((face, i) => (
                <div key={i} className={showGridLines ? 'ring-1 ring-inset ring-black/35' : ''}>
                  <KohsCubeSvg face={face} size={tilePx} showBevel={false} />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Interactive Kohs Workspace */}
        <div className="flex flex-col items-center">
          <div className="text-xs uppercase tracking-wider opacity-60 mb-3">
            {isFa ? 'میز کار مکعب‌ها (برای چرخش کلیک کنید)' : 'KOHS WORKSPACE (CLICK CUBES TO PAINT / CYCLE)'}
          </div>
          <div className={`p-6 rounded-xl border flex items-center justify-center ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-stone-100 border-stone-300'}`}>
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `repeat(${item.size}, ${tilePx}px)`,
                transform: item.tilted45 && tiltWorkspace ? 'rotate(45deg) scale(0.78)' : undefined,
              }}
              dir="ltr"
            >
              {board.map((face, i) => (
                <button
                  key={i}
                  onClick={() => handleCellClick(i)}
                  className="focus:outline-none hover:brightness-95 transition-transform active:scale-95"
                >
                  <KohsCubeSvg face={face} size={tilePx} showBevel />
                </button>
              ))}
            </div>
          </div>

          {/* 6-Face Kohs Palette */}
          <div className="flex items-center gap-2 mt-4" dir="ltr">
            {KOHS_FACES.map((face) => (
              <button
                key={face}
                onClick={() => setSelectedFace(face)}
                className={`p-1 rounded-md border-2 transition-all ${
                  selectedFace === face ? 'border-amber-500 scale-110 shadow-sm' : (isDarkPlate ? 'border-slate-600 opacity-75 hover:opacity-100' : 'border-stone-300 opacity-75 hover:opacity-100')
                }`}
              >
                <KohsCubeSvg face={face} size={32} showBevel />
              </button>
            ))}
          </div>

          <div className="mt-4 flex items-center gap-3">
            {!feedback ? (
              <button
                onClick={() => submitBoard(false)}
                className={`px-6 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
              >
                <Check className="w-4 h-4" /> {isFa ? 'ثبت و پایان (اینتر)' : 'Done / Submit (Enter)'}
              </button>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <div className={`text-sm font-semibold ${feedback.correct ? 'text-emerald-600' : 'text-red-600'}`}>
                  {feedback.correct
                    ? (isFa ? `درست! امتیاز سرعت: ${f(feedback.pts)} از ${f(item.maxPoints)} (${f(feedback.elapsed)} ثانیه)` : `Correct! Time-Bonus Score: ${f(feedback.pts)} / ${f(item.maxPoints)} (${f(feedback.elapsed)}s)`)
                    : (isFa ? 'الگو با صفحه محرک یکسان نبود (۰ امتیاز).' : 'Design did not match the stimulus plate (0 pts).')}
                </div>
                <button
                  onClick={() => loadItem(itemIdx + 1)}
                  className={`px-5 py-2 rounded-lg text-sm font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
                >
                  {isFa ? 'آیتم بعدی' : 'Next Plate'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SUBTEST 4: VISUAL PUZZLES (EXACT ATOMIC TRIANGLE-DISSECTION — 30s)
// ============================================================================

function VisualPuzzlesSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage, impulseBrake } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, clearAll } = useSafeTimers();

  const TOTAL_ITEMS = 12;
  const TIME_LIMIT = 30;
  const getTier = (idx: number): 1 | 2 | 3 => (idx < 4 ? 1 : idx < 8 ? 2 : 3);

  const [itemIdx, setItemIdx] = useState(0);
  const [puzzle, setPuzzle] = useState<VisualPuzzleItem>(() => generateVisualPuzzle(1));
  const [selected, setSelected] = useState<number[]>([]);
  const [timeLeft, setTimeLeft] = useState(TIME_LIMIT);
  const lockedRef = useRef(false);
  const stagedRef = useRef<number[] | null>(null); // the 3 pieces waiting behind Pause & Check (if any)
  const reviewRef = useRef<ReviewItem[]>([]);
  const [feedback, setFeedback] = useState<{ correct: boolean } | null>(null);

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const ss = computeScaledScore('visual_puzzles', scoreRef.current, ageBand, TOTAL_ITEMS);
    onComplete({
      id: `vp_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'visual_puzzles',
      rawScore: scoreRef.current,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      discontinued,
      itemsCompleted: trials.length,
    }, reviewRef.current);
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const advance = useCallback((nextIdx: number) => {
    if (nextIdx >= TOTAL_ITEMS) {
      finishSubtest(false);
      return;
    }
    setItemIdx(nextIdx);
    setPuzzle(generateVisualPuzzle(getTier(nextIdx)));
    setSelected([]);
    setFeedback(null);
    lockedRef.current = false;
    setTimeLeft(TIME_LIMIT);
    startRef.current = Date.now();
  }, [finishSubtest]);

  const evaluate = useCallback((picks: number[], timedOut = false) => {
    if (feedback) return;
    const rtMs = Date.now() - startRef.current;
    const sorted = [...picks].sort((a, b) => a - b);
    const correct = !timedOut && sorted.length === 3 &&
      sorted[0] === puzzle.solutionIndices[0] &&
      sorted[1] === puzzle.solutionIndices[1] &&
      sorted[2] === puzzle.solutionIndices[2];

    if (correct) {
      scoreRef.current += 1;
      zeroStreakRef.current = 0;
    } else {
      zeroStreakRef.current += 1;
    }
    trialsRef.current.push({ correct, rtMs });

    if (mode === 'exam') {
      if (!correct) reviewRef.current.push({ kind: 'vp', n: itemIdx + 1, puzzle, picks: sorted, timedOut });
      if (zeroStreakRef.current >= 3) finishSubtest(true);
      else advance(itemIdx + 1);
    } else {
      setFeedback({ correct });
    }
  }, [advance, feedback, finishSubtest, itemIdx, mode, puzzle]);

  useEffect(() => {
    if (feedback) return;
    startRef.current = Date.now();
    safeSetInterval(() => {
      const rem = Math.max(0, TIME_LIMIT - (Date.now() - startRef.current) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) {
        // A pick that was already made in time still counts, even if it was waiting behind Pause & Check.
        const staged = stagedRef.current;
        if (staged && staged.length === 3) { lockedRef.current = true; evaluate(staged, false); }
        else evaluate([], true);
      }
    }, 150);
    return clearAll;
  }, [itemIdx, feedback, safeSetInterval, clearAll, evaluate]);

  // Pause & Check: with the aid on, the third piece does not mark the answer; you lock it in after a short look and can swap pieces first.
  const braking = adhdCoverage && impulseBrake && mode === 'training';
  const checkReady = useCheckGate(braking, selected.length === 3 ? selected.join(',') : null);
  stagedRef.current = braking && !feedback && selected.length === 3 ? selected : null;

  const toggleOption = useCallback((idx: number) => {
    if (feedback) return;
    const next = selected.includes(idx) ? selected.filter((x) => x !== idx) : [...selected, idx];
    if (next.length > 3) return;
    setSelected(next);
    if (next.length === 3 && !braking) evaluate(next, false);
  }, [braking, evaluate, feedback, selected]);

  const lockIn = useCallback(() => {
    if (!braking || feedback || selected.length !== 3 || !checkReady || lockedRef.current) return;
    lockedRef.current = true;
    evaluate(selected, false);
  }, [braking, checkReady, evaluate, feedback, selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (feedback) return;
      if (e.key === 'Enter' && braking) { e.preventDefault(); lockIn(); return; }
      const d = normalizeToAsciiDigits(e.key);
      if (/^[1-6]$/.test(d)) {
        e.preventDefault();
        toggleOption(Number(d) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [feedback, braking, lockIn, toggleOption]);

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `آیتم ${f(itemIdx + 1)} از ${f(TOTAL_ITEMS)} • ${puzzle.silhouetteNameFa}` : `Item ${f(itemIdx + 1)} / ${f(TOTAL_ITEMS)} • ${puzzle.silhouetteNameEn}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.visual_puzzles.faName : SUBTESTS.visual_puzzles.enName}</h2>
        </div>
        <div className="flex items-center gap-3">
          {!hiddenTimer && (
            <div className={`font-mono text-sm font-semibold px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {/* Target Silhouette */}
      <div className="flex flex-col items-center mb-5">
        <div className="text-xs opacity-65 mb-2">
          {isFa ? '۳ قطعه را انتخاب کنید که بدون هم‌پوشانی این شکل هندسی را می‌سازند (چرخش مجاز است):' : 'Select the exact 3 pieces that assemble this geometric silhouette (rotation allowed):'}
        </div>
        <div className={`p-4 rounded-xl border ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
          <TriangleLatticeSvg
            coords={puzzle.targetCoords}
            gridN={puzzle.gridN}
            size={148}
            fill={isDarkPlate ? '#e2e8f0' : '#1e293b'}
            stroke={isDarkPlate ? '#0f172a' : '#ffffff'}
          />
        </div>
      </div>

      {/* 2x3 Option Plate */}
      <div className="grid grid-cols-3 gap-3 max-w-xl mx-auto" dir="ltr">
        {puzzle.options.map((opt, idx) => {
          const isSel = selected.includes(idx);
          const isSol = puzzle.solutionIndices.includes(idx);
          let ring = isDarkPlate ? 'border-slate-700 bg-slate-800 hover:border-slate-500' : 'border-stone-300 bg-white hover:border-stone-500';
          if (feedback) {
            if (isSol) ring = isDarkPlate ? 'border-emerald-500 bg-emerald-900/30 ring-2 ring-emerald-500' : 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500';
            else if (isSel) ring = isDarkPlate ? 'border-red-500 bg-red-900/30' : 'border-red-500 bg-red-50';
          } else if (isSel) {
            ring = isDarkPlate ? 'border-amber-500 bg-amber-900/30 ring-2 ring-amber-500' : 'border-amber-600 bg-amber-50 ring-2 ring-amber-500';
          }
          return (
            <button
              key={idx}
              onClick={() => toggleOption(idx)}
              className={`relative p-3 rounded-lg border transition-all flex flex-col items-center ${ring}`}
            >
              <span className="absolute top-1.5 left-2 text-xs font-mono font-bold opacity-60">{f(idx + 1)}</span>
              <TriangleLatticeSvg
                coords={opt.coords}
                gridN={opt.gridN}
                size={88}
                fill={isDarkPlate ? '#cbd5e1' : '#334155'}
                centerInBox
              />
            </button>
          );
        })}
      </div>

      {braking && selected.length === 3 && !feedback && (
        <CheckBar
          isFa={isFa}
          ready={checkReady}
          onLock={lockIn}
          summary={isFa ? `قطعه‌های شما: ${[...selected].sort((a, b) => a - b).map((i) => f(i + 1)).join('، ')}. یک بار دیگر بررسی کنید یا برای عوض کردن یکی را دوباره بزنید.` : `Your pieces: ${[...selected].sort((a, b) => a - b).map((i) => i + 1).join(', ')}. Check once more, or tap one to swap it.`}
        />
      )}

      {feedback && (
        <div className={`mt-5 p-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
          <div className="text-sm">
            <span className={`font-semibold ${feedback.correct ? 'text-emerald-600' : 'text-red-600'}`}>
              {feedback.correct ? (isFa ? 'درست!' : 'Correct!') : (isFa ? 'ترکیب نادرست.' : 'Incorrect Combination.')}
            </span>{' '}
            <span className="opacity-80">
              {isFa
                ? `پاسخ یکتا: قطعات ${puzzle.solutionIndices.map((x) => f(x + 1)).join('، ')}`
                : `Unique exact-cover solution: Pieces ${puzzle.solutionIndices.map((x) => f(x + 1)).join(', ')}`}
            </span>
          </div>
          <button onClick={() => advance(itemIdx + 1)} className={`px-4 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
            {isFa ? 'آیتم بعدی' : 'Next Item'}
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 5: MATRIX REASONING (4-TIER ASYMMETRIC-SAFE STIMULUS PLATES)
// ============================================================================

function MatrixReasoningSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage, impulseBrake } = settings;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { clearAll } = useSafeTimers();

  const TOTAL_ITEMS = 12;
  const getTier = (idx: number): 1 | 2 | 3 | 4 => (idx < 3 ? 1 : idx < 6 ? 2 : idx < 9 ? 3 : 4);

  const [itemIdx, setItemIdx] = useState(0);
  const [item, setItem] = useState<MatrixItem>(() => generateMatrixItem(1));
  const [picked, setPicked] = useState<number | null>(null);
  const [pendingBrake, setPendingBrake] = useState<number | null>(null);
  const lockedRef = useRef(false);
  const reviewRef = useRef<ReviewItem[]>([]);

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const ss = computeScaledScore('matrix_reasoning', scoreRef.current, ageBand, TOTAL_ITEMS);
    onComplete({
      id: `mr_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'matrix_reasoning',
      rawScore: scoreRef.current,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      discontinued,
      itemsCompleted: trials.length,
    }, reviewRef.current);
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const advance = useCallback((nextIdx: number) => {
    if (nextIdx >= TOTAL_ITEMS) {
      finishSubtest(false);
      return;
    }
    setItemIdx(nextIdx);
    setItem(generateMatrixItem(getTier(nextIdx)));
    setPicked(null);
    setPendingBrake(null);
    lockedRef.current = false;
    startRef.current = Date.now();
  }, [finishSubtest]);

  const commitOption = useCallback((optIdx: number) => {
    if (picked !== null) return;
    const rtMs = Date.now() - startRef.current;
    const correct = optIdx === item.correctIndex;
    if (correct) {
      scoreRef.current += 1;
      zeroStreakRef.current = 0;
    } else {
      zeroStreakRef.current += 1;
    }
    trialsRef.current.push({ correct, rtMs });

    if (mode === 'exam') {
      if (!correct) reviewRef.current.push({ kind: 'mr', n: itemIdx + 1, item, picked: optIdx });
      if (zeroStreakRef.current >= 3) finishSubtest(true);
      else advance(itemIdx + 1);
    } else {
      setPicked(optIdx);
    }
  }, [advance, finishSubtest, item, itemIdx, mode, picked]);

  // Pause & Check: with the aid on, a tap only marks your pick; you lock it in after a short look.
  const braking = adhdCoverage && impulseBrake && mode === 'training';
  const checkReady = useCheckGate(braking, pendingBrake);

  const handleOptionClick = useCallback((optIdx: number) => {
    if (picked !== null) return;
    if (braking) setPendingBrake(optIdx);
    else commitOption(optIdx);
  }, [braking, commitOption, picked]);

  const lockIn = useCallback(() => {
    if (pendingBrake === null || !checkReady || lockedRef.current) return;
    lockedRef.current = true;
    const o = pendingBrake;
    setPendingBrake(null);
    commitOption(o);
  }, [checkReady, commitOption, pendingBrake]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (picked !== null) return;
      if (e.key === 'Enter' && braking) { e.preventDefault(); lockIn(); return; }
      const d = normalizeToAsciiDigits(e.key);
      if (/^[1-5]$/.test(d)) {
        e.preventDefault();
        handleOptionClick(Number(d) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, braking, lockIn, handleOptionClick]);

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';
  const gridCols = item.layout === '1x5' ? 5 : item.layout === '2x2' ? 2 : 3;

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `آیتم ${f(itemIdx + 1)} از ${f(TOTAL_ITEMS)} • دشواری ${f(item.tier)}` : `Item ${f(itemIdx + 1)} / ${f(TOTAL_ITEMS)} • Difficulty ${f(item.tier)}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.matrix_reasoning.faName : SUBTESTS.matrix_reasoning.enName}</h2>
        </div>
        <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
          {isFa ? 'خروج' : 'Exit'}
        </button>
      </div>

      {/* Stimulus Matrix Grid */}
      <div className="flex justify-center mb-6" dir="ltr">
        <div
          className={`grid gap-2 p-3 rounded-xl border w-full ${MATRIX_PLATE_MAX[gridCols] ?? ''} ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}
          style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
        >
          {item.cells.map((cell, idx) => (
            <div
              key={idx}
              className={`w-full aspect-square min-w-0 rounded-lg border flex items-center justify-center ${
                cell === null
                  ? (isDarkPlate ? 'border-2 border-dashed border-amber-500 bg-amber-900/20' : 'border-2 border-dashed border-amber-500 bg-amber-50/40')
                  : (isDarkPlate ? 'border-slate-700 bg-slate-900' : 'border-stone-200 bg-[#faf9f6]')
              }`}
            >
              {cell ? (
                <MatrixCellSvg cell={cell} size={74} dark={isDarkPlate} />
              ) : (
                <span className="font-mono text-2xl font-bold text-amber-600">?</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Horizontal 5-Option Strip */}
      <div className="grid grid-cols-5 gap-1.5 sm:gap-3 max-w-2xl mx-auto" dir="ltr">
        {item.options.map((opt, idx) => {
          let cls = isDarkPlate ? 'border-slate-700 bg-slate-800 hover:border-slate-500' : 'border-stone-300 bg-white hover:border-stone-600';
          if (pendingBrake === idx) cls = 'border-amber-500 ring-2 ring-amber-400';
          if (picked !== null) {
            if (idx === item.correctIndex) cls = isDarkPlate ? 'border-emerald-500 ring-2 ring-emerald-500 bg-emerald-900/30' : 'border-emerald-600 ring-2 ring-emerald-500 bg-emerald-50';
            else if (idx === picked) cls = isDarkPlate ? 'border-red-500 bg-red-900/30' : 'border-red-500 bg-red-50';
          }
          return (
            <button
              key={idx}
              onClick={() => handleOptionClick(idx)}
              className={`p-1 sm:p-2 min-w-0 rounded-lg border flex flex-col items-center gap-1 transition-all ${cls}`}
            >
              <span className="text-xs font-mono font-bold opacity-60">{f(idx + 1)}</span>
              <MatrixCellSvg cell={opt} size={62} dark={isDarkPlate} />
            </button>
          );
        })}
      </div>

      {braking && pendingBrake !== null && picked === null && (
        <CheckBar
          isFa={isFa}
          ready={checkReady}
          onLock={lockIn}
          summary={isFa ? `انتخاب شما: گزینه ${f(pendingBrake + 1)}. یک بار دیگر نگاه کنید؛ می‌توانید گزینه دیگری را بزنید.` : `Your pick: option ${pendingBrake + 1}. Look once more; you can tap a different option.`}
        />
      )}

      {picked !== null && (
        <div className={`mt-5 p-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
          <div className="text-sm space-y-1 max-w-xl">
            <div className={`font-semibold ${picked === item.correctIndex ? 'text-emerald-600' : 'text-red-600'}`}>
              {picked === item.correctIndex ? (isFa ? 'پاسخ درست!' : 'Correct!') : (isFa ? `پاسخ نادرست (گزینه درست: ${f(item.correctIndex + 1)})` : `Incorrect (Correct option: ${f(item.correctIndex + 1)})`)}
            </div>
            <div className="text-xs opacity-80">{isFa ? item.ruleFa : item.ruleEn}</div>
          </div>
          <button onClick={() => advance(itemIdx + 1)} className={`px-4 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
            {isFa ? 'آیتم بعدی' : 'Next Plate'}
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 6: FIGURE WEIGHTS (EXACT RATIONAL RREF LINEAR-SYSTEM ENGINE)
// ============================================================================

function FigureWeightsSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage, impulseBrake } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, clearAll } = useSafeTimers();

  const TOTAL_ITEMS = 12;
  const getTier = (idx: number): 1 | 2 | 3 => (idx < 4 ? 1 : idx < 8 ? 2 : 3);

  const [itemIdx, setItemIdx] = useState(0);
  const [item, setItem] = useState<FigureWeightItem>(() => generateFigureWeightItem(1));
  const [timeLeft, setTimeLeft] = useState(item.timeLimitSec);
  const [picked, setPicked] = useState<number | null>(null);
  const [pendingBrake, setPendingBrake] = useState<number | null>(null);
  const lockedRef = useRef(false);
  const stagedRef = useRef<number | null>(null); // the option waiting behind Pause & Check (if any)
  const reviewRef = useRef<ReviewItem[]>([]);

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const ss = computeScaledScore('figure_weights', scoreRef.current, ageBand, TOTAL_ITEMS);
    onComplete({
      id: `fw_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'figure_weights',
      rawScore: scoreRef.current,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      discontinued,
      itemsCompleted: trials.length,
    }, reviewRef.current);
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const advance = useCallback((nextIdx: number) => {
    if (nextIdx >= TOTAL_ITEMS) {
      finishSubtest(false);
      return;
    }
    const nextItem = generateFigureWeightItem(getTier(nextIdx));
    setItemIdx(nextIdx);
    setItem(nextItem);
    setTimeLeft(nextItem.timeLimitSec);
    setPicked(null);
    setPendingBrake(null);
    lockedRef.current = false;
    startRef.current = Date.now();
  }, [finishSubtest]);

  const commit = useCallback((optIdx: number, timedOut = false) => {
    if (picked !== null) return;
    const rtMs = Date.now() - startRef.current;
    const correct = !timedOut && optIdx === item.correctIndex;
    if (correct) {
      scoreRef.current += 1;
      zeroStreakRef.current = 0;
    } else {
      zeroStreakRef.current += 1;
    }
    trialsRef.current.push({ correct, rtMs });
    if (mode === 'exam') {
      if (!correct) reviewRef.current.push({ kind: 'fw', n: itemIdx + 1, item, picked: timedOut ? -1 : optIdx, timedOut });
      if (zeroStreakRef.current >= 3) finishSubtest(true);
      else advance(itemIdx + 1);
    } else {
      setPicked(timedOut ? -1 : optIdx);
    }
  }, [advance, finishSubtest, item, itemIdx, mode, picked]);

  useEffect(() => {
    if (picked !== null) return;
    startRef.current = Date.now();
    safeSetInterval(() => {
      const rem = Math.max(0, item.timeLimitSec - (Date.now() - startRef.current) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) {
        // A pick that was already made in time still counts, even if it was waiting behind Pause & Check.
        const staged = stagedRef.current;
        if (staged !== null) { lockedRef.current = true; setPendingBrake(null); commit(staged, false); }
        else commit(-1, true);
      }
    }, 150);
    return clearAll;
  }, [itemIdx, picked, item.timeLimitSec, safeSetInterval, clearAll, commit]);

  // Pause & Check: with the aid on, a tap only marks your pick; you lock it in after a short look (the clock keeps running).
  const braking = adhdCoverage && impulseBrake && mode === 'training';
  const checkReady = useCheckGate(braking, pendingBrake);
  stagedRef.current = braking && picked === null ? pendingBrake : null;

  const handleOption = useCallback((idx: number) => {
    if (picked !== null) return;
    if (braking) setPendingBrake(idx);
    else commit(idx, false);
  }, [braking, commit, picked]);

  const lockIn = useCallback(() => {
    if (pendingBrake === null || !checkReady || lockedRef.current) return;
    lockedRef.current = true;
    const o = pendingBrake;
    setPendingBrake(null);
    commit(o, false);
  }, [checkReady, commit, pendingBrake]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (picked !== null) return;
      if (e.key === 'Enter' && braking) { e.preventDefault(); lockIn(); return; }
      const d = normalizeToAsciiDigits(e.key);
      if (/^[1-5]$/.test(d)) {
        e.preventDefault();
        handleOption(Number(d) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, braking, lockIn, handleOption]);

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `آیتم ${f(itemIdx + 1)} از ${f(TOTAL_ITEMS)} • دشواری ${f(item.tier)} (${f(item.timeLimitSec)} ثانیه)` : `Item ${f(itemIdx + 1)} / ${f(TOTAL_ITEMS)} • Difficulty ${f(item.tier)} (${f(item.timeLimitSec)}s)`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.figure_weights.faName : SUBTESTS.figure_weights.enName}</h2>
        </div>
        <div className="flex items-center gap-3">
          {!hiddenTimer && (
            <div className={`font-mono text-sm font-semibold px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {/* Given Scales + Target Scale */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {item.scales.map((sc, i) => (
          <BalanceScaleCard key={i} left={sc.left} right={sc.right} dark={isDarkPlate} />
        ))}
        <BalanceScaleCard left={item.targetLeft} right={null} isTarget dark={isDarkPlate} />
      </div>

      {/* 5 Options Strip */}
      <div className="grid grid-cols-5 gap-2 sm:gap-3" dir="ltr">
        {item.options.map((pan, idx) => {
          let cls = isDarkPlate ? 'border-slate-700 bg-slate-800 hover:border-slate-500' : 'border-stone-300 bg-white hover:border-stone-600';
          if (pendingBrake === idx) cls = 'border-amber-500 ring-2 ring-amber-400';
          if (picked !== null) {
            if (idx === item.correctIndex) cls = isDarkPlate ? 'border-emerald-500 ring-2 ring-emerald-500 bg-emerald-900/30' : 'border-emerald-600 ring-2 ring-emerald-500 bg-emerald-50';
            else if (idx === picked) cls = isDarkPlate ? 'border-red-500 bg-red-900/30' : 'border-red-500 bg-red-50';
          }
          return (
            <button
              key={idx}
              onClick={() => handleOption(idx)}
              className={`p-2.5 rounded-lg border flex flex-col items-center justify-between min-h-[76px] transition-all ${cls}`}
            >
              <span className="text-xs font-mono font-bold opacity-60">{f(idx + 1)}</span>
              <div className="flex flex-wrap items-center justify-center gap-1 mt-1">
                {pan.map((id, j) => <WeightShapeSvg key={j} id={id} size={22} />)}
              </div>
            </button>
          );
        })}
      </div>

      {braking && pendingBrake !== null && picked === null && (
        <CheckBar
          isFa={isFa}
          ready={checkReady}
          onLock={lockIn}
          summary={isFa ? `انتخاب شما: گزینه ${f(pendingBrake + 1)}. یک بار دیگر نگاه کنید؛ می‌توانید گزینه دیگری را بزنید.` : `Your pick: option ${pendingBrake + 1}. Look once more; you can tap a different option.`}
        />
      )}

      {picked !== null && (
        <div className={`mt-5 p-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
          <div className="text-sm space-y-1 max-w-2xl">
            <div className={`font-semibold ${picked === item.correctIndex ? 'text-emerald-600' : 'text-red-600'}`}>
              {picked === item.correctIndex
                ? (isFa ? 'تعادل دقیق!' : 'Exact Balance!')
                : (isFa ? `نادرست (گزینه درست: ${f(item.correctIndex + 1)})` : `Incorrect (Correct option: ${f(item.correctIndex + 1)})`)}
            </div>
            <div className="text-xs opacity-80 leading-relaxed">{isFa ? item.walkthroughFa : item.walkthroughEn}</div>
          </div>
          <button onClick={() => advance(itemIdx + 1)} className={`px-4 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
            {isFa ? 'آیتم بعدی' : 'Next Scale'}
          </button>
        </div>
      )}
    </div>
  );
}
// ============================================================================
// PART 5: WMI & VCI SUBTESTS (DIGIT SPAN, RUNNING DIGITS, ARITHMETIC, VERBAL)
// ============================================================================

function detectTtsVoice(lang: Lang): SpeechSynthesisVoice | null {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    const prefix = lang === 'fa' ? 'fa' : 'en';
    return voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) || null;
  } catch {
    return null;
  }
}

function speakText(text: string, lang: Lang, rate = 0.95, onEnd?: () => void) {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) { onEnd?.(); return; }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = detectTtsVoice(lang);
    if (voice) utter.voice = voice;
    utter.lang = lang === 'fa' ? 'fa-IR' : 'en-US';
    utter.rate = rate;
    if (onEnd) {
      utter.onend = () => onEnd();
      utter.onerror = () => onEnd();
    }
    window.speechSynthesis.speak(utter);
  } catch { onEnd?.(); }
}

function generateDigitSequence(len: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < len; i++) {
    let d = randInt(1, 9);
    // Avoid immediate repeats for authentic WAIS digit streams
    if (i > 0 && d === out[i - 1]) d = (d % 9) + 1;
    out.push(d);
  }
  return out;
}

const WMI_ERROR_LABELS: Record<WmiErrorType, { en: string; fa: string }> = {
  omission: { en: 'Omission (Dropped Digit)', fa: 'حذف رقم' },
  transposition: { en: 'Transposition (Order Swap)', fa: 'جابه‌جایی ترتیب' },
  primacy_drop: { en: 'Primacy Drop (Lost Start)', fa: 'افت ابتدای رشته' },
  recency_drop: { en: 'Recency Drop (Lost End)', fa: 'افت انتهای رشته' },
  intrusion: { en: 'Substitution / Intrusion', fa: 'جایگزینی یا رقم اضافی' },
};

// ============================================================================
// SUBTEST 7: DIGIT SPAN (FORWARD, BACKWARD & WAIS-5 SEQUENCING)
// ============================================================================

type DigitSpanPart = 'forward' | 'backward' | 'sequencing';
type DigitSpanVariant = 'wais4_full' | 'wais5_seq' | 'endless';

function DigitSpanSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetTimeout, clearAll } = useSafeTimers();

  const defaultVariant: DigitSpanVariant = edition === 'WAIS-5' ? 'wais5_seq' : 'wais4_full';
  const [variant, setVariant] = useState<DigitSpanVariant>(defaultVariant);
  const [endlessPart, setEndlessPart] = useState<DigitSpanPart>('sequencing');
  const [hasVoice, setHasVoice] = useState<boolean>(() => Boolean(detectTtsVoice(lang)));
  const [audioOnly, setAudioOnly] = useState(false);

  const [started, setStarted] = useState(false);
  const [part, setPart] = useState<DigitSpanPart>(defaultVariant === 'wais5_seq' ? 'sequencing' : 'forward');
  const [spanLen, setSpanLen] = useState(2);
  const [trialInSpan, setTrialInSpan] = useState<1 | 2>(1);
  const [phase, setPhase] = useState<'presenting' | 'recall' | 'feedback'>('presenting');
  const [currentSeq, setCurrentSeq] = useState<number[]>([]);
  const [shownDigit, setShownDigit] = useState<number | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{ correct: boolean; expected: number[]; errType?: WmiErrorType } | null>(null);

  const scoreRef = useRef(0);
  const spanPassRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const wmiErrRef = useRef<Record<WmiErrorType, number>>({
    omission: 0, transposition: 0, primacy_drop: 0, recency_drop: 0, intrusion: 0,
  });
  const recallStartRef = useRef<number>(Date.now());

  useEffect(() => {
    const check = () => setHasVoice(Boolean(detectTtsVoice(lang)));
    check();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = check;
    }
    return () => {
      try { window.speechSynthesis.cancel(); } catch {}
    };
  }, [lang]);

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    try { window.speechSynthesis.cancel(); } catch {}
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const maxRaw = variant === 'endless' ? Math.max(1, trials.length) : variant === 'wais4_full' ? 44 : 16;
    const ss = computeScaledScore('digit_span', scoreRef.current, ageBand, maxRaw);
    onComplete({
      id: `ds_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'digit_span',
      rawScore: scoreRef.current,
      maxRaw,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      wmiErrors: { ...wmiErrRef.current },
      discontinued,
      itemsCompleted: trials.length,
    });
  }, [ageBand, clearAll, edition, mode, onComplete, variant]);

  const runTrial = useCallback((nextPart: DigitSpanPart, nextSpan: number, nextTrial: 1 | 2) => {
    clearAll();
    const seq = generateDigitSequence(nextSpan);
    setPart(nextPart);
    setSpanLen(nextSpan);
    setTrialInSpan(nextTrial);
    setCurrentSeq(seq);
    setInputVal('');
    setLastFeedback(null);
    setPhase('presenting');
    setShownDigit(null);

    // Strict 1 digit/sec pacing: 800ms on / 200ms blank + subtle metronome tick
    seq.forEach((digit, idx) => {
      safeSetTimeout(() => {
        if (audioOnly && hasVoice) {
          speakText(lang === 'fa' ? PERSIAN_DIGIT_WORDS[digit] : String(digit), lang, 1.0);
        } else {
          setShownDigit(digit);
          acousticEngine.playTick(540, 0.03, 0.05);
        }
      }, idx * 1000 + 300);

      safeSetTimeout(() => {
        setShownDigit(null);
      }, idx * 1000 + 1100);
    });

    safeSetTimeout(() => {
      setShownDigit(null);
      setPhase('recall');
      recallStartRef.current = Date.now();
    }, seq.length * 1000 + 400);
  }, [audioOnly, clearAll, hasVoice, lang, safeSetTimeout]);

  const startSession = () => {
    scoreRef.current = 0;
    spanPassRef.current = 0;
    trialsRef.current = [];
    const initPart: DigitSpanPart = variant === 'endless' ? endlessPart : variant === 'wais5_seq' ? 'sequencing' : 'forward';
    setStarted(true);
    runTrial(initPart, variant === 'endless' ? 3 : 2, 1);
  };

  const getExpected = (seq: number[], p: DigitSpanPart): number[] => {
    if (p === 'forward') return [...seq];
    if (p === 'backward') return [...seq].reverse();
    return [...seq].sort((a, b) => a - b);
  };

  const proceedAfterTrial = (correct: boolean) => {
    if (variant === 'endless') {
      const nextSpan = correct ? Math.min(10, spanLen + 1) : Math.max(3, spanLen - 1);
      runTrial(part, nextSpan, 1);
      return;
    }

    if (trialInSpan === 1) {
      runTrial(part, spanLen, 2);
    } else {
      // Completed both trials at this spanLen
      const passedAny = spanPassRef.current > 0;
      spanPassRef.current = 0;
      const maxSpan = (variant === 'wais5_seq' || part === 'forward') ? 9 : 8;
      if (!passedAny || spanLen >= maxSpan) {
        // Discontinue this part
        if (variant === 'wais4_full') {
          if (part === 'forward') { runTrial('backward', 2, 1); return; }
          if (part === 'backward') { runTrial('sequencing', 2, 1); return; }
        }
        finishSubtest(!passedAny);
      } else {
        runTrial(part, spanLen + 1, 1);
      }
    }
  };

  const submitRecall = () => {
    if (phase !== 'recall') return;
    const rtMs = Date.now() - recallStartRef.current;
    // Normalize Persian numerals if typed
    const normInput = normalizeToAsciiDigits(inputVal).replace(/[^0-9]/g, '');
    const actual = normInput.split('').map(Number);
    const expected = getExpected(currentSeq, part);
    const correct = actual.length === expected.length && actual.every((d, i) => d === expected[i]);

    let errType: WmiErrorType | undefined;
    if (correct) {
      scoreRef.current += 1;
      spanPassRef.current += 1;
    } else {
      errType = classifyWmiError(expected, actual);
      wmiErrRef.current[errType] += 1;
    }
    trialsRef.current.push({ correct, rtMs });

    if (mode === 'exam') {
      proceedAfterTrial(correct);
    } else {
      setLastFeedback({ correct, expected, errType });
      setPhase('feedback');
    }
  };

  const partLabel = (p: DigitSpanPart) => {
    if (p === 'forward') return isFa ? 'روبه‌جلو' : 'Forward';
    if (p === 'backward') return isFa ? 'معکوس' : 'Backward';
    return isFa ? 'مرتب‌سازی صعودی' : 'Sequencing (Low → High)';
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `فراخنای ارقام • ${partLabel(part)}` : `DIGIT SPAN • ${partLabel(part)}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.digit_span.faName : SUBTESTS.digit_span.enName}</h2>
        </div>
        <div className="flex items-center gap-2.5">
          {started && (
            <span className={`text-xs font-mono px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
              {isFa ? `طول ${f(spanLen)} • کوشش ${f(trialInSpan)}` : `Span ${f(spanLen)} • T${f(trialInSpan)}`}
            </span>
          )}
          {started && variant === 'endless' && (
            <button onClick={() => finishSubtest(false)} className={`px-2.5 py-1 text-xs rounded ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
              {isFa ? 'پایان و ثبت' : 'Finish'}
            </button>
          )}
          <button onClick={() => { clearAll(); onExit(); }} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {!started ? (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-2.5">
            {[
              { id: 'wais5_seq' as DigitSpanVariant, en: 'WAIS-5 Sequencing', fa: 'مرتب‌سازی وکسلر ۵', descEn: 'Sort digits ascending (2 trials/span)', descFa: 'مرتب‌سازی صعودی ارقام (۲ کوشش در هر سطح)' },
              { id: 'wais4_full' as DigitSpanVariant, en: 'WAIS-IV Full (F→B→S)', fa: 'کامل وکسلر ۴ (جلو←عقب←مرتب)', descEn: 'Sequential 3-part staircase', descFa: 'اجرای پیاپی هر سه بخش با قانون توقف ۰-۰' },
              { id: 'endless' as DigitSpanVariant, en: 'Endless Adaptive Drill', fa: 'تمرین تطبیقی بی‌پایان', descEn: 'Adaptive span ±1 per trial', descFa: 'تغییر خودکار طول رشته بر اساس دقت' },
            ].map((v) => (
              <button
                key={v.id}
                onClick={() => setVariant(v.id)}
                className={`p-3 rounded-lg border text-start transition-all ${
                  variant === v.id
                    ? (isDarkPlate ? 'border-emerald-500 bg-slate-800 ring-1 ring-emerald-500' : 'border-stone-900 bg-white ring-1 ring-stone-900')
                    : (isDarkPlate ? 'border-slate-700 opacity-75 hover:opacity-100' : 'border-stone-300 opacity-75 hover:opacity-100')
                }`}
              >
                <div className="text-sm font-semibold">{isFa ? v.fa : v.en}</div>
                <div className="text-xs opacity-70 mt-0.5">{isFa ? v.descFa : v.descEn}</div>
              </button>
            ))}
          </div>

          {variant === 'endless' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="opacity-70">{isFa ? 'جهت تمرین بی‌پایان:' : 'Endless Drill Direction:'}</span>
              {(['forward', 'backward', 'sequencing'] as DigitSpanPart[]).map((p) => (
                <button
                  key={p}
                  onClick={() => setEndlessPart(p)}
                  className={`px-3 py-1.5 rounded-lg border font-medium ${
                    endlessPart === p
                      ? (isDarkPlate ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-stone-900 text-white border-stone-900')
                      : (isDarkPlate ? 'border-slate-700 opacity-75' : 'border-stone-300 opacity-75')
                  }`}
                >
                  {partLabel(p)}
                </button>
              ))}
            </div>
          )}

          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={audioOnly && hasVoice}
              disabled={!hasVoice}
              onChange={(e) => setAudioOnly(e.target.checked)}
            />
            <span>
              {hasVoice
                ? (isFa ? 'حالت فقط-صوتی (ارقام فقط گفته می‌شوند و روی صفحه نمایش داده نمی‌شوند)' : 'Audio-only (digits are spoken, not shown on screen)')
                : (isFa ? 'صدای گفتار فارسی در مرورگر یافت نشد؛ نمایش تصویری ۱ رقم/ثانیه + مترونوم فعال است.' : 'No matching TTS voice detected; falling back to Visual Flash (800ms on / 200ms blank + metronome).')}
            </span>
          </label>

          <button onClick={startSession} className={`px-5 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
            <Play className="w-4 h-4" /> {isFa ? 'شروع ارائه ارقام' : 'Start Digit Stream'}
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center py-6 space-y-5">
          {phase === 'presenting' && (
            <div className={`flex flex-col items-center justify-center h-44 w-full max-w-md rounded-xl border ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
              {audioOnly && hasVoice ? (
                <div className="flex flex-col items-center gap-2 opacity-80">
                  <Volume2 className="w-10 h-10 animate-pulse" />
                  <span className="text-xs">{isFa ? 'با دقت گوش دهید (۱ رقم در ثانیه)...' : 'Listen carefully (1 digit / sec)...'}</span>
                </div>
              ) : (
                <div className="font-mono text-6xl font-bold tracking-widest" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                  {shownDigit !== null ? f(shownDigit) : <span className="opacity-15">•</span>}
                </div>
              )}
            </div>
          )}

          {phase === 'recall' && (
            <div className="w-full max-w-md space-y-3 text-center">
              <div className="text-sm font-medium">
                {part === 'forward' && (isFa ? 'ارقام را دقیقاً به همان ترتیب وارد کنید:' : 'Enter the digits in exact forward order:')}
                {part === 'backward' && (isFa ? 'ارقام را به ترتیب معکوس (از آخر به اول) وارد کنید:' : 'Enter the digits in exact BACKWARD order:')}
                {part === 'sequencing' && (isFa ? 'ارقام را از کوچک‌ترین به بزرگ‌ترین مرتب کنید:' : 'Enter the digits sorted from LOWEST to HIGHEST:')}
              </div>
              <input
                type="text"
                autoFocus
                value={fmtNum(inputVal, lang)}
                onChange={(e) => setInputVal(fmtNum(e.target.value, lang))}
                onKeyDown={(e) => { if (e.key === 'Enter') submitRecall(); }}
                placeholder={isFa ? 'مثال: ۳۵۸' : 'e.g. 358'}
                dir="ltr"
                style={{ unicodeBidi: 'isolate' }}
                className={`w-full text-center font-mono text-2xl tracking-[0.35em] py-3 rounded-lg border outline-none ${
                  isDarkPlate ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-stone-400 text-stone-900'
                }`}
              />
              <button onClick={submitRecall} className={`w-full py-2.5 rounded-lg font-medium text-sm ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'ثبت پاسخ (اینتر)' : 'Submit Recall (Enter)'}
              </button>
            </div>
          )}

          {phase === 'feedback' && lastFeedback && (
            <div className={`w-full max-w-md p-4 rounded-xl border text-center space-y-2.5 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
              <div className={`text-base font-semibold ${lastFeedback.correct ? 'text-emerald-600' : 'text-red-600'}`}>
                {lastFeedback.correct ? (isFa ? 'دقیقاً درست!' : 'Exact Match!') : (isFa ? 'نادرست' : 'Incorrect Recall')}
              </div>
              <div className="text-xs opacity-75">
                {isFa ? 'پاسخ مورد انتظار: ' : 'Expected sequence: '}
                <span className="font-mono font-bold text-sm" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                  {f(lastFeedback.expected.join(' '))}
                </span>
              </div>
              {adhdCoverage && lastFeedback.errType && (
                <div className={`text-xs px-2.5 py-1.5 rounded ${isDarkPlate ? 'bg-amber-900/30 text-amber-200' : 'bg-amber-50 text-amber-900'}`}>
                  {isFa ? 'نوع خطای حافظه کاری: ' : 'Memory error type: '}
                  <strong>{isFa ? WMI_ERROR_LABELS[lastFeedback.errType].fa : WMI_ERROR_LABELS[lastFeedback.errType].en}</strong>
                </div>
              )}
              <button
                onClick={() => proceedAfterTrial(lastFeedback.correct)}
                className={`px-5 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
              >
                {isFa ? 'کوشش بعدی' : 'Next Trial'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 8: RUNNING DIGITS (WAIS-5 PRIMARY WMI)
// ============================================================================

function RunningDigitsSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetTimeout, clearAll } = useSafeTimers();

  const [endless, setEndless] = useState(false);
  const [hasVoice, setHasVoice] = useState<boolean>(() => Boolean(detectTtsVoice(lang)));
  const [audioOnly, setAudioOnly] = useState(false);
  const [started, setStarted] = useState(false);
  const [targetN, setTargetN] = useState(2);
  const [trialInN, setTrialInN] = useState<1 | 2>(1);
  const [displayTrialCount, setDisplayTrialCount] = useState(1);
  const [phase, setPhase] = useState<'presenting' | 'recall' | 'feedback'>('presenting');
  const [stream, setStream] = useState<number[]>([]);
  const [shownDigit, setShownDigit] = useState<number | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [feedback, setFeedback] = useState<{ correct: boolean; expected: number[]; errType?: WmiErrorType } | null>(null);

  const scoreRef = useRef(0);
  const nPassRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const wmiErrRef = useRef<Record<WmiErrorType, number>>({
    omission: 0, transposition: 0, primacy_drop: 0, recency_drop: 0, intrusion: 0,
  });
  const recallStartRef = useRef<number>(Date.now());

  useEffect(() => {
    const check = () => setHasVoice(Boolean(detectTtsVoice(lang)));
    check();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = check;
    }
    return () => {
      try { window.speechSynthesis.cancel(); } catch {}
    };
  }, [lang]);

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    try { window.speechSynthesis.cancel(); } catch {}
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const maxRaw = endless ? Math.max(1, trials.length) : 12; // 2 trials x (N=2..7)
    const ss = computeScaledScore('running_digits', scoreRef.current, ageBand, maxRaw);
    onComplete({
      id: `rd_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'running_digits',
      rawScore: scoreRef.current,
      maxRaw,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      wmiErrors: { ...wmiErrRef.current },
      discontinued,
      itemsCompleted: trials.length,
    });
  }, [ageBand, clearAll, edition, endless, mode, onComplete]);

  const launchTrial = useCallback((n: number, tInN: 1 | 2, trialCounter: number) => {
    clearAll();
    const streamLen = randInt(n + 2, Math.min(14, n + 7));
    const seq = generateDigitSequence(streamLen);
    setTargetN(n);
    setTrialInN(tInN);
    setDisplayTrialCount(trialCounter);
    setStream(seq);
    setInputVal('');
    setFeedback(null);
    setPhase('presenting');
    setShownDigit(null);

    seq.forEach((digit, idx) => {
      safeSetTimeout(() => {
        if (audioOnly && hasVoice) {
          speakText(lang === 'fa' ? PERSIAN_DIGIT_WORDS[digit] : String(digit), lang, 1.0);
        } else {
          setShownDigit(digit);
          acousticEngine.playTick(580, 0.03, 0.05);
        }
      }, idx * 1000 + 300);
      safeSetTimeout(() => setShownDigit(null), idx * 1000 + 1100);
    });

    safeSetTimeout(() => {
      setShownDigit(null);
      setPhase('recall');
      recallStartRef.current = Date.now();
    }, seq.length * 1000 + 350);
  }, [audioOnly, clearAll, hasVoice, lang, safeSetTimeout]);

  const advance = (correct: boolean) => {
    const nextCount = displayTrialCount + 1;
    if (endless) {
      const nextN = correct ? Math.min(7, targetN + 1) : Math.max(2, targetN - 1);
      launchTrial(nextN, 1, nextCount);
      return;
    }
    if (trialInN === 1) {
      launchTrial(targetN, 2, nextCount);
    } else {
      const passedAny = nPassRef.current > 0;
      nPassRef.current = 0;
      if (!passedAny || targetN >= 7) {
        finishSubtest(!passedAny);
      } else {
        launchTrial(targetN + 1, 1, nextCount);
      }
    }
  };

  const submitRecall = () => {
    if (phase !== 'recall') return;
    const rtMs = Date.now() - recallStartRef.current;
    const norm = normalizeToAsciiDigits(inputVal).replace(/[^0-9]/g, '');
    const actual = norm.split('').map(Number);
    const expected = stream.slice(-targetN);
    const correct = actual.length === expected.length && actual.every((d, i) => d === expected[i]);

    let errType: WmiErrorType | undefined;
    if (correct) {
      scoreRef.current += 1;
      nPassRef.current += 1;
    } else {
      errType = classifyWmiError(expected, actual);
      wmiErrRef.current[errType] += 1;
    }
    trialsRef.current.push({ correct, rtMs });

    if (mode === 'exam') {
      advance(correct);
    } else {
      setFeedback({ correct, expected, errType });
      setPhase('feedback');
    }
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `ارقام پیوسته وکسلر ۵ • کوشش ${f(displayTrialCount)}` : `WAIS-5 RUNNING DIGITS • Trial ${f(displayTrialCount)}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.running_digits.faName : SUBTESTS.running_digits.enName}</h2>
        </div>
        <div className="flex items-center gap-2">
          {started && (
            <span className={`text-xs font-mono px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
              {isFa ? `${f(targetN)} رقم آخر` : `Last ${f(targetN)}`}
            </span>
          )}
          {started && endless && (
            <button onClick={() => finishSubtest(false)} className={`px-2.5 py-1 text-xs rounded ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
              {isFa ? 'پایان' : 'Finish'}
            </button>
          )}
          <button onClick={() => { clearAll(); onExit(); }} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {!started ? (
        <div className="space-y-4">
          <p className="text-sm opacity-85 leading-relaxed">
            {isFa
              ? 'جریانی از اعداد با طول غیرقابل‌پیش‌بینی (۱ رقم در ثانیه) نمایش داده می‌شود و ناگهان متوقف می‌گردد. تعداد ارقام هدف بالای صفحه نوشته شده است؛ همان تعداد رقم آخر را به ترتیب وارد کنید.'
              : 'An unpredictable stream of digits plays at 1 digit/sec and stops abruptly. Recall the exact last N digits in order.'}
          </p>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={endless} onChange={(e) => setEndless(e.target.checked)} />
            <span>{isFa ? 'حالت تمرین بی‌پایان (به جای پلکان استاندارد از ۲ تا ۷ رقم)' : 'Endless Drill Mode (instead of standard N=2..7 staircase)'}</span>
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={audioOnly && hasVoice} disabled={!hasVoice} onChange={(e) => setAudioOnly(e.target.checked)} />
            <span>
              {hasVoice
                ? (isFa ? 'حالت فقط-صوتی (ارقام فقط گفته می‌شوند و روی صفحه نمایش داده نمی‌شوند)' : 'Audio-only (digits are spoken, not shown on screen)')
                : (isFa ? 'صدای گفتار فارسی در مرورگر یافت نشد؛ نمایش تصویری + مترونوم فعال است.' : 'No matching TTS voice detected; Visual Flash + metronome active.')}
            </span>
          </label>
          <button
            onClick={() => { setStarted(true); launchTrial(2, 1, 1); }}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
          >
            <Play className="w-4 h-4" /> {isFa ? 'شروع جریان اعداد' : 'Start Running Stream'}
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center py-6 space-y-5">
          <div className={`text-sm font-semibold ${isDarkPlate ? 'text-amber-300' : 'text-amber-700'}`}>
            {isFa ? `هدف: دقیقاً ${f(targetN)} رقم آخر را به ترتیب به خاطر بسپارید` : `Target: Remember the exact LAST ${f(targetN)} digits in order`}
          </div>

          {phase === 'presenting' && (
            <div className={`flex items-center justify-center h-44 w-full max-w-md rounded-xl border ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
              {audioOnly && hasVoice ? (
                <div className="flex flex-col items-center gap-2 opacity-80">
                  <Volume2 className="w-10 h-10 animate-pulse" />
                  <span className="text-xs">{isFa ? 'با دقت گوش دهید (۱ رقم در ثانیه)...' : 'Listen carefully (1 digit / sec)...'}</span>
                </div>
              ) : (
                <div className="font-mono text-6xl font-bold" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                  {shownDigit !== null ? f(shownDigit) : <span className="opacity-15">•</span>}
                </div>
              )}
            </div>
          )}

          {phase === 'recall' && (
            <div className="w-full max-w-md space-y-3 text-center">
              <input
                type="text"
                autoFocus
                value={fmtNum(inputVal, lang)}
                onChange={(e) => setInputVal(fmtNum(e.target.value, lang))}
                onKeyDown={(e) => { if (e.key === 'Enter') submitRecall(); }}
                dir="ltr"
                style={{ unicodeBidi: 'isolate' }}
                placeholder={isFa ? `${f(targetN)} رقم آخر...` : `Last ${f(targetN)} digits...`}
                className={`w-full text-center font-mono text-2xl tracking-[0.35em] py-3 rounded-lg border outline-none ${
                  isDarkPlate ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-stone-400 text-stone-900'
                }`}
              />
              <button onClick={submitRecall} className={`w-full py-2.5 rounded-lg font-medium text-sm ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'ثبت پاسخ (اینتر)' : 'Submit (Enter)'}
              </button>
            </div>
          )}

          {phase === 'feedback' && feedback && (
            <div className={`w-full max-w-md p-4 rounded-xl border text-center space-y-2.5 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
              <div className={`text-base font-semibold ${feedback.correct ? 'text-emerald-600' : 'text-red-600'}`}>
                {feedback.correct ? (isFa ? 'دقیقاً درست!' : 'Correct!') : (isFa ? 'نادرست' : 'Incorrect')}
              </div>
              <div className="text-xs opacity-75">
                {isFa ? 'آخرین ارقام صحیح: ' : 'Last N digits: '}
                <span className="font-mono font-bold text-sm" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                  {f(feedback.expected.join(' '))}
                </span>
              </div>
              {adhdCoverage && feedback.errType && (
                <div className={`text-xs px-2.5 py-1.5 rounded ${isDarkPlate ? 'bg-amber-900/30 text-amber-200' : 'bg-amber-50 text-amber-900'}`}>
                  {isFa ? WMI_ERROR_LABELS[feedback.errType].fa : WMI_ERROR_LABELS[feedback.errType].en}
                </div>
              )}
              <button onClick={() => advance(feedback.correct)} className={`px-5 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'کوشش بعدی' : 'Next Trial'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 9: MENTAL ARITHMETIC (16 PARAMETERIZED TEMPLATES — 30s)
// ============================================================================

function ArithmeticSubtest({ settings, isDarkPlate, onComplete, onExit }: SubtestRunProps) {
  const { lang, mode, ageBand, edition, adhdCoverage } = settings;
  const hiddenTimer = adhdCoverage && settings.hiddenTimer;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const { safeSetInterval, safeSetTimeout, clearIntervals, clearAll } = useSafeTimers();

  const TOTAL_ITEMS = 12;
  const getTier = (i: number): 1 | 2 | 3 => (i < 4 ? 1 : i < 8 ? 2 : 3);

  const [examinerMode, setExaminerMode] = useState(mode === 'exam');
  const [started, setStarted] = useState(false);
  const [itemIdx, setItemIdx] = useState(0);
  const [item, setItem] = useState<ArithmeticItem>(() => generateArithmeticItem(1));
  const [textVisible, setTextVisible] = useState(true);
  const [repeatUsed, setRepeatUsed] = useState(false);
  const [timeLeft, setTimeLeft] = useState(30);
  const [inputVal, setInputVal] = useState('');
  const [feedback, setFeedback] = useState<{ correct: boolean } | null>(null);
  // While the problem is being read aloud the clock is held; it starts when the reading ends.
  const [listening, setListening] = useState(false);
  const listeningRef = useRef(false);
  const speechTokenRef = useRef(0);

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());
  const reviewRef = useRef<ReviewItem[]>([]);

  const finishSubtest = useCallback((discontinued = false) => {
    clearAll();
    try { window.speechSynthesis.cancel(); } catch {}
    const trials = trialsRef.current;
    const correctCnt = trials.filter((t) => t.correct).length;
    const ss = computeScaledScore('arithmetic', scoreRef.current, ageBand, TOTAL_ITEMS);
    onComplete({
      id: `ar_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'arithmetic',
      rawScore: scoreRef.current,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((correctCnt / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      fastErrorRate: computeFastErrorRate(trials),
      discontinued,
      itemsCompleted: trials.length,
    }, reviewRef.current);
  }, [ageBand, clearAll, edition, mode, onComplete]);

  const presentProblem = useCallback((prob: ArithmeticItem, useExamAudio: boolean, holdClock = true) => {
    const token = ++speechTokenRef.current;
    if (holdClock) {
      listeningRef.current = false;
      setListening(false);
    }
    // the clock starts when the problem has been read (a repeat does not pause it)
    const release = () => {
      if (speechTokenRef.current !== token || !listeningRef.current) return;
      listeningRef.current = false;
      setListening(false);
      startRef.current = Date.now();
      setTimeLeft(prob.timeLimitSec);
    };
    if (useExamAudio) {
      const voice = detectTtsVoice(lang);
      const txt = isFa ? prob.promptFa : prob.promptEn;
      if (holdClock) {
        listeningRef.current = true;
        setListening(true);
      }
      if (voice) {
        setTextVisible(false);
        speakText(txt, lang, 0.96, release);
        safeSetTimeout(release, 14000); // safety net in case the browser never reports the end of speech
      } else {
        setTextVisible(true);
        safeSetTimeout(() => { setTextVisible(false); release(); }, 5500);
      }
    } else {
      setTextVisible(true);
    }
  }, [isFa, lang, safeSetTimeout]);

  const loadItem = useCallback((nextIdx: number) => {
    clearAll();
    if (nextIdx >= TOTAL_ITEMS) {
      finishSubtest(false);
      return;
    }
    const prob = generateArithmeticItem(getTier(nextIdx));
    setItemIdx(nextIdx);
    setItem(prob);
    setInputVal('');
    setFeedback(null);
    setRepeatUsed(false);
    setTimeLeft(prob.timeLimitSec);
    startRef.current = Date.now();
    presentProblem(prob, examinerMode, true);
  }, [clearAll, examinerMode, finishSubtest, presentProblem]);

  const submitAnswer = useCallback((timedOut = false) => {
    if (feedback) return;
    const rtMs = Date.now() - startRef.current;
    const norm = normalizeToAsciiDigits(inputVal).replace(/[^0-9.-]/g, '');
    const parsed = Number(norm);
    const correct = !timedOut && norm.length > 0 && parsed === item.answer;

    if (correct) {
      scoreRef.current += 1;
      zeroStreakRef.current = 0;
    } else {
      zeroStreakRef.current += 1;
    }
    trialsRef.current.push({ correct, rtMs });

    if (mode === 'exam') {
      if (!correct) reviewRef.current.push({ kind: 'ar', n: itemIdx + 1, item, typed: norm, timedOut });
      if (zeroStreakRef.current >= 3) finishSubtest(true);
      else loadItem(itemIdx + 1);
    } else {
      setTextVisible(true);
      setFeedback({ correct });
    }
  }, [feedback, finishSubtest, inputVal, item, itemIdx, loadItem, mode]);

  useEffect(() => {
    if (!started || feedback) return;
    safeSetInterval(() => {
      if (listeningRef.current) { startRef.current = Date.now(); return; } // clock held while the problem is read
      const rem = Math.max(0, item.timeLimitSec - (Date.now() - startRef.current) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) submitAnswer(true);
    }, 150);
    return clearIntervals;
  }, [started, itemIdx, feedback, item.timeLimitSec, safeSetInterval, clearIntervals, submitAnswer]);

  const handleRepeat = () => {
    if (repeatUsed || listeningRef.current) return; // not while the first reading is still going (that would extend the held clock)
    setRepeatUsed(true);
    presentProblem(item, true, false);
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `آیتم ${f(itemIdx + 1)} از ${f(TOTAL_ITEMS)} • دشواری ${f(item.tier)}` : `Item ${f(itemIdx + 1)} / ${f(TOTAL_ITEMS)} • Difficulty ${f(item.tier)}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.arithmetic.faName : SUBTESTS.arithmetic.enName}</h2>
        </div>
        <div className="flex items-center gap-3">
          {started && !hiddenTimer && (
            <div className={`font-mono text-sm font-semibold px-2.5 py-1 rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`} dir={isFa && Math.ceil(timeLeft) < 60 ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>
              {formatSeconds(timeLeft, lang)}
            </div>
          )}
          <button onClick={() => { clearAll(); onExit(); }} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      {!started ? (
        <div className="space-y-4">
          <p className="text-sm opacity-85">
            {isFa
              ? 'مسائل کلامی ۳۰ ثانیه‌ای بدون کاغذ و قلم. در حالت آزمونگر، مسئله یک بار خوانده (یا کوتاه نمایش داده) می‌شود و زمان‌سنج پس از پایان خواندن شروع می‌شود؛ یک بار اجازه تکرار دارید و زمان‌سنج در طول تکرار ادامه می‌یابد.'
              : '30-second mental word problems without scratch paper. In Examiner Mode, the problem is read aloud (or briefly shown) and the clock starts when the reading ends. You get one Repeat, and the clock keeps running during it.'}
          </p>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={examinerMode} onChange={(e) => setExaminerMode(e.target.checked)} />
            <span>{isFa ? 'حالت آزمونگر (خوانش صوتی یا نمایش کوتاه + یک بار تکرار)' : 'Examiner Mode (read aloud or shown briefly, 1× repeat)'}</span>
          </label>
          <button
            onClick={() => { setStarted(true); loadItem(0); }}
            className={`px-5 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
          >
            <Play className="w-4 h-4" /> {isFa ? 'شروع حساب ذهنی' : 'Start Mental Arithmetic'}
          </button>
        </div>
      ) : (
        <div className="max-w-xl mx-auto space-y-5 py-3">
          <div className={`p-5 rounded-xl border min-h-[120px] flex flex-col items-center justify-center text-center ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
            {textVisible ? (
              <p className="text-base sm:text-lg leading-relaxed font-medium">{isFa ? item.promptFa : item.promptEn}</p>
            ) : (
              <div className="space-y-2 opacity-75">
                <Volume2 className="w-8 h-8 mx-auto" />
                <div className="text-xs" data-testid="ar-hint">{listening ? (isFa ? 'در حال خواندن مسئله… زمان‌سنج پس از پایان خواندن شروع می‌شود.' : 'Reading the problem… the clock starts when it ends.') : (isFa ? 'متن مسئله در حالت آزمونگر پنهان است.' : 'Problem text hidden in Examiner Mode.')}</div>
              </div>
            )}
            {examinerMode && !feedback && (
              <button
                onClick={handleRepeat}
                disabled={repeatUsed || listening}
                className={`mt-3 px-3 py-1 rounded-md border text-xs disabled:opacity-40 flex items-center gap-1.5 ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {isFa ? (repeatUsed ? 'تکرار استفاده شد' : 'تکرار مسئله (۱×)') : (repeatUsed ? 'Repeat Used' : 'Repeat Problem (1×)')}
              </button>
            )}
          </div>

          {!feedback ? (
            <div className="flex gap-2" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
              <input
                type="text"
                autoFocus
                value={fmtNum(inputVal, lang)}
                onChange={(e) => setInputVal(fmtNum(e.target.value, lang))}
                onKeyDown={(e) => { if (e.key === 'Enter') submitAnswer(false); }}
                placeholder={isFa ? 'پاسخ عددی...' : 'Numeric answer...'}
                className={`flex-1 font-mono text-xl px-4 py-2.5 rounded-lg border outline-none ${
                  isDarkPlate ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-stone-400 text-stone-900'
                }`}
              />
              <button onClick={() => submitAnswer(false)} className={`px-6 py-2.5 rounded-lg font-medium text-sm ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'ثبت' : 'Submit'}
              </button>
            </div>
          ) : (
            <div className={`p-4 rounded-xl border space-y-2 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
              <div className={`font-semibold ${feedback.correct ? 'text-emerald-600' : 'text-red-600'}`}>
                {feedback.correct
                  ? (isFa ? `درست! پاسخ: ${f(item.answer)}` : `Correct! Answer: ${f(item.answer)}`)
                  : (isFa ? `نادرست. پاسخ صحیح: ${f(item.answer)}` : `Incorrect. Correct answer: ${f(item.answer)}`)}
              </div>
              <div className="text-xs opacity-80">
                <strong>{isFa ? 'ترفند محاسبه ذهنی: ' : 'Mental-Math Shortcut: '}</strong>
                {isFa ? item.shortcutFa : item.shortcutEn}
              </div>
              <button onClick={() => loadItem(itemIdx + 1)} className={`mt-2 px-4 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'مسئله بعدی' : 'Next Problem'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SUBTEST 10 & 11: SIMILARITIES & VOCABULARY (RUBRIC COACHING + EXAMINER QUERY)
// ============================================================================

function VerbalRubricSubtest({
  kind,
  settings,
  isDarkPlate,
  onComplete,
  onExit,
  onRecordMastery,
  masteryQueue,
}: SubtestRunProps & { kind: 'similarities' | 'vocabulary' }) {
  const { lang, mode, ageBand, edition } = settings;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);

  const TOTAL_ITEMS = 12;
  const [picked] = useState(() =>
    pickVerbalItems<SimilarityItem | VocabItem>(
      kind === 'similarities' ? SIMILARITIES_BANK : VOCABULARY_BANK,
      kind,
      masteryQueue || [],
      lang,
      { perTier: 4, fullMark: 2, review: mode === 'training' }
    )
  );
  const items = picked.items;
  const reviewIds = picked.reviewIds;

  const [itemIdx, setItemIdx] = useState(0);
  const [responseText, setResponseText] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [queryUpgradeMode, setQueryUpgradeMode] = useState(false);
  const [hasQueried, setHasQueried] = useState(false);

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());

  const current = items[itemIdx];

  const finishSubtest = (discontinued = false) => {
    const trials = trialsRef.current;
    const maxRaw = TOTAL_ITEMS * 2;
    const ss = computeScaledScore(kind, scoreRef.current, ageBand, maxRaw);
    onComplete({
      id: `${kind}_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: kind,
      rawScore: scoreRef.current,
      maxRaw,
      scaledScore: ss,
      accuracy: Math.round((scoreRef.current / Math.max(1, trials.length * 2)) * 100),
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      discontinued,
      itemsCompleted: trials.length,
    });
  };

  const lockScore = (pts: 0 | 1 | 2) => {
    // Examiner Query Upgrade Reflex on Similarities when scoring 1 in Training Mode
    if (kind === 'similarities' && mode === 'training' && pts === 1 && !queryUpgradeMode && !hasQueried) {
      setQueryUpgradeMode(true);
      setHasQueried(true);
      return;
    }
    const rtMs = Date.now() - startRef.current;
    scoreRef.current += pts;
    if (pts === 0) zeroStreakRef.current += 1;
    else zeroStreakRef.current = 0;
    trialsRef.current.push({ correct: pts >= 1, rtMs });
    if (onRecordMastery) onRecordMastery(kind, current.id, pts);

    if (mode === 'exam' && zeroStreakRef.current >= 3) {
      finishSubtest(true);
      return;
    }
    if (itemIdx + 1 >= items.length) {
      finishSubtest(false);
      return;
    }
    setItemIdx(itemIdx + 1);
    setResponseText('');
    setRevealed(false);
    setQueryUpgradeMode(false);
    setHasQueried(false);
    startRef.current = Date.now();
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `پرسش ${f(itemIdx + 1)} از ${f(items.length)} • دشواری ${f(current.tier)}${reviewIds.has(current.id) ? ' • مرور' : ''}` : `Question ${f(itemIdx + 1)} / ${f(items.length)} • Difficulty ${f(current.tier)}${reviewIds.has(current.id) ? ' • Review' : ''}`}
          </div>
          <h2 className="text-lg font-semibold">
            {kind === 'similarities' ? (isFa ? SUBTESTS.similarities.faName : SUBTESTS.similarities.enName) : (isFa ? SUBTESTS.vocabulary.faName : SUBTESTS.vocabulary.enName)}
          </h2>
        </div>
        <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
          {isFa ? 'خروج' : 'Exit'}
        </button>
      </div>

      <div className="max-w-2xl mx-auto space-y-5 py-2">
        <div className={`p-6 rounded-xl border text-center ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
          <div className="text-xs uppercase tracking-wider opacity-60 mb-2">
            {kind === 'similarities'
              ? (isFa ? 'این دو مفهوم از چه نظر به هم شبیه هستند؟' : 'In what way are these two alike?')
              : (isFa ? 'این واژه چه معنایی دارد؟ (جنس + فصل متمایزکننده)' : 'What does this word mean? (Genus + Differentia)')}
          </div>
          {kind === 'similarities' ? (
            <div className="text-2xl sm:text-3xl font-bold tracking-tight">
              {isFa ? `${(current as SimilarityItem).pairFa[0]}  —  ${(current as SimilarityItem).pairFa[1]}` : `${(current as SimilarityItem).pairEn[0]}  —  ${(current as SimilarityItem).pairEn[1]}`}
            </div>
          ) : (
            <div className="text-2xl sm:text-3xl font-bold tracking-tight">
              {isFa ? (current as VocabItem).wordFa : (current as VocabItem).wordEn}
            </div>
          )}
        </div>

        <textarea
          rows={3}
          value={responseText}
          onChange={(e) => setResponseText(e.target.value)}
          placeholder={
            queryUpgradeMode
              ? (isFa ? 'آزمونگر: «بیشتر توضیح دهید — هر دو جزو چه طبقه کلی‌تری هستند؟»' : 'Examiner Query: "Tell me more about that — what higher-order category unites both?"')
              : (isFa ? 'پاسخ خود را بنویسید یا در ذهن بگویید، سپس معیار نمره‌دهی را باز کنید...' : 'Type or rehearse your answer aloud, then reveal the scoring guide...')
          }
          className={`w-full p-3 rounded-lg border text-sm outline-none ${
            isDarkPlate ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-stone-300 text-stone-900'
          }`}
        />

        {queryUpgradeMode && (
          <div className={`p-3.5 rounded-lg border border-amber-400 text-xs space-y-2 ${isDarkPlate ? 'bg-amber-900/30 text-amber-100' : 'bg-amber-50 text-amber-900'}`}>
            <div className="font-semibold">
              {isFa ? 'سوال پیگیری آزمونگر (ارتقا از ۱ به ۲ امتیاز): «بیشتر توضیح دهید...»' : 'Examiner Query (1-pt → 2-pt Upgrade Reflex): "Tell me more about that..."'}
            </div>
            <div>
              {isFa ? 'تلاش کنید یک طبقه فراگیر و انتزاعی‌تر نام ببرید و سپس امتیاز نهایی خود را ثبت کنید.' : 'Attempt one upward superordinate abstraction above, then lock your final score.'}
            </div>
          </div>
        )}

        {!revealed ? (
          <div className="flex flex-col sm:flex-row gap-2.5">
            {kind === 'similarities' && mode === 'training' && !queryUpgradeMode && (
              <button
                onClick={() => { setQueryUpgradeMode(true); setHasQueried(true); }}
                className={`flex-1 py-2.5 rounded-lg border font-medium text-sm ${isDarkPlate ? 'border-amber-500 text-amber-300 hover:bg-amber-900/20' : 'border-amber-500 text-amber-800 hover:bg-amber-50'}`}
              >
                {isFa ? 'سوال پیگیری آزمونگر: «بیشتر توضیح دهید»' : 'Examiner Query: "Tell me more"'}
              </button>
            )}
            <button
              onClick={() => setRevealed(true)}
              className={`flex-1 py-2.5 rounded-lg font-medium text-sm ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}
            >
              {isFa ? 'نمایش معیار نمره‌دهی ۲ / ۱ / ۰ امتیازی' : 'Reveal 2 / 1 / 0 Scoring Rubric'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-3 gap-2.5 text-xs">
              <div className={`p-3 rounded-lg border border-emerald-500/50 ${isDarkPlate ? 'bg-emerald-950/40' : 'bg-emerald-50/70'}`}>
                <div className={`font-bold mb-1 ${isDarkPlate ? 'text-emerald-300' : 'text-emerald-700'}`}>{isFa ? '۲ امتیاز (عالی / انتزاعی)' : '2 Points (Superordinate)'}</div>
                <div className={`opacity-90 leading-relaxed transition-all ${queryUpgradeMode ? 'blur-sm select-none' : ''}`}>
                  {isFa ? current.pt2Fa : current.pt2En}
                </div>
                {queryUpgradeMode && (
                  <button
                    onClick={() => setQueryUpgradeMode(false)}
                    className="mt-1.5 text-[11px] underline opacity-80"
                  >
                    {isFa ? 'پاسخ ارتقایافته را گفتم — نمایش معیار ۲ امتیازی' : 'I upgraded my answer — unblur 2-pt rubric'}
                  </button>
                )}
              </div>
              <div className={`p-3 rounded-lg border border-amber-500/50 ${isDarkPlate ? 'bg-amber-950/40' : 'bg-amber-50/70'}`}>
                <div className={`font-bold mb-1 ${isDarkPlate ? 'text-amber-300' : 'text-amber-700'}`}>{isFa ? '۱ امتیاز (عینی / کارکردی)' : '1 Point (Concrete / Functional)'}</div>
                <div className="opacity-90 leading-relaxed">{isFa ? current.pt1Fa : current.pt1En}</div>
              </div>
              <div className={`p-3 rounded-lg border border-red-400/50 ${isDarkPlate ? 'bg-red-950/40' : 'bg-red-50/70'}`}>
                <div className={`font-bold mb-1 ${isDarkPlate ? 'text-red-300' : 'text-red-700'}`}>{isFa ? '۰ امتیاز (ناقص / نامرتبط)' : '0 Points (Surface / Incorrect)'}</div>
                <div className="opacity-90 leading-relaxed">{isFa ? current.pt0Fa : current.pt0En}</div>
              </div>
            </div>
            <div className="text-[11px] opacity-70 text-center">{isFa ? 'نمره‌دهی با خودتان است؛ سخت‌گیر باشید. اگر مطمئن نیستید، نمره پایین‌تر را بدهید.' : 'You grade yourself, so be strict. If you are unsure, give the lower score.'}</div>
            <div className="grid grid-cols-3 gap-2.5">
              <button onClick={() => lockScore(0)} className={`py-2.5 rounded-lg border border-red-400 font-semibold text-sm ${isDarkPlate ? 'text-red-300 hover:bg-red-950/40' : 'text-red-700 hover:bg-red-50'}`}>
                {isFa ? 'ثبت ۰ امتیاز' : 'Score 0'}
              </button>
              <button onClick={() => lockScore(1)} className={`py-2.5 rounded-lg border border-amber-500 font-semibold text-sm ${isDarkPlate ? 'text-amber-300 hover:bg-amber-950/40' : 'text-amber-700 hover:bg-amber-50'}`}>
                {isFa ? (queryUpgradeMode ? 'تثبیت ۱ امتیاز' : 'ثبت ۱ امتیاز') : (queryUpgradeMode ? 'Lock 1 pt' : 'Score 1')}
              </button>
              <button onClick={() => lockScore(2)} className="py-2.5 rounded-lg bg-emerald-700 text-white font-semibold text-sm hover:bg-emerald-800">
                {isFa ? 'ثبت ۲ امتیاز' : 'Score 2'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// SUBTEST 12: INFORMATION (CULTURALLY ADAPTED EN / FA BANK)
// ============================================================================

function InformationSubtest({ settings, isDarkPlate, onComplete, onExit, onRecordMastery, masteryQueue }: SubtestRunProps) {
  const { lang, mode, ageBand, edition } = settings;
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);

  const TOTAL_ITEMS = 12;
  const [useMcq, setUseMcq] = useState(true);
  const [picked] = useState(() =>
    pickVerbalItems<InfoItem>(INFORMATION_BANK, 'information', masteryQueue || [], lang, { perTier: 4, fullMark: 1, review: mode === 'training' })
  );
  const items = picked.items;
  const reviewIds = picked.reviewIds;

  const [itemIdx, setItemIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);
  const [shuffledChoices, setShuffledChoices] = useState<string[]>(() =>
    shuffle(isFa ? items[0].choicesFa : items[0].choicesEn)
  );

  const scoreRef = useRef(0);
  const zeroStreakRef = useRef(0);
  const trialsRef = useRef<{ correct: boolean; rtMs: number }[]>([]);
  const startRef = useRef<number>(Date.now());
  const current = items[itemIdx];

  useEffect(() => {
    setShuffledChoices(shuffle(isFa ? current.choicesFa : current.choicesEn));
  }, [itemIdx, isFa, current]);

  const finishSubtest = (discontinued = false) => {
    const trials = trialsRef.current;
    const ss = computeScaledScore('information', scoreRef.current, ageBand, TOTAL_ITEMS);
    onComplete({
      id: `inf_${Date.now()}`,
      timestamp: Date.now(),
      edition,
      mode,
      ageBand,
      subtestId: 'information',
      rawScore: scoreRef.current,
      maxRaw: TOTAL_ITEMS,
      scaledScore: ss,
      accuracy: trials.length > 0 ? Math.round((scoreRef.current / trials.length) * 100) : 0,
      medianRtMs: computeMedian(trials.map((t) => t.rtMs)),
      discontinued,
      itemsCompleted: trials.length,
    });
  };

  const advance = () => {
    if (mode === 'exam' && zeroStreakRef.current >= 3) {
      finishSubtest(true);
      return;
    }
    if (itemIdx + 1 >= items.length) {
      finishSubtest(false);
      return;
    }
    setItemIdx(itemIdx + 1);
    setRevealed(false);
    setPickedChoice(null);
    startRef.current = Date.now();
  };

  const recordResult = (correct: boolean) => {
    const rtMs = Date.now() - startRef.current;
    if (correct) {
      scoreRef.current += 1;
      zeroStreakRef.current = 0;
    } else {
      zeroStreakRef.current += 1;
    }
    trialsRef.current.push({ correct, rtMs });
    if (onRecordMastery) onRecordMastery('information', current.id, correct ? 1 : 0);
  };

  const handleChoice = (choice: string) => {
    if (pickedChoice !== null) return;
    const correctAns = isFa ? current.aFa : current.aEn;
    const correct = choice === correctAns;
    recordResult(correct);
    if (mode === 'exam') {
      advance();
    } else {
      setPickedChoice(choice);
      setRevealed(true);
    }
  };

  const handleSelfScore = (correct: boolean) => {
    recordResult(correct);
    advance();
  };

  const plateCls = isDarkPlate ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-[#faf9f6] border-stone-300 text-stone-900';

  return (
    <div className={`rounded-xl border ${plateCls} p-4 sm:p-6 shadow-sm`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b ${isDarkPlate ? 'border-slate-700' : 'border-stone-200'}`}>
        <div>
          <div className="text-xs font-mono opacity-60">
            {isFa ? `پرسش ${f(itemIdx + 1)} از ${f(items.length)} • دشواری ${f(current.tier)}${reviewIds.has(current.id) ? ' • مرور' : ''}` : `Question ${f(itemIdx + 1)} / ${f(items.length)} • Difficulty ${f(current.tier)}${reviewIds.has(current.id) ? ' • Review' : ''}`}
          </div>
          <h2 className="text-lg font-semibold">{isFa ? SUBTESTS.information.faName : SUBTESTS.information.enName}</h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setUseMcq((v) => !v)}
            className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}
          >
            {isFa ? (useMcq ? 'حالت چهارگزینه‌ای' : 'یادآوری آزاد') : (useMcq ? 'Multiple Choice' : 'Free Recall')}
          </button>
          <button onClick={onExit} className={`px-2.5 py-1 text-xs rounded border ${isDarkPlate ? 'border-slate-600' : 'border-stone-300'}`}>
            {isFa ? 'خروج' : 'Exit'}
          </button>
        </div>
      </div>

      <div className="max-w-xl mx-auto space-y-5 py-2">
        <div className={`p-6 rounded-xl border text-center ${isDarkPlate ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
          <div className="text-lg font-semibold leading-relaxed">{isFa ? current.qFa : current.qEn}</div>
        </div>

        {useMcq ? (
          <div className="grid sm:grid-cols-2 gap-2.5">
            {shuffledChoices.map((ch) => {
              const correctAns = isFa ? current.aFa : current.aEn;
              let cls = isDarkPlate ? 'border-slate-700 bg-slate-800 hover:border-slate-500' : 'border-stone-300 bg-white hover:border-stone-600';
              if (pickedChoice !== null) {
                if (ch === correctAns) cls = isDarkPlate ? 'border-emerald-500 bg-emerald-900/30 ring-2 ring-emerald-500' : 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500';
                else if (ch === pickedChoice) cls = isDarkPlate ? 'border-red-500 bg-red-900/30' : 'border-red-500 bg-red-50';
              }
              return (
                <button key={ch} onClick={() => handleChoice(ch)} className={`p-3.5 rounded-lg border text-sm font-medium text-start transition-all ${cls}`}>
                  {ch}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">
            {!revealed ? (
              <button onClick={() => setRevealed(true)} className={`w-full py-2.5 rounded-lg font-medium text-sm ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
                {isFa ? 'نمایش پاسخ صحیح' : 'Reveal Answer'}
              </button>
            ) : (
              <div className={`p-4 rounded-xl border space-y-3 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
                <div className={`text-base font-bold ${isDarkPlate ? 'text-emerald-300' : 'text-emerald-700'}`}>{isFa ? current.aFa : current.aEn}</div>
                <div className="text-xs opacity-80">{isFa ? current.noteFa : current.noteEn}</div>
                <div className="text-[11px] opacity-70">{isFa ? 'نمره‌دهی با خودتان است؛ سخت‌گیر باشید. اگر مطمئن نیستید، نمره پایین‌تر را بدهید.' : 'You grade yourself, so be strict. If you are unsure, give the lower score.'}</div>
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button onClick={() => handleSelfScore(false)} className="py-2 rounded-lg border border-red-400 text-red-600 text-sm font-semibold">
                    {isFa ? 'پاسخ نادرست (۰)' : 'Incorrect (0)'}
                  </button>
                  <button onClick={() => handleSelfScore(true)} className="py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold">
                    {isFa ? 'پاسخ درست (۱)' : 'Correct (1)'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {useMcq && revealed && (
          <div className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${isDarkPlate ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white'}`}>
            <div className="text-xs opacity-85 max-w-md">{isFa ? current.noteFa : current.noteEn}</div>
            <button onClick={advance} className={`px-4 py-2 rounded-lg text-xs font-medium ${isDarkPlate ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>
              {isFa ? 'پرسش بعدی' : 'Next Question'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
// ============================================================================
// PART 6: MAIN APPLICATION SHELL, DASHBOARD, BATTERY ENGINE & ANALYTICS
// ============================================================================

// Keeps only well-formed saved records, so an old save or a hand-edited backup cannot break the dashboard.
function cleanSessions(list: unknown): SessionRecord[] {
  if (!Array.isArray(list)) return [];
  return (list as SessionRecord[])
    .filter((x) =>
      !!x && typeof x === 'object' && typeof x.subtestId === 'string' && x.subtestId in SUBTESTS &&
      Number.isFinite(x.rawScore) && Number.isFinite(x.maxRaw) && x.maxRaw > 0 && Number.isFinite(x.timestamp)
    )
    .sort((a, b) => a.timestamp - b.timestamp);
}

function cleanMastery(list: unknown): MasteryItem[] {
  if (!Array.isArray(list)) return [];
  return (list as MasteryItem[]).filter((m) =>
    !!m && typeof m === 'object' && typeof m.itemId === 'string' &&
    (m.subtestId === 'similarities' || m.subtestId === 'vocabulary' || m.subtestId === 'information')
  );
}

function loadPersistedState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const rawSettings = { ...(parsed.settings || {}) } as Record<string, unknown>;
      delete rawSettings.numeralMode;
      return {
        settings: { ...DEFAULT_SETTINGS, ...(rawSettings as Partial<UserSettings>) },
        sessions: cleanSessions(parsed.sessions),
        masteryQueue: cleanMastery(parsed.masteryQueue),
      };
    }
  } catch {}
  return { settings: DEFAULT_SETTINGS, sessions: [], masteryQueue: [] };
}

function savePersistedState(state: PersistedState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

// "Pause & Check" (ADHD aid, Practice mode only): an answer is held for a short look and can still be changed
// before it is marked. This replaces the old 300 ms lock, which only delayed the answer and could not be undone.
function useCheckGate(active: boolean, armKey: string | number | null, ms = 1200): boolean {
  // The gate belongs to one exact pick. Whenever the pick changes, is cleared, or the next item starts, it is closed again.
  // It is reset while rendering, so there is never a frame in which an old "ready" is still showing.
  const [gate, setGate] = useState<{ key: string | number | null; ready: boolean }>({ key: null, ready: false });
  if (gate.key !== armKey) setGate({ key: armKey, ready: false });
  useEffect(() => {
    if (!active || armKey === null) return;
    const timer = window.setTimeout(() => setGate((g) => (g.key === armKey ? { key: g.key, ready: true } : g)), ms);
    return () => window.clearTimeout(timer);
  }, [active, armKey, ms]);
  return active && armKey !== null && gate.key === armKey && gate.ready;
}

// --- Exam Sim: look back at the items you missed (the exam itself never shows answers) ---
interface ReviewGroup { id: string; title: string | null; items: ReviewItem[] }

function ScaleRow({ left, right }: { left: WeightShapeId[]; right: WeightShapeId[] | null }) {
  return (
    <div className="flex items-center justify-center gap-2 flex-wrap" dir="ltr">
      <span className="flex items-center gap-0.5">{left.map((id, i) => <WeightShapeSvg key={i} id={id} size={18} />)}</span>
      <span className="font-mono text-xs opacity-60">=</span>
      {right
        ? <span className="flex items-center gap-0.5">{right.map((id, i) => <WeightShapeSvg key={i} id={id} size={18} />)}</span>
        : <span className="font-mono font-bold text-amber-600">?</span>}
    </div>
  );
}

function MissedReview({ groups, isFa, isDark }: { groups: ReviewGroup[]; isFa: boolean; isDark: boolean }) {
  const [open, setOpen] = useState(false);
  const f = (n: number | string) => fmtNum(n, isFa ? 'fa' : 'en');
  const total = groups.reduce((s, g) => s + g.items.length, 0);
  if (total === 0) return null;

  const box = isDark ? 'border-slate-700 bg-slate-900/60' : 'border-stone-200 bg-[#faf9f6]';
  const ringOf = (idx: number, right: number[], mine: number[]) =>
    right.includes(idx)
      ? `border-emerald-600 ring-2 ring-emerald-500 ${isDark ? 'bg-emerald-900/30' : 'bg-emerald-50'}`
      : mine.includes(idx)
        ? `border-red-500 ${isDark ? 'bg-red-900/30' : 'bg-red-50'}`
        : (isDark ? 'border-slate-700 bg-slate-800' : 'border-stone-300 bg-white');
  const nums = (a: number[]) => (a.length ? a.map((x) => f(x + 1)).join(isFa ? '، ' : ', ') : '—');

  const renderItem = (it: ReviewItem, key: string) => {
    const head = (
      <div className="text-xs font-mono opacity-60 mb-1.5">{isFa ? `آیتم ${f(it.n)}` : `Item ${f(it.n)}`}</div>
    );
    if (it.kind === 'mr') {
      const cols = it.item.layout === '1x5' ? 5 : it.item.layout === '2x2' ? 2 : 3;
      return (
        <div key={key} className={`p-3 rounded-lg border space-y-2.5 ${box}`} data-testid="review-item">
          {head}
          <div className="grid gap-1 mx-auto w-fit" dir="ltr" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {it.item.cells.map((c, i) => (
              <div key={i} className={`w-12 h-12 rounded border flex items-center justify-center ${isDark ? 'border-slate-700 bg-slate-900' : 'border-stone-200 bg-white'}`}>
                {c ? <MatrixCellSvg cell={c} size={40} dark={isDark} /> : <span className="font-mono font-bold text-amber-600">?</span>}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-5 gap-1.5 max-w-sm mx-auto" dir="ltr">
            {it.item.options.map((o, i) => (
              <div key={i} className={`p-1 rounded border flex flex-col items-center ${ringOf(i, [it.item.correctIndex], [it.picked])}`}>
                <span className="text-[10px] font-mono opacity-60">{f(i + 1)}</span>
                <MatrixCellSvg cell={o} size={38} dark={isDark} />
              </div>
            ))}
          </div>
          <div className="text-xs">{isFa ? `پاسخ شما: گزینه ${f(it.picked + 1)} • پاسخ درست: گزینه ${f(it.item.correctIndex + 1)}` : `Your answer: option ${f(it.picked + 1)} • Correct: option ${f(it.item.correctIndex + 1)}`}</div>
          <div className="text-xs opacity-80 leading-relaxed">{isFa ? it.item.ruleFa : it.item.ruleEn}</div>
        </div>
      );
    }
    if (it.kind === 'fw') {
      return (
        <div key={key} className={`p-3 rounded-lg border space-y-2.5 ${box}`} data-testid="review-item">
          {head}
          <div className="space-y-1.5">
            {it.item.scales.map((sc, i) => <ScaleRow key={i} left={sc.left} right={sc.right} />)}
            <ScaleRow left={it.item.targetLeft} right={null} />
          </div>
          <div className="grid grid-cols-5 gap-1.5 max-w-sm mx-auto" dir="ltr">
            {it.item.options.map((pan, i) => (
              <div key={i} className={`p-1.5 rounded border flex flex-col items-center gap-1 ${ringOf(i, [it.item.correctIndex], it.picked >= 0 ? [it.picked] : [])}`}>
                <span className="text-[10px] font-mono opacity-60">{f(i + 1)}</span>
                <span className="flex flex-wrap justify-center gap-0.5">{pan.map((id, j) => <WeightShapeSvg key={j} id={id} size={16} />)}</span>
              </div>
            ))}
          </div>
          <div className="text-xs">
            {isFa
              ? `${it.timedOut ? 'زمان تمام شد' : `پاسخ شما: گزینه ${f(it.picked + 1)}`} • پاسخ درست: گزینه ${f(it.item.correctIndex + 1)}`
              : `${it.timedOut ? 'Time ran out' : `Your answer: option ${f(it.picked + 1)}`} • Correct: option ${f(it.item.correctIndex + 1)}`}
          </div>
          <div className="text-xs opacity-80 leading-relaxed">{isFa ? it.item.walkthroughFa : it.item.walkthroughEn}</div>
        </div>
      );
    }
    if (it.kind === 'vp') {
      const p = it.puzzle;
      return (
        <div key={key} className={`p-3 rounded-lg border space-y-2.5 ${box}`} data-testid="review-item">
          {head}
          <div className="flex justify-center">
            <div className={`p-2 rounded-lg border ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}>
              <TriangleLatticeSvg coords={p.targetCoords} gridN={p.gridN} size={96} fill={isDark ? '#e2e8f0' : '#1e293b'} stroke={isDark ? '#0f172a' : '#ffffff'} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 max-w-sm mx-auto" dir="ltr">
            {p.options.map((o, i) => (
              <div key={i} className={`relative p-1.5 rounded border flex flex-col items-center ${ringOf(i, p.solutionIndices, it.picks)}`}>
                <span className="absolute top-0.5 left-1.5 text-[10px] font-mono opacity-60">{f(i + 1)}</span>
                <TriangleLatticeSvg coords={o.coords} gridN={o.gridN} size={60} fill={isDark ? '#cbd5e1' : '#334155'} centerInBox />
              </div>
            ))}
          </div>
          <div className="text-xs">
            {isFa
              ? `${it.timedOut ? 'زمان تمام شد' : `قطعه‌های شما: ${nums(it.picks)}`} • قطعه‌های درست: ${nums(p.solutionIndices)}`
              : `${it.timedOut ? 'Time ran out' : `Your pieces: ${nums(it.picks)}`} • Correct pieces: ${nums(p.solutionIndices)}`}
          </div>
        </div>
      );
    }
    return (
      <div key={key} className={`p-3 rounded-lg border space-y-1.5 ${box}`} data-testid="review-item">
        {head}
        <div className="text-sm leading-relaxed">{isFa ? it.item.promptFa : it.item.promptEn}</div>
        <div className="text-xs">
          {isFa
            ? `پاسخ شما: ${it.typed ? f(it.typed) : 'بدون پاسخ'}${it.timedOut ? ' (زمان تمام شد)' : ''} • پاسخ درست: ${f(it.item.answer)}`
            : `Your answer: ${it.typed || 'no answer'}${it.timedOut ? ' (time ran out)' : ''} • Correct: ${f(it.item.answer)}`}
        </div>
        <div className="text-xs opacity-80 leading-relaxed">
          <strong>{isFa ? 'ترفند محاسبه ذهنی: ' : 'Mental-Math Shortcut: '}</strong>
          {isFa ? it.item.shortcutFa : it.item.shortcutEn}
        </div>
      </div>
    );
  };

  return (
    <div className={`rounded-xl border ${isDark ? 'border-sky-800/60 bg-sky-950/20' : 'border-sky-300 bg-sky-50/50'}`} data-testid="missed-review">
      <button
        onClick={() => setOpen((v) => !v)}
        data-testid="review-toggle"
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 p-3.5 text-start"
      >
        <span className="text-sm font-semibold">
          {isFa ? `مرور ${f(total)} مورد اشتباه` : `Review ${f(total)} missed item${total === 1 ? '' : 's'}`}
        </span>
        <span className="text-xs opacity-70">{open ? (isFa ? 'بستن' : 'Hide') : (isFa ? 'نمایش' : 'Show')}</span>
      </button>
      {open && (
        <div className="px-3.5 pb-3.5 space-y-4">
          <p className="text-xs opacity-80 leading-relaxed">
            {isFa
              ? 'در حالت آزمون، پاسخ درست حین کار نشان داده نمی‌شود. حالا می‌توانید ببینید کجا اشتباه کردید. سبز پاسخ درست است و قرمز انتخاب شما.'
              : 'Exam Sim never shows answers while you work. Here is where you went wrong. Green is the right answer, red is your pick.'}
          </p>
          {groups.map((g) => (
            <div key={g.id} className="space-y-2.5">
              {g.title && <div className="text-xs font-semibold">{g.title}</div>}
              {g.items.map((it, i) => renderItem(it, `${g.id}_${i}`))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CheckBar({ isFa, summary, ready, onLock }: { isFa: boolean; summary: string; ready: boolean; onLock: () => void }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs" data-testid="check-bar">
      <span className="opacity-80">{summary}</span>
      <button
        onClick={onLock}
        disabled={!ready}
        data-testid="lock-in"
        className={`px-4 py-2 rounded-lg font-medium ${ready ? 'bg-amber-600 text-white' : 'bg-stone-300 text-stone-600 cursor-wait'}`}
      >
        {ready ? (isFa ? 'قطعی کن' : 'Lock it in') : (isFa ? 'یک نگاه دیگر…' : 'One more look…')}
      </button>
    </div>
  );
}

// --- Friendly names for the six areas (the test-style codes stay as a small tag) ---
const AREA_LABELS: Record<IndexKey, { en: string; fa: string }> = {
  VCI: { en: 'Verbal', fa: 'کلامی' },
  VSI: { en: 'Visual-spatial', fa: 'دیداری-فضایی' },
  PRI: { en: 'Visual reasoning', fa: 'استدلال دیداری' },
  FRI: { en: 'Fluid reasoning', fa: 'استدلال سیال' },
  WMI: { en: 'Working memory', fa: 'حافظه کاری' },
  PSI: { en: 'Speed', fa: 'سرعت پردازش' },
};

function Sparkline({ values, isDark }: { values: number[]; isDark: boolean }) {
  if (values.length < 2) return null;
  const w = 56, h = 16, pad = 2;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - 2 * pad);
    const y = h - pad - ((Math.max(1, Math.min(19, v)) - 1) / 18) * (h - 2 * pad);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="inline-block align-middle" data-testid="sparkline">
      <polyline points={pts.join(' ')} fill="none" stroke={isDark ? '#34d399' : '#059669'} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// The last 7 days as dots: a quick, honest view of consistency.
function WeekDots({ sessions, lang, isDark }: { sessions: SessionRecord[]; lang: Lang; isDark: boolean }) {
  const isFa = lang === 'fa';
  const days: { key: string; on: boolean }[] = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = d.toDateString();
    days.push({ key, on: sessions.some((x) => new Date(x.timestamp).toDateString() === key) });
  }
  const active = days.filter((d) => d.on).length;
  const weekSessions = sessions.filter((x) => Date.now() - x.timestamp < 7 * 86400000).length;
  return (
    <div className="text-xs space-y-1.5 shrink-0" data-testid="week-dots">
      <div className="font-mono uppercase tracking-wider opacity-60">{isFa ? 'هفته اخیر' : 'LAST 7 DAYS'}</div>
      <div className="flex items-center gap-1.5" dir="ltr">
        {days.map((d) => (
          <span key={d.key} className={`w-3.5 h-3.5 rounded-full border ${d.on ? 'bg-emerald-600 border-emerald-600' : (isDark ? 'border-slate-600' : 'border-stone-300')}`} />
        ))}
      </div>
      <div className="opacity-75">
        {isFa
          ? `${fmtNum(weekSessions, 'fa')} جلسه در ${fmtNum(active, 'fa')} روز`
          : `${weekSessions} session${weekSessions === 1 ? '' : 's'} on ${active} day${active === 1 ? '' : 's'}`}
      </div>
    </div>
  );
}

// Plain-language feedback built only from numbers the exercise really measured.
function coachNotes(rec: SessionRecord, level: number, prevLevel: number | null, isFa: boolean): string[] {
  const f = (n: number | string) => fmtNum(n, isFa ? 'fa' : 'en');
  const notes: string[] = [];
  if (prevLevel === null) {
    notes.push(isFa
      ? 'این اولین اجرای شما در این تمرین است. همین نقطه شروع شماست و اجراهای بعدی با آن مقایسه می‌شوند.'
      : 'This is your first run of this exercise. It is your starting point; later runs are compared with it.');
  } else if (level > prevLevel) {
    const d = level - prevLevel;
    notes.push(isFa ? `نسبت به دفعه قبل ${f(d)} سطح بالاتر رفتید.` : `Up ${d} level${d === 1 ? '' : 's'} from your last run of this exercise.`);
  } else if (level === prevLevel) {
    notes.push(isFa
      ? 'هم‌سطح دفعه قبل. ثبات هم ارزشمند است؛ دفعه بعد یکی را هدف بگیرید: دقت بیشتر یا سرعت بیشتر.'
      : 'Same level as last time. Steady is fine; next time aim at one thing: more accuracy or more speed.');
  } else {
    notes.push(isFa
      ? 'کمی پایین‌تر از دفعه قبل. نوسان طبیعی است (خواب، حال و حوصله، حواس‌پرتی). به روند چند جلسه نگاه کنید، نه یک اجرا.'
      : 'A little below last time. Ups and downs are normal (sleep, mood, a wandering mind). Look at the trend over several runs, not one.');
  }

  if (rec.discontinued) {
    notes.push(isFa
      ? 'اجرا پس از چند اشتباه پیاپی زودتر پایان یافت (همان قانون توقفی که آزمون‌های واقعی دارند). همین تمرین را در حالت آموزشی و با سرعت خودتان امتحان کنید.'
      : 'The run ended early after several misses in a row (the same stop rule real tests use). Try this exercise in Practice mode to go at your own pace.');
  }
  if (typeof rec.fastErrorRate === 'number' && rec.fastErrorRate >= 40 && notes.length < 3) {
    notes.push(isFa
      ? 'بسیاری از اشتباه‌های شما سریع و بدون مکث بودند. پیش از پاسخ دادن یک مکث کوتاه برای بازبینی معمولاً کمک می‌کند (گزینه «مکث و بازبینی» در ابزارهای توجه).'
      : 'Many of your mistakes were quick ones. A short pause to check before answering usually helps (the Pause & Check option in the ADHD tools does this).');
  }
  if (rec.wmiErrors && notes.length < 3) {
    const entries = (Object.keys(rec.wmiErrors) as WmiErrorType[]).map((k) => [k, rec.wmiErrors![k]] as const).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
    if (entries.length > 0) {
      const k = entries[0][0];
      const tip: Record<WmiErrorType, { en: string; fa: string }> = {
        omission: {
          en: 'Most slips were a dropped digit. Group digits like a phone number (three at a time).',
          fa: 'بیشتر خطاها جا افتادن رقم بود. رقم‌ها را مثل شماره تلفن گروه‌بندی کنید (مثلاً سه‌تا سه‌تا).',
        },
        transposition: {
          en: 'Most slips were order swaps. Repeat the sequence in your head with a steady rhythm.',
          fa: 'بیشتر خطاها جابه‌جایی ترتیب بود. دنباله را با یک ریتم ثابت در ذهن تکرار کنید.',
        },
        primacy_drop: {
          en: 'You tend to lose the first digits. Repeat the first few to yourself once while the rest arrive.',
          fa: 'رقم‌های اول را بیشتر از دست می‌دهید. هنگام شنیدن بقیه، چند رقم اول را یک بار در ذهن تکرار کنید.',
        },
        recency_drop: {
          en: 'You tend to lose the last digits. Run through the sequence quickly right after it ends, then answer.',
          fa: 'رقم‌های آخر را بیشتر از دست می‌دهید. بلافاصله بعد از پایان دنباله آن را سریع در ذهن مرور کنید و بعد پاسخ بدهید.',
        },
        intrusion: {
          en: 'Some wrong digits slipped in. Say the sequence once in your head and check each digit before you answer.',
          fa: 'چند رقم اشتباه وارد پاسخ شد. پیش از پاسخ، دنباله را یک بار در ذهن بگویید و هر رقم را بسنجید.',
        },
      };
      notes.push(isFa ? tip[k].fa : tip[k].en);
    }
  }
  const dec = rec.decayBuckets;
  if (dec && dec.length >= 3 && notes.length < 3) {
    const first = dec[0], last = dec[dec.length - 1];
    if (first.attempts >= 3 && last.attempts >= 3) {
      if (first.accuracy - last.accuracy >= 15) {
        notes.push(isFa
          ? 'دقت شما در پایان جلسه افت کرد. جلسه‌های کوتاه‌تر و پرتکرارتر یا یک استراحت میانه‌کار را امتحان کنید.'
          : 'Your accuracy dropped toward the end. Try shorter, more frequent sessions, or a short break halfway.');
      } else if (last.accuracy - first.accuracy >= 15) {
        notes.push(isFa
          ? 'در طول جلسه گرم شدید و بهتر شدید. پیش از اجرای جدی، یک دور گرم‌کردن کوتاه می‌تواند مفید باشد.'
          : 'You warmed up and got better as you went. A short warm-up round before a serious run may help.');
      }
    }
  }
  return notes.slice(0, 3);
}

// --- 20-Second ADHD Decompression Breather Between Full Battery Subtests ---
function BatteryBreather({
  nextSubtestId,
  lang,
  isDark,
  onContinue,
}: {
  nextSubtestId: SubtestId;
  lang: Lang;
  isDark: boolean;
  onContinue: () => void;
}) {
  const isFa = lang === 'fa';
  const f = (n: number | string) => fmtNum(n, lang);
  const [sec, setSec] = useState(20);
  const { safeSetInterval, clearAll } = useSafeTimers();

  useEffect(() => {
    safeSetInterval(() => {
      setSec((prev) => {
        if (prev <= 1) {
          clearAll();
          onContinue();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return clearAll;
  }, [clearAll, onContinue, safeSetInterval]);

  return (
    <div className={`max-w-lg mx-auto my-8 p-6 rounded-xl border text-center space-y-4 ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-300 text-stone-900'}`}>
      <div className="text-xs uppercase tracking-wider font-mono text-amber-600">
        {isFa ? 'تنفس و بازیابی ۲۰ ثانیه‌ای (ابزارهای توجه)' : '20-SECOND DECOMPRESSION RESET (ADHD COVERAGE)'}
      </div>
      <div className="font-mono text-5xl font-bold" dir={isFa ? 'rtl' : 'ltr'}>{f(sec)}{isFa ? ' ث' : 's'}</div>
      <p className="text-sm opacity-80">
        {isFa
          ? `شانه‌ها را رها کنید و یک نفس عمیق بکشید. خرده‌آزمون بعدی: ${SUBTESTS[nextSubtestId].faName}`
          : `Unclench your shoulders and take a slow breath. Up next: ${SUBTESTS[nextSubtestId].enName}`}
      </p>
      <button onClick={onContinue} className="px-5 py-2 rounded-lg bg-stone-900 text-white dark:bg-emerald-600 text-sm font-medium">
        {isFa ? 'شروع فوری خرده‌آزمون بعدی' : 'Skip Breather & Continue'}
      </button>
    </div>
  );
}

export default function App() {
  const [persisted, setPersisted] = useState<PersistedState>(() => loadPersistedState());
  const { settings, sessions, masteryQueue } = persisted;
  const { edition, mode, ageBand, adhdCoverage, impulseBrake, focusTunnel, hiddenTimer, acousticMode, lang, theme, darkPlates, statsSource } = settings;

  const isFa = lang === 'fa';
  const isDark = theme === 'dark';
  const isDarkPlate = isDark && darkPlates;
  const f = useCallback((n: number | string) => fmtNum(n, lang), [lang]);

  const [activeSubtest, setActiveSubtest] = useState<SubtestId | null>(null);
  const [lastResult, setLastResult] = useState<SessionRecord | null>(null);
  const [reviewMap, setReviewMap] = useState<Record<string, ReviewItem[]>>({}); // Exam Sim missed items, by session id (memory only)
  const [battery, setBattery] = useState<BatteryRunState | null>(null);
  const [showBatteryReport, setShowBatteryReport] = useState<SessionRecord[] | null>(null);
  const [showAdhdInfo, setShowAdhdInfo] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showNoticeDetails, setShowNoticeDetails] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { safeSetTimeout: safeAppTimeout } = useSafeTimers();

  // Close ADHD Info modal on Escape key
  useEffect(() => {
    if (!showAdhdInfo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdhdInfo(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAdhdInfo]);

  // Persist to localStorage
  useEffect(() => {
    savePersistedState(persisted);
  }, [persisted]);

  // Start every exercise at the top so the sticky header never covers its timer bar
  useEffect(() => {
    if (activeSubtest) window.scrollTo({ top: 0, left: 0 });
  }, [activeSubtest]);

  // Inject Google Fonts cleanly (skipped when the host page serves the fonts itself: <html data-fonts="local">)
  useEffect(() => {
    const id = 'wais-google-fonts';
    if (document.documentElement.getAttribute('data-fonts') === 'local') return;
    if (!document.getElementById(id)) {
      const link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&family=Vazirmatn:wght@400;500;600;700&display=swap';
      document.head.appendChild(link);
    }
  }, []);

  // Acoustic Anchor Engine Sync
  useEffect(() => {
    if (adhdCoverage && acousticMode !== 'off') {
      acousticEngine.setMode(acousticMode);
    } else {
      acousticEngine.stop();
    }
    return () => acousticEngine.stop();
  }, [adhdCoverage, acousticMode]);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setPersisted((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    safeAppTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3200);
  }, [safeAppTimeout]);

  const handleRecordMastery = useCallback((subtestId: VerbalKind, itemId: string, score: number) => {
    setPersisted((prev) => ({
      ...prev,
      masteryQueue: applyMastery(prev.masteryQueue, subtestId, itemId, score, prev.settings.lang),
    }));
  }, []);

  // Levels (1-19) for the chosen age range, rebuilt from the saved raw scores so changing the age range updates everything.
  // Verbal exercises are tracked per language, because the English and Persian items are different sets.
  type SubStat = {
    latestScaled: number; bestScaled: number; firstScaled: number; count: number;
    lastRaw: number; lastAcc: number; fastErr?: number; history: number[]; lastTs: number;
  };
  const subtestStats = useMemo(() => {
    const map: Partial<Record<SubtestId, SubStat>> = {};
    for (const id of SUBTEST_ORDER) {
      let list = sessions.filter((x) => x.subtestId === id);
      if (id === 'similarities' || id === 'vocabulary' || id === 'information') {
        list = list.filter((x) => !x.lang || x.lang === lang);
      }
      if (statsSource === 'exam') list = list.filter((x) => x.mode === 'exam');
      else if (statsSource === 'practice') list = list.filter((x) => x.mode === 'training');
      if (list.length === 0) continue;
      const levels = list.map((x) => computeScaledScore(id, x.rawScore, ageBand, x.maxRaw));
      const latest = list[list.length - 1];
      map[id] = {
        bestScaled: Math.max(...levels),
        latestScaled: levels[levels.length - 1],
        firstScaled: levels[0],
        count: list.length,
        lastRaw: latest.rawScore,
        lastAcc: latest.accuracy,
        fastErr: latest.fastErrorRate,
        history: levels.slice(-8),
        lastTs: latest.timestamp,
      };
    }
    return map;
  }, [sessions, ageBand, lang, statsSource]);

  // Exercises that belong to the chosen layout (WAIS-IV style hides the ones only the newer layout has)
  const editionExercises = useMemo(
    () => SUBTEST_ORDER.filter((id) => !(edition === 'WAIS-IV' && SUBTESTS[id].wais4Role === 'wais5_only')),
    [edition]
  );

  // Area levels: the plain average of the latest levels of the exercises in that area
  const activeIndices = useMemo(() => getEditionIndices(edition), [edition]);

  const indexScores = useMemo(() => {
    const res: Record<string, { score: number | null; completed: number; total: number }> = {};
    for (const idx of activeIndices) {
      const subs = getIndexSubtests(edition, idx);
      const vals = subs.map((id) => subtestStats[id]?.latestScaled).filter((v): v is number => v !== undefined);
      res[idx] = { score: averageLevel(vals), completed: vals.length, total: subs.length };
    }
    return res;
  }, [activeIndices, edition, subtestStats]);

  const overallSummary = useMemo(() => {
    const vals = editionExercises.map((id) => subtestStats[id]?.latestScaled).filter((v): v is number => v !== undefined);
    return { score: averageLevel(vals), completed: vals.length, total: editionExercises.length };
  }, [editionExercises, subtestStats]);

  // Axes with no data sit at the centre (0) instead of pretending to be average
  const radarData = useMemo(() => {
    return activeIndices.map((idx) => ({
      index: isFa ? AREA_LABELS[idx].fa : AREA_LABELS[idx].en,
      score: indexScores[idx]?.score ?? 0,
    }));
  }, [activeIndices, indexScores, isFa]);

  // Coach's pick. Rules, in plain view:
  //  1. Exercises you have not tried yet come first (a first run gives you a starting point), in an order that mixes the areas.
  //  2. After that: the lowest level wins, with a bonus for exercises you have not practiced in a while,
  //     and never the exercise you just did.
  const COACH_ORDER: SubtestId[] = [
    'matrix_reasoning', 'digit_span', 'similarities', 'coding', 'block_design', 'figure_weights',
    'arithmetic', 'visual_puzzles', 'vocabulary', 'symbol_search', 'running_digits', 'information',
  ];
  const coachPick = useMemo((): { id: SubtestId; reasonEn: string; reasonFa: string } => {
    const candidates = COACH_ORDER.filter((id) => editionExercises.includes(id));
    const untested = candidates.filter((id) => !subtestStats[id]);
    if (untested.length > 0) {
      return {
        id: untested[0],
        reasonEn: `You have not tried this one yet (${untested.length} of ${candidates.length} exercises are still new to you). A first run sets your starting point so your progress can be tracked.`,
        reasonFa: `هنوز این تمرین را امتحان نکرده‌اید (${f(untested.length)} از ${f(candidates.length)} تمرین هنوز برایتان تازه است). اولین اجرا نقطه شروع شما را مشخص می‌کند تا پیشرفت‌تان قابل پیگیری شود.`,
      };
    }
    const lastDone = sessions.length > 0 ? sessions[sessions.length - 1].subtestId : null;
    let bestId = candidates[0];
    let bestPrio = -Infinity;
    for (const id of candidates) {
      const st = subtestStats[id]!;
      const days = Math.min(14, (Date.now() - st.lastTs) / 86400000);
      const prio = (19 - st.latestScaled) + (days / 14) * 3 - (id === lastDone && candidates.length > 1 ? 100 : 0);
      if (prio > bestPrio) { bestPrio = prio; bestId = id; }
    }
    const st = subtestStats[bestId]!;
    const days = Math.floor((Date.now() - st.lastTs) / 86400000);
    return {
      id: bestId,
      reasonEn: `Level ${st.latestScaled}/19 is among your lowest${days >= 2 ? `, and you last practiced it ${days} days ago` : ''}. Working steadily on weaker areas is a sensible way to improve at them. (Practice makes you better at these tasks; it has not been shown to raise general intelligence.)`,
      reasonFa: `سطح ${f(st.latestScaled)} از ۱۹ جزو پایین‌ترین سطح‌های شماست${days >= 2 ? ` و ${f(days)} روز پیش آن را تمرین کرده‌اید` : ''}. تمرین منظم روی بخش‌های ضعیف‌تر راه معقولی برای بهتر شدن در آنهاست. (تمرین شما را در همین تکالیف بهتر می‌کند؛ بالا رفتن هوش عمومی با آن ثابت نشده است.)`,
    };
  }, [editionExercises, f, sessions, subtestStats]);

  // Feedback for the session that was just saved
  const lastResultInfo = useMemo(() => {
    if (!lastResult) return null;
    const level = computeScaledScore(lastResult.subtestId, lastResult.rawScore, ageBand, lastResult.maxRaw);
    const verbal = lastResult.subtestId === 'similarities' || lastResult.subtestId === 'vocabulary' || lastResult.subtestId === 'information';
    const earlier = sessions.filter((x) =>
      x.subtestId === lastResult.subtestId && x.timestamp < lastResult.timestamp && x.id !== lastResult.id &&
      (!verbal || !x.lang || x.lang === lang)
    );
    const prev = earlier.length > 0 ? earlier[earlier.length - 1] : null;
    const prevLevel = prev ? computeScaledScore(prev.subtestId, prev.rawScore, ageBand, prev.maxRaw) : null;
    return { level, prevLevel, notes: coachNotes(lastResult, level, prevLevel, isFa) };
  }, [lastResult, sessions, ageBand, lang, isFa]);

  // Handle Subtest Completion (Standalone or Full Battery)
  const handleSubtestComplete = useCallback((record: SessionRecord, review?: ReviewItem[]) => {
    if (review && review.length > 0) {
      setReviewMap((m) => Object.fromEntries(Object.entries({ ...m, [record.id]: review }).slice(-30)));
    }
    setPersisted((prev) => ({
      ...prev,
      sessions: [...prev.sessions, { ...record, lang: record.lang ?? prev.settings.lang }],
    }));
    setActiveSubtest(null);

    if (battery && battery.active) {
      const nextResults = [...battery.results, record];
      const nextIdx = battery.currentIndex + 1;
      if (nextIdx >= battery.queue.length) {
        setBattery(null);
        setShowBatteryReport(nextResults);
      } else {
        setBattery({
          ...battery,
          currentIndex: nextIdx,
          results: nextResults,
          inBreather: adhdCoverage,
        });
        if (!adhdCoverage) {
          setActiveSubtest(battery.queue[nextIdx]);
        }
      }
    } else {
      setLastResult(record);
    }
  }, [adhdCoverage, battery]);

  const handleExitSubtest = useCallback(() => {
    setActiveSubtest(null);
    setBattery(null);
  }, []);

  const startBattery = (type: BatteryRunState['type']) => {
    const queue = getFullBatteryQueue(type);
    setLastResult(null);
    setShowBatteryReport(null);
    setBattery({
      active: true,
      type,
      queue,
      currentIndex: 0,
      results: [],
      inBreather: false,
    });
    setActiveSubtest(queue[0]);
  };

  // JSON Export / Import
  const handleExportJson = () => {
    try {
      const blob = new Blob([JSON.stringify(persisted, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wais_trainer_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(isFa ? 'فایل پشتیبان دانلود شد.' : 'Backup JSON exported.');
    } catch {
      showToast(isFa ? 'خطا در خروجی گرفتن.' : 'Export failed.');
    }
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<PersistedState>;
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid');
        setPersisted({
          settings: {
            ...DEFAULT_SETTINGS,
            ...(() => {
              const rs = { ...(parsed.settings || {}) } as Record<string, unknown>;
              delete rs.numeralMode;
              return rs as Partial<UserSettings>;
            })(),
          },
          sessions: cleanSessions(parsed.sessions),
          masteryQueue: cleanMastery(parsed.masteryQueue),
        });
        showToast(isFa ? 'داده‌ها با موفقیت بازیابی شدند.' : 'Backup imported successfully.');
      } catch {
        showToast(isFa ? 'فایل پشتیبان نامعتبر است.' : 'Invalid JSON backup file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleResetAll = () => {
    setPersisted({ settings: DEFAULT_SETTINGS, sessions: [], masteryQueue: [] });
    setReviewMap({});
    setShowResetModal(false);
    setLastResult(null);
    setShowBatteryReport(null);
    showToast(isFa ? 'تمام سوابق و تنظیمات بازنشانی شد.' : 'All records and settings reset.');
  };

  const rootBg = isDark ? 'bg-[#0f1117] text-slate-100' : 'bg-[#f4f3ee] text-[#111827]';
  const cardBg = isDark ? 'bg-[#161922] border-slate-800' : 'bg-white border-stone-300/90';
  const dimChrome = Boolean(activeSubtest && adhdCoverage && focusTunnel);

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className={`${isDark ? 'dark' : ''} min-h-screen transition-colors ${rootBg}`}
      style={{ fontFamily: isFa ? "'Vazirmatn', 'Inter', sans-serif" : "'Inter', 'Vazirmatn', sans-serif" }}
    >
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .print-sheet, .print-sheet * { visibility: visible; }
          .print-sheet { position: absolute; left: 0; top: 0; width: 100%; border: none !important; box-shadow: none !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* TOP CLINICAL CONFIGURATION HEADER */}
      <header className={`sticky top-0 z-30 border-b backdrop-blur-md transition-opacity ${isDark ? 'bg-[#0f1117]/90 border-slate-800' : 'bg-[#faf9f6]/95 border-stone-300'} ${dimChrome ? 'opacity-20 hover:opacity-100' : ''}`}>
        <div className="max-w-7xl mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand */}
          <button
            onClick={() => { setActiveSubtest(null); setBattery(null); setLastResult(null); }}
            className="flex items-center gap-2.5 text-start"
          >
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center border ${isDark ? 'bg-slate-800 border-slate-700 text-emerald-400' : 'bg-stone-900 border-stone-900 text-white'}`}>
              <Brain className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-tight tracking-tight">
                {isFa ? 'مربی شناختی' : 'Cognitive Coach'}
              </div>
              <div className="text-[10px] font-mono opacity-60">
                {isFa ? `چیدمان ${editionLabel(edition, true)} • سن ${f(ageBand)}` : `${edition} layout • Age ${f(ageBand)}`}
              </div>
            </div>
          </button>

          {/* Core Controls */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
            {/* Edition Switcher */}
            <div className={`inline-flex rounded-lg border p-0.5 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-stone-300 bg-stone-100'}`} dir="ltr">
              {(['WAIS-5', 'WAIS-IV'] as Edition[]).map((ed) => (
                <button
                  key={ed}
                  onClick={() => updateSettings({ edition: ed })}
                  className={`px-2.5 py-1 rounded-md font-mono font-semibold transition-colors ${
                    edition === ed
                      ? (isDark ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white')
                      : 'opacity-65 hover:opacity-100'
                  }`}
                >
                  {editionLabel(ed, isFa)}
                </button>
              ))}
            </div>

            {/* Practice Mode Switcher */}
            <div className={`inline-flex rounded-lg border p-0.5 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-stone-300 bg-stone-100'}`}>
              <button
                onClick={() => updateSettings({ mode: 'training' })}
                className={`px-2.5 py-1 rounded-md font-medium ${mode === 'training' ? (isDark ? 'bg-slate-700 text-white' : 'bg-white text-stone-900 shadow-xs') : 'opacity-65'}`}
              >
                {isFa ? 'آموزشی' : 'Practice'}
              </button>
              <button
                onClick={() => updateSettings({ mode: 'exam' })}
                className={`px-2.5 py-1 rounded-md font-medium ${mode === 'exam' ? (isDark ? 'bg-amber-700 text-white' : 'bg-stone-900 text-white') : 'opacity-65'}`}
              >
                {isFa ? 'شبیه‌ساز آزمون' : 'Exam Sim'}
              </button>
            </div>

            {/* Normative Age Band */}
            <select
              value={ageBand}
              onChange={(e) => updateSettings({ ageBand: e.target.value as AgeBand })}
              aria-label={isFa ? 'بازه سنی برای تخمین سطح' : 'Age range used to estimate levels'}
              className={`px-2 py-1.5 rounded-lg border font-mono text-xs outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-300 text-stone-900'}`}
            >
              {AGE_BANDS.map((band) => (
                <option key={band} value={band}>
                  {isFa ? `سن ${f(band)}` : `Age ${f(band)}`}
                </option>
              ))}
            </select>

            {/* ADHD Coverage Toggle + Info Popover */}
            <div className="relative flex items-center">
              <button
                onClick={() => updateSettings({ adhdCoverage: !adhdCoverage })}
                className={`px-2.5 py-1.5 rounded-s-lg border font-medium flex items-center gap-1.5 transition-colors ${
                  adhdCoverage
                    ? 'bg-amber-600 border-amber-600 text-white'
                    : (isDark ? 'bg-slate-900 border-slate-700 text-slate-300' : 'bg-white border-stone-300 text-stone-700')
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>{isFa ? `ابزارهای توجه: ${adhdCoverage ? 'فعال' : 'غیرفعال'}` : `ADHD: ${adhdCoverage ? 'ON' : 'OFF'}`}</span>
              </button>
              <button
                onClick={() => setShowAdhdInfo((v) => !v)}
                aria-label={isFa ? 'راهنمای ابزارهای توجه' : 'ADHD Coverage Info'}
                className={`px-1.5 py-1.5 rounded-e-lg border border-s-0 ${
                  adhdCoverage
                    ? 'bg-amber-700 border-amber-600 text-white'
                    : (isDark ? 'bg-slate-900 border-slate-700 text-slate-400' : 'bg-white border-stone-300 text-stone-500')
                }`}
              >
                <Info className="w-3.5 h-3.5" />
              </button>

            </div>

            {/* Language picker (shows the language you are using; changeable only between exercises) */}
            <select
              value={lang}
              onChange={(e) => updateSettings({ lang: e.target.value === 'fa' ? 'fa' : 'en' })}
              disabled={activeSubtest !== null}
              aria-label={isFa ? 'زبان' : 'Language'}
              data-testid="lang-select"
              title={activeSubtest !== null ? (isFa ? 'زبان را فقط بین تمرین‌ها می‌توان عوض کرد' : 'Language can only be changed between exercises') : (isFa ? 'زبان' : 'Language')}
              className={`px-2 py-1.5 rounded-lg border font-medium ${activeSubtest !== null ? 'opacity-40 cursor-not-allowed' : ''} ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-300 text-stone-800'}`}
            >
              <option value="en">English</option>
              <option value="fa">فارسی</option>
            </select>


            {/* Theme Toggle */}
            <button
              onClick={() => updateSettings({ theme: isDark ? 'paper' : 'dark' })}
              title={isFa ? 'تغییر پوسته کاغذی / تیره' : 'Toggle Paper / Dark theme'}
              className={`p-1.5 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700 text-amber-300' : 'bg-white border-stone-300 text-stone-700'}`}
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* ADHD Executive Toolbar & Dark Studio Stimulus Plate Toggle */}
        {(adhdCoverage || isDark) && (
          <div className={`border-t px-3 sm:px-5 py-1.5 text-xs ${isDark ? 'border-slate-800 bg-slate-900/70' : 'border-stone-200 bg-amber-50/60'}`}>
            <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-3">
              {adhdCoverage && (
                <>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={impulseBrake} onChange={(e) => updateSettings({ impulseBrake: e.target.checked })} />
                    <span title={isFa ? 'پیش از ثبت پاسخ در تمرین‌های استدلالی (حالت آموزشی)، یک نگاه دوباره دارید و هنوز می‌توانید پاسخ را عوض کنید.' : 'In the reasoning exercises (Practice mode) your pick is held for a short look, and you can still change it before it is marked.'}>{isFa ? 'مکث و بازبینی' : 'Pause & Check'}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={focusTunnel} onChange={(e) => updateSettings({ focusTunnel: e.target.checked })} />
                    <span>{isFa ? 'تونل تمرکز' : 'Focus Tunnel'}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={hiddenTimer} onChange={(e) => updateSettings({ hiddenTimer: e.target.checked })} />
                    <span>{isFa ? 'زمان‌سنج مخفی' : 'Hidden Timer'}</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 opacity-70" />
                    <select
                      value={acousticMode}
                      onChange={(e) => updateSettings({ acousticMode: e.target.value as UserSettings['acousticMode'] })}
                      className={`px-2 py-0.5 rounded border text-xs ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-stone-300'}`}
                    >
                      <option value="off">{isFa ? 'لنگر صوتی: خاموش' : 'Acoustic Anchor: Off'}</option>
                      <option value="brown">{isFa ? 'نویز قهوه‌ای آرام' : 'Soft Brown Noise'}</option>
                      <option value="metronome">{isFa ? 'مترونوم ریتمیک ۶۰ ضربه/دقیقه' : 'Rhythmic Metronome (60 BPM)'}</option>
                    </select>
                  </div>
                </>
              )}
              {isDark && (
                <label className="flex items-center gap-1.5 cursor-pointer ms-auto">
                  <input type="checkbox" checked={!darkPlates} onChange={(e) => updateSettings({ darkPlates: !e.target.checked })} />
                  <span>{isFa ? 'صفحه‌های محرک روشن' : 'Light stimulus plates'}</span>
                </label>
              )}
            </div>
          </div>
        )}
      </header>

      {/* MAIN CONTENT */}
      <main className="max-w-7xl mx-auto px-3 sm:px-5 py-6">
        {/* Battery Progress Strip */}
        {battery && battery.active && (
          <div className={`mb-4 px-4 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${cardBg}`}>
            <div className="font-semibold">
              {isFa
                ? `باتری کامل در حال اجرا: گام ${f(battery.currentIndex + 1)} از ${f(battery.queue.length)} (${SUBTESTS[battery.queue[battery.currentIndex]].faName})`
                : `Full Battery Active: Step ${f(battery.currentIndex + 1)} of ${f(battery.queue.length)} (${SUBTESTS[battery.queue[battery.currentIndex]].enName})`}
            </div>
            <button onClick={() => { setBattery(null); setActiveSubtest(null); }} className="text-red-600 hover:underline">
              {isFa ? 'لغو باتری' : 'Abort Battery'}
            </button>
          </div>
        )}

        {/* Active Battery Breather */}
        {battery && battery.active && battery.inBreather ? (
          <BatteryBreather
            nextSubtestId={battery.queue[battery.currentIndex]}
            lang={lang}
            isDark={isDark}
            onContinue={() => {
              setBattery((b) => (b ? { ...b, inBreather: false } : null));
              setActiveSubtest(battery.queue[battery.currentIndex]);
            }}
          />
        ) : activeSubtest ? (
          /* ACTIVE SUBTEST ADMINISTRATION */
          <div className="max-w-4xl mx-auto">
            {activeSubtest === 'coding' && <CodingSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'symbol_search' && <SymbolSearchSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'block_design' && <BlockDesignSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'visual_puzzles' && <VisualPuzzlesSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'matrix_reasoning' && <MatrixReasoningSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'figure_weights' && <FigureWeightsSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'digit_span' && <DigitSpanSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'running_digits' && <RunningDigitsSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'arithmetic' && <ArithmeticSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} />}
            {activeSubtest === 'similarities' && <VerbalRubricSubtest kind="similarities" settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} onRecordMastery={handleRecordMastery} masteryQueue={masteryQueue} />}
            {activeSubtest === 'vocabulary' && <VerbalRubricSubtest kind="vocabulary" settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} onRecordMastery={handleRecordMastery} masteryQueue={masteryQueue} />}
            {activeSubtest === 'information' && <InformationSubtest settings={settings} isDarkPlate={isDarkPlate} onComplete={handleSubtestComplete} onExit={handleExitSubtest} onRecordMastery={handleRecordMastery} masteryQueue={masteryQueue} />}
          </div>
        ) : (
          /* DASHBOARD & SCORE OPTIMIZATION HUB */
          <div className="space-y-6">
            {/* Post-Session Summary Card */}
            {lastResult && (
              <div className={`rounded-xl border p-5 space-y-4 ${cardBg}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono uppercase opacity-60">
                      {isFa ? 'جلسه ذخیره شد' : 'SESSION SAVED'}
                    </div>
                    <h3 className="text-lg font-bold">
                      {isFa ? SUBTESTS[lastResult.subtestId].faName : SUBTESTS[lastResult.subtestId].enName}
                      {lastResult.discontinued && (
                        <span className="ms-2 text-xs font-normal px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                          {isFa ? 'قانون توقف وکسلر اعمال شد' : 'WAIS Discontinue Rule Triggered'}
                        </span>
                      )}
                    </h3>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setActiveSubtest(lastResult.subtestId)} className="px-3.5 py-1.5 rounded-lg bg-stone-900 text-white dark:bg-emerald-600 text-xs font-medium">
                      {isFa ? 'تمرین مجدد' : 'Retry Subtest'}
                    </button>
                    <button onClick={() => setLastResult(null)} className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 text-xs">
                      {isFa ? 'بستن' : 'Dismiss'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className={`p-3 rounded-lg border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-stone-200 bg-[#faf9f6]'}`}>
                    <div className="text-[11px] opacity-65">{isFa ? 'نمره خام' : 'Raw Score'}</div>
                    <div className="text-xl font-mono font-bold" dir="ltr" style={{ unicodeBidi: 'isolate' }}>{f(lastResult.rawScore)} / {f(lastResult.maxRaw)}</div>
                  </div>
                  <div className={`p-3 rounded-lg border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-stone-200 bg-[#faf9f6]'}`}>
                    <div className="text-[11px] opacity-65">{isFa ? `سطح (برآورد برای سن ${f(ageBand)})` : `Level (estimate for age ${f(ageBand)})`}</div>
                    <div className="text-xl font-mono font-bold text-emerald-600 dark:text-emerald-400" dir="ltr" style={{ unicodeBidi: 'isolate' }} data-testid="result-level">
                      {f(lastResultInfo ? lastResultInfo.level : computeScaledScore(lastResult.subtestId, lastResult.rawScore, ageBand, lastResult.maxRaw))} / {f(19)}
                    </div>
                  </div>
                  <div className={`p-3 rounded-lg border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-stone-200 bg-[#faf9f6]'}`}>
                    <div className="text-[11px] opacity-65">{isFa ? 'دقت' : 'Accuracy'}</div>
                    <div className="text-xl font-mono font-bold" dir="ltr" style={{ unicodeBidi: 'isolate' }}>{f(lastResult.accuracy)}%</div>
                  </div>
                  <div className={`p-3 rounded-lg border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-stone-200 bg-[#faf9f6]'}`}>
                    <div className="text-[11px] opacity-65">{isFa ? 'میانه زمان پاسخ' : 'Median RT'}</div>
                    <div className="text-xl font-mono font-bold" dir={isFa ? 'rtl' : 'ltr'}>{f((lastResult.medianRtMs / 1000).toFixed(2))}{isFa ? ' ث' : 's'}</div>
                  </div>
                </div>

                {lastResultInfo && lastResultInfo.notes.length > 0 && (
                  <div className={`p-4 rounded-xl border space-y-1.5 ${isDark ? 'border-emerald-800/50 bg-emerald-950/20' : 'border-emerald-300 bg-emerald-50/60'}`} data-testid="coach-notes">
                    <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{isFa ? 'یادداشت مربی' : "Coach's notes"}</div>
                    <ul className="text-xs leading-relaxed list-disc ps-5 space-y-1">
                      {lastResultInfo.notes.map((n, i) => <li key={i}>{n}</li>)}
                    </ul>
                  </div>
                )}

                {(reviewMap[lastResult.id]?.length ?? 0) > 0 && (
                  <MissedReview isFa={isFa} isDark={isDark} groups={[{ id: lastResult.id, title: null, items: reviewMap[lastResult.id] }]} />
                )}

                {/* ADHD Executive Telemetry Section (Only when ADHD Coverage is ON) */}
                {adhdCoverage && (
                  <div className={`p-4 rounded-xl border space-y-3 ${isDark ? 'border-amber-800/50 bg-amber-950/20' : 'border-amber-300 bg-amber-50/50'}`}>
                    <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <Activity className="w-4 h-4" />
                      {isFa ? 'تله‌متری اجرایی و هوشیاری (ابزارهای توجه)' : 'Executive Pacing & Vigilance Telemetry (ADHD Coverage)'}
                    </div>
                    {typeof lastResult.fastErrorRate === 'number' && (
                      <div className="text-xs">
                        {isFa ? 'نرخ خطای سریع (تکانشگری): ' : 'Fast-Error Impulsivity Rate: '}
                        <strong className="font-mono">{f(lastResult.fastErrorRate)}%</strong>
                        <span className="opacity-75 ms-1.5">
                          {isFa ? '(درصد خطاهایی که سریع‌تر از میانه پاسخ‌های درست ثبت شدند)' : '(% of errors faster than median correct RT)'}
                        </span>
                      </div>
                    )}
                    {lastResult.decayBuckets && lastResult.decayBuckets.length > 0 && (
                      <div className="h-44 w-full" dir="ltr">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={lastResult.decayBuckets.map((b) => ({
                              ...b,
                              displayBucket:
                                b.startSec !== undefined && b.endSec !== undefined
                                  ? (isFa ? `${fmtNum(b.startSec, 'fa')}–${fmtNum(b.endSec, 'fa')} ث` : `${b.startSec}–${b.endSec}s`)
                                  : (isFa ? fmtNum(b.bucket, 'fa').replace(/s\b/g, ' ث') : fmtNum(b.bucket, 'en')),
                            }))}
                          >
                            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                            <XAxis dataKey="displayBucket" tick={{ fontSize: 11 }} tickFormatter={(v) => fmtNum(String(v), lang)} />
                            <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => fmtNum(String(v), lang)} />
                            <RechartsTooltip
                              contentStyle={{
                                backgroundColor: isDark ? '#1e293b' : '#ffffff',
                                borderColor: isDark ? '#475569' : '#d6d3d1',
                                color: isDark ? '#f1f5f9' : '#111827',
                                borderRadius: 8,
                                fontSize: 12,
                              }}
                              formatter={(value: unknown) => f(String(value ?? ''))}
                            />
                            <Bar dataKey="correct" name={isFa ? 'پاسخ درست' : 'Correct'} fill="#059669" radius={[4, 4, 0, 0]} />
                            <Bar dataKey="attempts" name={isFa ? 'تلاش کل' : 'Attempts'} fill="#94a3b8" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                    {lastResult.wmiErrors && Object.values(lastResult.wmiErrors).some((v) => v > 0) && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {(Object.keys(lastResult.wmiErrors) as WmiErrorType[]).map((k) => {
                          const cnt = lastResult.wmiErrors![k];
                          if (!cnt) return null;
                          return (
                            <span key={k} className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-800">
                              {isFa ? WMI_ERROR_LABELS[k].fa : WMI_ERROR_LABELS[k].en}: <strong className="font-mono">{f(cnt)}</strong>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Honest-use notice: one line, details on tap */}
            <div className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${isDark ? 'border-amber-800/60 bg-amber-950/25 text-amber-200' : 'border-amber-300 bg-amber-50/70 text-amber-900'}`} data-testid="notice">
              <button onClick={() => setShowNoticeDetails((v) => !v)} className="w-full flex items-center justify-between gap-2 text-start" aria-expanded={showNoticeDetails}>
                <span>
                  <strong>{isFa ? 'ابزار تمرین است، نه آزمون هوش.' : 'A practice tool, not an IQ test.'}</strong>{' '}
                  {isFa ? 'سطح‌ها فقط برآوردهای تقریبی‌اند.' : 'Levels are rough estimates.'}
                </span>
                <span className="font-mono opacity-70 shrink-0">{showNoticeDetails ? (isFa ? 'کمتر' : 'Less') : (isFa ? 'جزئیات' : 'Details')}</span>
              </button>
              {showNoticeDetails && (
                <p className="mt-2">
                  {isFa
                    ? 'سطح‌ها (۱ تا ۱۹) برآوردهایی نسبت به یک مرجع مدل‌سازی‌شده برای بازه سنی انتخابی شما هستند. این مرجع هنجار واقعی آزمون نیست؛ پس سطح، هوش‌بهر یا نتیجه بالینی نیست و چیزی را (از جمله نقص توجه و بیش‌فعالی) تشخیص نمی‌دهد. تمرین یک تکلیف شما را در همان تکلیف و تکالیف مشابه بهتر می‌کند؛ اینکه این بهبود به هوش عمومی هم منتقل شود ثابت نشده است. پس پیشرفت را با عملکردتان در تمرین‌ها و زندگی روزمره بسنجید، نه فقط با یک عدد. تمرین با تکالیف شبیه آزمون ممکن است نتیجه یک آزمون واقعی را در آینده بالا ببرد؛ اگر روان‌شناسی شما را ارزیابی کرد، به او بگویید تمرین کرده‌اید. این برنامه با پیرسون (ناشر آزمون‌های وکسلر) ارتباطی ندارد. سطح‌های بخش کلامی برای هر زبان جداگانه نگه داشته می‌شوند.'
                    : 'Levels (1 to 19) are estimates against a modeled reference for the age range you pick. That reference is not real test norms, so a level is not an IQ score or a clinical result, and it cannot diagnose anything, including ADHD. Practicing a task makes you better at that task and similar ones. Whether that carries over to general intelligence has not been shown, so judge your progress by how you do on the exercises and in daily life, not by one number. Practicing look-alike tasks can inflate a real test later: if a psychologist ever tests you, tell them you practiced. Not affiliated with Pearson. Verbal levels are kept separately for each language.'}
                </p>
              )}
            </div>

            {/* Coach's pick + consistency */}
            <div className={`rounded-xl border p-5 ${cardBg}`} data-testid="coach-pick">
              <div className="flex flex-wrap items-start justify-between gap-5">
                <div className="min-w-0 flex-1 space-y-2" style={{ minWidth: '14rem' }}>
                  <span className="text-xs font-mono uppercase tracking-wider text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4" />
                    {isFa ? 'پیشنهاد مربی برای همین حالا' : "COACH'S PICK FOR NOW"}
                  </span>
                  <div className="text-lg font-bold">
                    {isFa ? SUBTESTS[coachPick.id].faName : SUBTESTS[coachPick.id].enName}
                  </div>
                  <p className="text-xs opacity-80 leading-relaxed">{isFa ? coachPick.reasonFa : coachPick.reasonEn}</p>
                  <button
                    onClick={() => { setLastResult(null); setActiveSubtest(coachPick.id); }}
                    className="px-4 py-2.5 rounded-lg bg-stone-900 text-white dark:bg-emerald-600 font-medium text-sm inline-flex items-center justify-center gap-2 hover:opacity-95"
                  >
                    <Play className="w-4 h-4" /> {isFa ? 'شروع این تمرین' : 'Start this exercise'}
                  </button>
                </div>
                <WeekDots sessions={sessions} lang={lang} isDark={isDark} />
              </div>
            </div>

            {/* Profile + guided sessions */}
            <div className="grid lg:grid-cols-12 gap-5">
              <div className={`lg:col-span-7 rounded-xl border p-5 flex flex-col justify-between ${cardBg}`} data-testid="profile">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-mono opacity-60">
                      {isFa ? 'پروفایل تمرین شما' : 'YOUR TRAINING PROFILE'}
                    </div>
                    <div className="flex items-baseline gap-3 mt-1">
                      <span className="text-3xl font-mono font-bold" dir="ltr" style={{ unicodeBidi: 'isolate' }} data-testid="overall-level">
                        {overallSummary.score !== null ? f(overallSummary.score) : '—'}
                      </span>
                      <span className="text-xs opacity-70">
                        {isFa
                          ? `میانگین سطح (از ۱۹) • ${f(overallSummary.completed)} از ${f(overallSummary.total)} تمرین انجام شده`
                          : `Average level (out of 19) • ${overallSummary.completed} of ${overallSummary.total} exercises tried`}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeIndices.map((idx) => (
                      <div key={idx} className={`px-2.5 py-1 rounded-lg border text-center ${isDark ? 'border-slate-700 bg-slate-900' : 'border-stone-200 bg-[#faf9f6]'}`}>
                        <div className="text-[10px] opacity-65">{isFa ? AREA_LABELS[idx].fa : AREA_LABELS[idx].en}</div>
                        <div className="text-xs font-mono font-bold" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                          {indexScores[idx].score !== null ? f(indexScores[idx].score as number) : '—'}
                          {indexScores[idx].score !== null && indexScores[idx].completed < indexScores[idx].total && (
                            <span className="opacity-60 font-normal"> ({f(indexScores[idx].completed)}/{f(indexScores[idx].total)})</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="relative h-64 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="72%">
                      <PolarGrid stroke={isDark ? '#334155' : '#d6d3d1'} />
                      <PolarAngleAxis dataKey="index" tick={{ fill: isDark ? '#e2e8f0' : '#1f2937', fontSize: 11 }} />
                      <PolarRadiusAxis angle={90} domain={[0, 19]} tickCount={5} tick={{ fontSize: 10 }} tickFormatter={(v) => fmtNum(String(v), lang)} />
                      <Radar name={isFa ? 'سطح' : 'Level'} dataKey="score" stroke="#059669" fill="#059669" fillOpacity={0.28} />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#1e293b' : '#ffffff',
                          borderColor: isDark ? '#475569' : '#d6d3d1',
                          color: isDark ? '#f1f5f9' : '#111827',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                        formatter={(value: unknown) => f(String(value ?? ''))}
                      />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
                <p className="text-[11px] opacity-60 mt-1">
                  {isFa ? 'محورهایی که هنوز تمرینی برایشان انجام نشده در مرکز می‌مانند.' : 'Areas you have not trained yet stay at the centre.'}
                </p>
              </div>

              <div className="lg:col-span-5 flex flex-col gap-4">
                {/* Guided sessions */}
                <div className={`rounded-xl border p-5 space-y-3 ${cardBg}`}>
                  <div className="text-xs font-mono uppercase tracking-wider opacity-65">
                    {isFa ? `جلسه راهنمادار (چند تمرین پشت‌سرهم، ${editionLabel(edition, true)})` : `GUIDED SESSIONS (SEVERAL EXERCISES IN A ROW, ${edition})`}
                  </div>
                  {edition === 'WAIS-5' ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        onClick={() => startBattery('wais5_fsiq7')}
                        className={`p-3 rounded-lg border text-start transition-colors ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-stone-300 hover:bg-stone-100'}`}
                      >
                        <div className="text-xs font-bold">{isFa ? 'جلسه ۷ تمرینی' : '7-Exercise Session'}</div>
                        <div className="text-[11px] opacity-65 mt-0.5">{isFa ? 'هسته چیدمان وکسلر ۵' : 'WAIS-5 style core'}</div>
                      </button>
                      <button
                        onClick={() => startBattery('wais5_full10')}
                        className={`p-3 rounded-lg border text-start transition-colors ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-stone-300 hover:bg-stone-100'}`}
                      >
                        <div className="text-xs font-bold">{isFa ? 'جلسه کامل ۱۰ تمرینی' : '10-Exercise Session'}</div>
                        <div className="text-[11px] opacity-65 mt-0.5">{isFa ? 'هر ۵ حوزه' : 'All 5 areas'}</div>
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => startBattery('wais4_core10')}
                      className={`w-full p-3 rounded-lg border text-start transition-colors ${isDark ? 'border-slate-700 hover:bg-slate-800' : 'border-stone-300 hover:bg-stone-100'}`}
                    >
                      <div className="text-xs font-bold">{isFa ? 'جلسه ۱۰ تمرینی (چیدمان وکسلر ۴)' : '10-Exercise Session (WAIS-IV layout)'}</div>
                      <div className="text-[11px] opacity-65 mt-0.5">{isFa ? 'هر ۴ حوزه' : 'All 4 areas'}</div>
                    </button>
                  )}

                  {/* Persistence & Backup Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200 dark:border-slate-800 text-xs">
                    <span className="opacity-65 font-mono">
                      {isFa ? `${f(sessions.length)} جلسه ثبت‌شده` : `${f(sessions.length)} sessions saved`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button onClick={handleExportJson} className="px-2 py-1 rounded border border-stone-300 dark:border-slate-700 flex items-center gap-1 hover:bg-stone-100 dark:hover:bg-slate-800">
                        <Download className="w-3 h-3" /> {isFa ? 'خروجی' : 'Export'}
                      </button>
                      <button onClick={() => fileInputRef.current?.click()} className="px-2 py-1 rounded border border-stone-300 dark:border-slate-700 flex items-center gap-1 hover:bg-stone-100 dark:hover:bg-slate-800">
                        <Upload className="w-3 h-3" /> {isFa ? 'ورودی' : 'Import'}
                      </button>
                      <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportJson} />
                      <button onClick={() => setShowResetModal(true)} className="px-2 py-1 rounded border border-red-300 dark:border-red-900 text-red-600 flex items-center gap-1 hover:bg-red-50 dark:hover:bg-red-950/30">
                        <Trash2 className="w-3 h-3" /> {isFa ? 'پاکسازی' : 'Reset'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* SUBTEST CATALOG (12 AUTHENTIC SUBTESTS, EDITION-AWARE) */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold">
                  {isFa ? `همه تمرین‌ها (چیدمان ${editionLabel(edition, true)})` : `All Exercises (${edition} layout)`}
                </h2>
                <label className="text-xs opacity-80 flex items-center gap-1.5">
                  <span>{isFa ? 'سطح‌ها از:' : 'Levels from:'}</span>
                  <select
                    value={statsSource}
                    onChange={(e) => updateSettings({ statsSource: e.target.value as UserSettings['statsSource'] })}
                    className={`px-2 py-1 rounded border text-xs ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-stone-300'}`}
                  >
                    <option value="all">{isFa ? 'همه اجراها' : 'All runs'}</option>
                    <option value="exam">{isFa ? 'فقط شبیه‌ساز آزمون' : 'Exam Sim runs only'}</option>
                    <option value="practice">{isFa ? 'فقط حالت آموزشی' : 'Practice runs only'}</option>
                  </select>
                </label>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {SUBTEST_ORDER.map((id) => {
                  const meta = SUBTESTS[id];
                  const isWais5OnlyHidden = edition === 'WAIS-IV' && meta.wais4Role === 'wais5_only';
                  const activeIdx = edition === 'WAIS-5' ? meta.wais5Index : meta.wais4Index;
                  const roleLabel =
                    edition === 'WAIS-5'
                      ? meta.wais5Role === 'fsiq7' ? (isFa ? 'اصلی ۷گانه' : 'Core-7')
                        : meta.wais5Role === 'full10' ? (isFa ? 'شاخص ۵گانه' : '5-Index Core')
                        : (isFa ? 'تکمیلی' : 'Supplemental')
                      : meta.wais4Role === 'core10' ? (isFa ? 'اصلی وکسلر ۴' : 'Core')
                        : meta.wais4Role === 'supplemental' ? (isFa ? 'تکمیلی (۱۶-۶۹)' : 'Supplemental (16–69)')
                        : (isFa ? 'ویژه وکسلر ۵' : 'WAIS-5 Only');

                  const st = subtestStats[id];
                  const bankTotal = id === 'similarities' ? SIMILARITIES_BANK.length : id === 'vocabulary' ? VOCABULARY_BANK.length : id === 'information' ? INFORMATION_BANK.length : 0;
                  const bankSeen = bankTotal
                    ? new Set(masteryQueue.filter((m) => m.subtestId === id && (m.lang === undefined || m.lang === lang)).map((m) => m.itemId)).size
                    : 0;

                  return (
                    <div
                      key={id}
                      className={`rounded-xl border p-4 flex flex-col justify-between transition-all ${cardBg} ${isWais5OnlyHidden ? 'opacity-50' : 'hover:border-stone-500 dark:hover:border-slate-500'}`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold ${
                            activeIdx
                              ? (isDark ? 'bg-slate-800 text-emerald-400' : 'bg-stone-100 text-stone-800')
                              : 'bg-stone-200/60 dark:bg-slate-800 opacity-70'
                          }`}>
                            {activeIdx ? (isFa ? AREA_LABELS[activeIdx].fa : AREA_LABELS[activeIdx].en) : (isFa ? 'تکمیلی' : 'Extra')}
                          </span>
                          <span className="text-[10px] font-mono opacity-65">{roleLabel}</span>
                        </div>
                        <h3 className="font-bold text-sm">{isFa ? meta.faName : meta.enName}</h3>
                        <p className="text-xs opacity-75 mt-1 leading-relaxed">{isFa ? meta.faDesc : meta.enDesc}</p>
                        {bankTotal > 0 && (
                          <p className="text-[11px] opacity-60 mt-1.5" data-testid="bank-coverage">
                            {isFa ? `${f(bankSeen)} از ${f(bankTotal)} پرسش را دیده‌اید` : `${bankSeen} of ${bankTotal} questions seen`}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 pt-3 border-t border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="text-xs font-mono">
                          {st ? (
                            <span className="inline-flex items-center gap-2">
                              <span>
                                {isFa ? 'سطح ' : 'Level '}
                                <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                                  <strong>{f(st.latestScaled)}</strong>/{f(19)}
                                </span>
                                {' • '}
                                <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{f(st.lastAcc)}%</span>
                              </span>
                              <Sparkline values={st.history} isDark={isDark} />
                            </span>
                          ) : (
                            <span className="opacity-50">{isFa ? 'هنوز انجام نشده' : 'Not tried yet'}</span>
                          )}
                        </div>
                        <button
                          disabled={isWais5OnlyHidden}
                          onClick={() => { setLastResult(null); setActiveSubtest(id); }}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            isWais5OnlyHidden
                              ? 'bg-stone-200 dark:bg-slate-800 cursor-not-allowed'
                              : 'bg-stone-900 text-white dark:bg-emerald-600 hover:opacity-90'
                          }`}
                        >
                          {isWais5OnlyHidden ? (isFa ? 'فقط وکسلر ۵' : 'WAIS-5 Only') : (isFa ? 'شروع' : 'Start')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* FULL BATTERY REPORT MODAL */}
      {showBatteryReport && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className={`max-w-2xl w-full max-h-[88vh] overflow-y-auto rounded-2xl border p-6 space-y-5 ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-300 text-stone-900'}`}>
            <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-700 pb-3">
              <div>
                <div className="text-xs font-mono uppercase opacity-60">
                  {isFa ? `گزارش جلسه • چیدمان ${editionLabel(edition, true)} • سن ${f(ageBand)}` : `SESSION REPORT • ${edition} LAYOUT • AGE ${f(ageBand)}`}
                </div>
                <h3 className="text-xl font-bold">{isFa ? 'گزارش جلسه' : 'Session Report'}</h3>
              </div>
              <button onClick={() => setShowBatteryReport(null)} className="p-1.5 rounded-lg border border-stone-300 dark:border-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const sessionLevels = showBatteryReport.map((r) => computeScaledScore(r.subtestId, r.rawScore, ageBand, r.maxRaw));
              const sessionAverage = averageLevel(sessionLevels);
              const reportIndices = getEditionIndices(edition).map((idx) => {
                const subIds = new Set(getIndexSubtests(edition, idx));
                const vals = showBatteryReport
                  .filter((r) => subIds.has(r.subtestId))
                  .map((r) => computeScaledScore(r.subtestId, r.rawScore, ageBand, r.maxRaw));
                return { idx, score: averageLevel(vals) };
              });
              const fastErrList = showBatteryReport
                .map((r) => r.fastErrorRate)
                .filter((v): v is number => typeof v === 'number');
              const avgFastErr = fastErrList.length > 0
                ? Math.round(fastErrList.reduce((a, b) => a + b, 0) / fastErrList.length)
                : null;
              const wmiTotals: Record<WmiErrorType, number> = {
                omission: 0, transposition: 0, primacy_drop: 0, recency_drop: 0, intrusion: 0,
              };
              showBatteryReport.forEach((r) => {
                if (r.wmiErrors) {
                  (Object.keys(wmiTotals) as WmiErrorType[]).forEach((k) => {
                    wmiTotals[k] += r.wmiErrors![k] || 0;
                  });
                }
              });
              const dominantWmi = (Object.keys(wmiTotals) as WmiErrorType[])
                .filter((k) => wmiTotals[k] > 0)
                .sort((a, b) => wmiTotals[b] - wmiTotals[a])[0] || null;

              return (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-950/30 flex items-center justify-between">
                    <div>
                      <div className="text-xs opacity-75">
                        {isFa
                          ? `میانگین سطح در این جلسه (از ۱۹؛ هوش‌بهر نیست)`
                          : `Average level this session (out of 19; not an IQ)`}
                      </div>
                      <div className="text-3xl font-mono font-bold text-emerald-700 dark:text-emerald-400" dir="ltr" style={{ unicodeBidi: 'isolate' }} data-testid="session-average">
                        {sessionAverage !== null ? f(sessionAverage) : '—'}
                      </div>
                    </div>
                    <div className="text-xs text-end opacity-75">
                      {isFa ? `${f(showBatteryReport.length)} تمرین انجام شد` : `${f(showBatteryReport.length)} exercises completed`}
                    </div>
                  </div>

                  {/* 4-Index (WAIS-IV) or 5-Index (WAIS-5) Breakdown Cards */}
                  <div className={`grid gap-2 ${reportIndices.length === 5 ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'}`}>
                    {reportIndices.map(({ idx, score }) => (
                      <div key={idx} className={`p-2.5 rounded-lg border text-center ${isDark ? 'border-slate-700 bg-slate-800/70' : 'border-stone-200 bg-[#faf9f6]'}`}>
                        <div className="text-[11px] opacity-65">{isFa ? AREA_LABELS[idx].fa : AREA_LABELS[idx].en}</div>
                        <div className="text-lg font-mono font-bold mt-0.5" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                          {score !== null ? f(score) : '—'}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* ADHD Executive-Pacing Summary */}
                  {adhdCoverage && (
                    <div className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${isDark ? 'border-amber-800/60 bg-amber-950/25 text-amber-200' : 'border-amber-300 bg-amber-50/70 text-amber-900'}`}>
                      <div className="font-semibold flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5" />
                        {isFa ? 'خلاصه تمرکز و ریتم (ابزارهای توجه)' : 'Focus & Pacing Summary (ADHD tools)'}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <span>
                          {isFa ? 'میانگین نرخ خطای سریع: ' : 'Avg Fast-Error Rate: '}
                          <strong className="font-mono">{avgFastErr !== null ? `${f(avgFastErr)}%` : '—'}</strong>
                        </span>
                        <span>
                          {isFa ? 'الگوی غالب خطای حافظه کاری: ' : 'Dominant WMI Error Pattern: '}
                          <strong>
                            {dominantWmi
                              ? `${isFa ? WMI_ERROR_LABELS[dominantWmi].fa : WMI_ERROR_LABELS[dominantWmi].en} (${f(wmiTotals[dominantWmi])})`
                              : (isFa ? 'بدون خطای حافظه کاری' : 'None detected')}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-slate-700 opacity-70">
                    <th className="py-2 text-start">{isFa ? 'تمرین' : 'Exercise'}</th>
                    <th className="py-2 text-center">{isFa ? 'خام' : 'Raw'}</th>
                    <th className="py-2 text-center">{isFa ? 'سطح (۱–۱۹)' : 'Level'}</th>
                    <th className="py-2 text-center">{isFa ? 'دقت' : 'Acc'}</th>
                    {adhdCoverage && <th className="py-2 text-center">{isFa ? 'خطای سریع' : 'Fast-Err'}</th>}
                  </tr>
                </thead>
                <tbody>
                  {showBatteryReport.map((r) => (
                    <tr key={r.id} className="border-b border-stone-100 dark:border-slate-800">
                      <td className="py-2 font-medium">{isFa ? SUBTESTS[r.subtestId].faName : SUBTESTS[r.subtestId].enName}</td>
                      <td className="py-2 text-center font-mono">{f(r.rawScore)}/{f(r.maxRaw)}</td>
                      <td className="py-2 text-center font-mono font-bold">{f(computeScaledScore(r.subtestId, r.rawScore, ageBand, r.maxRaw))}</td>
                      <td className="py-2 text-center font-mono">{f(r.accuracy)}%</td>
                      {adhdCoverage && <td className="py-2 text-center font-mono">{typeof r.fastErrorRate === 'number' ? `${f(r.fastErrorRate)}%` : '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <MissedReview
              isFa={isFa}
              isDark={isDark}
              groups={showBatteryReport
                .filter((r) => (reviewMap[r.id]?.length ?? 0) > 0)
                .map((r) => ({ id: r.id, title: isFa ? SUBTESTS[r.subtestId].faName : SUBTESTS[r.subtestId].enName, items: reviewMap[r.id] }))}
            />

            <button onClick={() => setShowBatteryReport(null)} className="w-full py-2.5 rounded-lg bg-stone-900 text-white dark:bg-emerald-600 text-sm font-medium">
              {isFa ? 'بازگشت به داشبورد' : 'Return to Dashboard'}
            </button>
          </div>
        </div>
      )}

      {/* ADHD COVERAGE INFO VIEWPORT MODAL */}
      {showAdhdInfo && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setShowAdhdInfo(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl border p-5 shadow-xl space-y-3.5 text-xs ${
              isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-stone-300 text-stone-800'
            }`}
          >
            <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-700 pb-2.5">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Activity className="w-4 h-4 text-amber-600" />
                <span>{isFa ? 'ابزارهای توجه و کارکرد اجرایی (برای نقص توجه و بیش‌فعالی)' : 'ADHD Executive-Function Modules'}</span>
              </div>
              <button
                onClick={() => setShowAdhdInfo(false)}
                aria-label={isFa ? 'بستن' : 'Close'}
                className="p-1 rounded-lg border border-stone-300 dark:border-slate-700 hover:opacity-80"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-2 opacity-90 list-disc ps-5 leading-relaxed">
              <li>{isFa ? 'تله‌متری تکانشگری: نرخ خطای سریع و نمودار افت عملکرد ۳۰ ثانیه‌ای' : 'Impulsivity Telemetry: Fast-Error Rate & 30s Vigilance Decay Curves'}</li>
              <li>{isFa ? 'تحلیل خطای حافظه کاری (حذف، جابه‌جایی ترتیب، افت ابتدا و انتها)' : 'WMI Error Patterns (Omission, Transposition, Primacy & Recency Drops)'}</li>
              <li>{isFa ? 'مکث و بازبینی: در تمرین‌های استدلالی (حالت آموزشی) پیش از ثبت پاسخ یک نگاه دوباره دارید و می‌توانید آن را عوض کنید' : 'Pause & Check: in the reasoning exercises (Practice mode) your pick is held for a short look and you can change it before it is marked'}</li>
              <li className="opacity-80">{isFa ? 'این‌ها ابزارهای کمکی تمرین‌اند، نه درمان، و اثربخشی‌شان آزمایش نشده است. اگر چیزی به شما کمک کرد نگهش دارید؛ اگر مزاحم بود خاموشش کنید.' : 'These are practice aids, not treatment, and they have not been tested for effectiveness. If something helps you, keep it; if it gets in the way, turn it off.'}</li>
              <li>{isFa ? 'تونل تمرکز، زمان‌سنج مخفی و لنگر صوتی (نویز قهوه‌ای آرام یا مترونوم ۶۰ ضربه/دقیقه)' : 'Focus Tunnel, Hidden Timer & Acoustic Anchor (Soft Brown Noise or 60 BPM Metronome)'}</li>
              <li>{isFa ? 'تنفس بازیابی ۲۰ ثانیه‌ای بین خرده‌آزمون‌های باتری کامل' : '20-second decompression breathers between Full Battery subtests'}</li>
            </ul>
            <div className="pt-1 flex justify-end">
              <button
                onClick={() => setShowAdhdInfo(false)}
                className="px-4 py-1.5 rounded-lg bg-stone-900 text-white dark:bg-emerald-600 text-xs font-medium"
              >
                {isFa ? 'متوجه شدم' : 'Got it'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOM IN-APP RESET MODAL (No window.confirm) */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className={`max-w-sm w-full rounded-xl border p-5 space-y-4 ${isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-stone-300 text-stone-900'}`}>
            <div className="flex items-center gap-2 text-red-600 font-bold">
              <AlertTriangle className="w-5 h-5" />
              <span>{isFa ? 'پاکسازی تمام داده‌های ذخیره شده؟' : 'Reset All Saved Progress?'}</span>
            </div>
            <p className="text-xs opacity-80 leading-relaxed">
              {isFa
                ? 'این عمل تمام سوابق جلسات، صف مرور واژگان و تنظیمات شما را از حافظه مرورگر پاک می‌کند.'
                : 'This will permanently erase all saved session history, verbal mastery queues, and preferences from local storage.'}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowResetModal(false)} className="px-3.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 text-xs">
                {isFa ? 'انصراف' : 'Cancel'}
              </button>
              <button onClick={handleResetAll} className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium">
                {isFa ? 'بله، پاکسازی کن' : 'Yes, Reset All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST */}
      {toastMsg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-stone-900 text-white dark:bg-emerald-700 text-xs shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}