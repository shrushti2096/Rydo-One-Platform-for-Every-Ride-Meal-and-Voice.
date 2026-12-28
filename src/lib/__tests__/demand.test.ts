import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_REPLY_GAP_RATE,
  SOLD_OUT_UPLIFT_FACTOR,
  computeAdjustedPortion,
  computeDishQuantity,
  computeExpectedDiners,
  computePredictionErrors,
  computeReplyGapRate,
  computeWalkIns,
  estimateExtraDiners,
  getConfidenceLabel,
  getConfidenceLevel,
  type HistoricalDishActual,
  type HistoricalMealRecord,
} from '../demand';

function makeRecord(overrides: Partial<HistoricalMealRecord> = {}): HistoricalMealRecord {
  return {
    mealDate: '2026-12-20',
    mealType: 'lunch',
    messType: 'all',
    eligible: 200,
    yes: 100,
    no: 50,
    noReply: 50,
    servedPlates: 135,
    soldOut: false,
    walkInsActual: null,
    predictedDiners: 135,
    ...overrides,
  };
}

test('estimateExtraDiners clamps served - yes strictly between 0 and eligible', () => {
  assert.equal(estimateExtraDiners(130, 100, 200), 30);
  assert.equal(estimateExtraDiners(80, 100, 200), 0); // never negative
  assert.equal(estimateExtraDiners(260, 10, 200), 200); // never above eligible total
});

test('computeReplyGapRate defaults to 0.7 with fewer than 10 valid records', () => {
  const few = Array.from({ length: 9 }, (_, i) =>
    makeRecord({ mealDate: `2026-12-0${i + 1}`, servedPlates: 140 })
  );
  const res = computeReplyGapRate(few);
  assert.equal(res.rate, DEFAULT_REPLY_GAP_RATE);
  assert.equal(res.usedDefault, true);
  assert.equal(res.sampleCount, 9);
  assert.equal(res.isOverride, false);
});

test('computeReplyGapRate calculates average share once 10+ records exist and respects override', () => {
  const records = Array.from({ length: 10 }, (_, i) =>
    makeRecord({
      mealDate: `2026-12-${String(i + 1).padStart(2, '0')}`,
      yes: 100,
      noReply: 50,
      servedPlates: 125, // extra = 25 -> 25/50 = 0.5
      eligible: 200,
    })
  );
  const auto = computeReplyGapRate(records);
  assert.equal(auto.usedDefault, false);
  assert.equal(auto.rate, 0.5);
  assert.equal(auto.sampleCount, 10);

  const overridden = computeReplyGapRate(records, 0.62);
  assert.equal(overridden.rate, 0.62);
  assert.equal(overridden.autoRate, 0.5);
  assert.equal(overridden.isOverride, true);
});

test('computeWalkIns returns 0 when unmeasurable and recent average when measured', () => {
  assert.deepEqual(computeWalkIns([makeRecord(), makeRecord()]), {
    walkIns: 0,
    measurableCount: 0,
  });

  const measured = [
    makeRecord({ mealDate: '2026-12-01', walkInsActual: 4 }),
    makeRecord({ mealDate: '2026-12-02', walkInsActual: 6 }),
    makeRecord({ mealDate: '2026-12-03', walkInsActual: null }),
  ];
  assert.deepEqual(computeWalkIns(measured), {
    walkIns: 5,
    measurableCount: 2,
  });
});

test('computeExpectedDiners and computeDishQuantity follow exact formulas', () => {
  // expected = 100 + 50 * 0.7 + 4 = 139
  const expected = computeExpectedDiners({
    yes: 100,
    noReply: 50,
    replyGapRate: 0.7,
    walkIns: 4,
  });
  assert.equal(expected, 139);

  // quantity = 139 * 200 * (1 + 5/100) = 29190
  const qty = computeDishQuantity(expected, 200, 5);
  assert.equal(qty, 29190);
});

test('computeAdjustedPortion ignores incomplete/zero rows and uplifts sold-out meals', () => {
  const baseDish = (overrides: Partial<HistoricalDishActual>): HistoricalDishActual => ({
    mealDate: '2026-12-10',
    dishName: 'Steamed Rice',
    mealType: 'lunch',
    cookedQty: 20000,
    leftoverQty: 0,
    servedPlates: 100,
    soldOut: false,
    portionUnit: 'g',
    ...overrides,
  });

  // Fewer than 4 valid rows -> keep basePortion
  const tooFew = [
    baseDish({ mealDate: '2026-12-01' }),
    baseDish({ mealDate: '2026-12-02', servedPlates: 0 }), // ignored
    baseDish({ mealDate: '2026-12-03', cookedQty: 0 }), // ignored
    baseDish({ mealDate: '2026-12-04', leftoverQty: 25000 }), // leftover > cooked, ignored
  ];
  const unchanged = computeAdjustedPortion(180, tooFew, 'g');
  assert.equal(unchanged.adjustedPortion, 180);
  assert.equal(unchanged.usedAdjustment, false);
  assert.equal(unchanged.sampleCount, 1);

  // 4 valid meals: 3 normal (200 g/plate) + 1 sold-out (200 * 1.10 = 220 g/plate) -> avg = 205
  const validWithSoldOut = [
    baseDish({ mealDate: '2026-12-01', cookedQty: 21000, leftoverQty: 1000, servedPlates: 100 }),
    baseDish({ mealDate: '2026-12-02', cookedQty: 20000, leftoverQty: 0, servedPlates: 100, soldOut: true }),
    baseDish({ mealDate: '2026-12-03', cookedQty: 22000, leftoverQty: 2000, servedPlates: 100 }),
    baseDish({ mealDate: '2026-12-04', cookedQty: 20000, leftoverQty: 0, servedPlates: 100 }),
  ];
  const adjusted = computeAdjustedPortion(180, validWithSoldOut, 'g');
  const expectedAvg = (200 * 3 + 200 * SOLD_OUT_UPLIFT_FACTOR) / 4;
  assert.equal(adjusted.usedAdjustment, true);
  assert.equal(adjusted.soldOutAdjusted, true);
  assert.equal(adjusted.soldOutCount, 1);
  assert.equal(adjusted.adjustedPortion, expectedAvg);
});

test('confidence thresholds and prediction error metrics match requirements', () => {
  assert.equal(getConfidenceLevel(0), 'low');
  assert.equal(getConfidenceLevel(9), 'low');
  assert.equal(getConfidenceLabel(getConfidenceLevel(9)), 'Low confidence');
  assert.equal(getConfidenceLevel(10), 'medium');
  assert.equal(getConfidenceLevel(20), 'high');

  const errs = computePredictionErrors([
    { predictedDiners: 110, servedPlates: 100 }, // err +10, abs 10, pct 10%
    { predictedDiners: 180, servedPlates: 200 }, // err -20, abs 20, pct 10%
    { predictedDiners: null, servedPlates: 150 }, // ignored
  ]);
  assert.equal(errs.count, 2);
  assert.equal(errs.mae, 15);
  assert.equal(errs.mapePct, 10);
  assert.equal(errs.bias, -5);
});
