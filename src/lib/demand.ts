import type { MealType } from './mess';

export type MessType = 'all' | 'boys' | 'girls';
export type PortionUnit = 'g' | 'ml' | 'pieces';
export type RsvpStatus = 'eating' | 'not_eating';
export type ConfidenceLevel = 'low' | 'medium' | 'high';

export const MESS_TYPES: Array<{ value: MessType; label: string }> = [
  { value: 'all', label: 'Combined Mess' },
  { value: 'boys', label: 'Boys Mess' },
  { value: 'girls', label: 'Girls Mess' },
];

export const PORTION_UNITS: PortionUnit[] = ['g', 'ml', 'pieces'];

export const DEFAULT_REPLY_GAP_RATE = 0.7;
export const DEFAULT_SAFETY_BUFFER_PCT = 5;
export const MIN_RECORDS_FOR_CONFIDENCE = 10;
export const MIN_PORTION_WINDOW = 4;
export const MAX_PORTION_WINDOW = 8;
/** Sold-out meals signal unmet demand, so treat effective per-plate demand as +10% higher. */
export const SOLD_OUT_UPLIFT_FACTOR = 1.1;

export const IST_TIMEZONE = 'Asia/Kolkata';

export interface HistoricalMealRecord {
  mealDate: string;
  mealType: MealType;
  messType: MessType;
  eligible: number;
  yes: number;
  no: number;
  noReply: number;
  servedPlates: number;
  soldOut: boolean;
  walkInsActual: number | null;
  predictedDiners: number | null;
  isSample?: boolean;
}

export interface HistoricalDishActual {
  mealDate: string;
  dishName: string;
  mealType: MealType;
  cookedQty: number;
  leftoverQty: number;
  servedPlates: number;
  soldOut: boolean;
  portionUnit: PortionUnit;
  isSample?: boolean;
}

export interface ReplyGapResult {
  rate: number;
  autoRate: number;
  sampleCount: number;
  isOverride: boolean;
  usedDefault: boolean;
}

export interface WalkInsResult {
  walkIns: number;
  measurableCount: number;
}

export interface PortionAdjustmentResult {
  basePortion: number;
  adjustedPortion: number;
  sampleCount: number;
  usedAdjustment: boolean;
  soldOutCount: number;
  soldOutAdjusted: boolean;
}

export interface PredictionErrorSummary {
  count: number;
  mae: number;
  mapePct: number | null;
  bias: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Since only total plates are recorded, estimate extra diners beyond "yes" RSVPs
 * as (served - yes), clamped strictly between 0 and the eligible total.
 */
export function estimateExtraDiners(
  servedPlates: number,
  yesCount: number,
  eligibleStudents: number
): number {
  const safeEligible = Math.max(0, Math.floor(eligibleStudents));
  const rawExtra = servedPlates - yesCount;
  return clamp(rawExtra, 0, safeEligible);
}

/**
 * Share of non-responders who ate from past valid records.
 * Defaults to 0.7 until there are at least 10 similar records.
 * Staff can override with any value between 0 and 1.
 */
export function computeReplyGapRate(
  records: HistoricalMealRecord[],
  overrideRate?: number | null
): ReplyGapResult {
  const validRates: number[] = [];

  for (const r of records) {
    if (
      !Number.isFinite(r.servedPlates) ||
      r.servedPlates <= 0 ||
      !Number.isFinite(r.eligible) ||
      r.eligible <= 0 ||
      !Number.isFinite(r.noReply) ||
      r.noReply <= 0
    ) {
      continue;
    }
    const extra = estimateExtraDiners(r.servedPlates, r.yes, r.eligible);
    // For sold-out meals, recorded demand is a lower bound; nudge conservatively within [0, 1].
    const adjustedExtra = r.soldOut ? Math.min(r.eligible, extra * SOLD_OUT_UPLIFT_FACTOR) : extra;
    validRates.push(clamp(adjustedExtra / r.noReply, 0, 1));
  }

  const sampleCount = validRates.length;
  const usedDefault = sampleCount < MIN_RECORDS_FOR_CONFIDENCE;
  const autoRate = usedDefault
    ? DEFAULT_REPLY_GAP_RATE
    : roundTo(validRates.reduce((sum, v) => sum + v, 0) / sampleCount, 4);

  const hasOverride =
    typeof overrideRate === 'number' &&
    Number.isFinite(overrideRate) &&
    overrideRate >= 0 &&
    overrideRate <= 1;

  return {
    rate: hasOverride ? roundTo(overrideRate!, 4) : autoRate,
    autoRate,
    sampleCount,
    isOverride: hasOverride,
    usedDefault,
  };
}

/**
 * Recent average of "not eating" students who still ate, ONLY if directly
 * measured (walkInsActual != null). Otherwise returns 0.
 */
export function computeWalkIns(records: HistoricalMealRecord[]): WalkInsResult {
  const measured = records
    .filter(
      (r) =>
        typeof r.walkInsActual === 'number' &&
        Number.isFinite(r.walkInsActual) &&
        r.walkInsActual >= 0
    )
    .sort((a, b) => b.mealDate.localeCompare(a.mealDate))
    .slice(0, MAX_PORTION_WINDOW);

  if (measured.length === 0) {
    return { walkIns: 0, measurableCount: 0 };
  }

  const sum = measured.reduce((acc, r) => acc + (r.walkInsActual ?? 0), 0);
  return {
    walkIns: roundTo(sum / measured.length, 2),
    measurableCount: measured.length,
  };
}

/**
 * expected = yes + no_reply * reply_gap_rate + walk_ins
 */
export function computeExpectedDiners(params: {
  yes: number;
  noReply: number;
  replyGapRate: number;
  walkIns: number;
}): number {
  const yes = Math.max(0, params.yes);
  const noReply = Math.max(0, params.noReply);
  const rate = clamp(params.replyGapRate, 0, 1);
  const walkIns = Math.max(0, params.walkIns);
  return roundTo(yes + noReply * rate + walkIns, 2);
}

/**
 * quantity = expected * portion * (1 + buffer / 100)
 */
export function computeDishQuantity(
  expectedDiners: number,
  portionQty: number,
  safetyBufferPct: number
): number {
  const expected = Math.max(0, expectedDiners);
  const portion = Math.max(0, portionQty);
  const buffer = clamp(safetyBufferPct, 0, 100) / 100;
  return roundTo(expected * portion * (1 + buffer), 2);
}

/**
 * Adjust portion per plate using the last 4 to 8 valid similar meals:
 *   served_qty_per_plate = (cooked - leftover) / served
 * Ignores incomplete or zero data. Sold-out meals are treated as higher demand.
 */
export function computeAdjustedPortion(
  basePortion: number,
  dishActuals: HistoricalDishActual[],
  expectedUnit?: PortionUnit
): PortionAdjustmentResult {
  const safeBase = Math.max(0, basePortion);

  const valid = dishActuals
    .filter((row) => {
      if (expectedUnit && row.portionUnit !== expectedUnit) return false;
      if (!Number.isFinite(row.servedPlates) || row.servedPlates <= 0) return false;
      if (!Number.isFinite(row.cookedQty) || row.cookedQty <= 0) return false;
      if (!Number.isFinite(row.leftoverQty) || row.leftoverQty < 0) return false;
      if (row.leftoverQty > row.cookedQty) return false;
      return true;
    })
    .sort((a, b) => b.mealDate.localeCompare(a.mealDate))
    .slice(0, MAX_PORTION_WINDOW);

  const soldOutCount = valid.filter((r) => r.soldOut).length;

  if (valid.length < MIN_PORTION_WINDOW) {
    return {
      basePortion: roundTo(safeBase, 2),
      adjustedPortion: roundTo(safeBase, 2),
      sampleCount: valid.length,
      usedAdjustment: false,
      soldOutCount,
      soldOutAdjusted: false,
    };
  }

  const perPlateValues = valid.map((row) => {
    const consumed = row.cookedQty - row.leftoverQty;
    const basePerPlate = consumed / row.servedPlates;
    // Sold-out meals indicate demand exceeded supply.
    return row.soldOut ? basePerPlate * SOLD_OUT_UPLIFT_FACTOR : basePerPlate;
  });

  const avg = perPlateValues.reduce((sum, v) => sum + v, 0) / perPlateValues.length;

  return {
    basePortion: roundTo(safeBase, 2),
    adjustedPortion: roundTo(Math.max(0.01, avg), 2),
    sampleCount: valid.length,
    usedAdjustment: true,
    soldOutCount,
    soldOutAdjusted: soldOutCount > 0,
  };
}

export function getConfidenceLevel(similarRecords: number): ConfidenceLevel {
  if (similarRecords < MIN_RECORDS_FOR_CONFIDENCE) return 'low';
  if (similarRecords < 20) return 'medium';
  return 'high';
}

export function getConfidenceLabel(level: ConfidenceLevel): string {
  switch (level) {
    case 'high':
      return 'High confidence';
    case 'medium':
      return 'Medium confidence';
    default:
      return 'Low confidence';
  }
}

export function computePredictionErrors(
  records: Array<{ predictedDiners: number | null; servedPlates: number }>
): PredictionErrorSummary {
  const usable = records.filter(
    (r): r is { predictedDiners: number; servedPlates: number } =>
      typeof r.predictedDiners === 'number' &&
      Number.isFinite(r.predictedDiners) &&
      Number.isFinite(r.servedPlates) &&
      r.servedPlates >= 0
  );

  if (usable.length === 0) {
    return { count: 0, mae: 0, mapePct: null, bias: 0 };
  }

  const absErrors = usable.map((r) => Math.abs(r.predictedDiners - r.servedPlates));
  const signedErrors = usable.map((r) => r.predictedDiners - r.servedPlates);
  const pctEligible = usable.filter((r) => r.servedPlates > 0);

  const mae = absErrors.reduce((s, e) => s + e, 0) / usable.length;
  const bias = signedErrors.reduce((s, e) => s + e, 0) / usable.length;
  const mapePct =
    pctEligible.length > 0
      ? (pctEligible.reduce(
          (s, r) => s + Math.abs(r.predictedDiners - r.servedPlates) / r.servedPlates,
          0
        ) /
          pctEligible.length) *
        100
      : null;

  return {
    count: usable.length,
    mae: roundTo(mae, 1),
    mapePct: mapePct === null ? null : roundTo(mapePct, 1),
    bias: roundTo(bias, 1),
  };
}

export function formatQuantityWithUnit(qty: number, unit: PortionUnit): string {
  if (unit === 'g' && qty >= 1000) {
    return `${roundTo(qty / 1000, 2)} kg (${Math.round(qty).toLocaleString()} g)`;
  }
  if (unit === 'ml' && qty >= 1000) {
    return `${roundTo(qty / 1000, 2)} L (${Math.round(qty).toLocaleString()} ml)`;
  }
  if (unit === 'pieces') {
    return `${Math.ceil(qty).toLocaleString()} pcs`;
  }
  return `${roundTo(qty, 1).toLocaleString()} ${unit}`;
}

export function getTodayIstIsoDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${y}-${m}-${d}`;
}

export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt)} IST`;
}

export function inferMessTypeFromHostel(hostel?: string | null): MessType {
  const text = (hostel ?? '').toLowerCase();
  if (/(girl|women|female|ladies)/.test(text)) return 'girls';
  if (/(boy|men|male|gents)/.test(text)) return 'boys';
  return 'all';
}

export function toIstDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

export function istLocalInputToIso(localValue: string): string | null {
  if (!localValue || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localValue)) {
    return null;
  }
  const dt = new Date(`${localValue}:00+05:30`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}
