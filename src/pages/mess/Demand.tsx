import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  Save,
  Settings2,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import {
  DEFAULT_REPLY_GAP_RATE,
  DEFAULT_SAFETY_BUFFER_PCT,
  MESS_TYPES,
  PORTION_UNITS,
  computeAdjustedPortion,
  computeDishQuantity,
  computeExpectedDiners,
  computePredictionErrors,
  computeReplyGapRate,
  computeWalkIns,
  estimateExtraDiners,
  formatIstDateTime,
  formatQuantityWithUnit,
  getConfidenceLabel,
  getConfidenceLevel,
  getTodayIstIsoDate,
  istLocalInputToIso,
  roundTo,
  toIstDatetimeLocalValue,
  type HistoricalDishActual,
  type HistoricalMealRecord,
  type MessType,
  type PortionUnit,
} from '../../lib/demand';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  isMissingTableError,
  normalizeMealType,
  type MealType,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface DemandProps {
  onBackToHome?: () => void;
}

interface TotalsRow {
  eligible_students: number | string;
  yes_count: number | string;
  no_count: number | string;
  no_reply_count: number | string;
  cutoff_at: string | null;
  is_open: boolean;
  eligible_source: string;
}

interface DemandSettingRow {
  meal_type: string;
  mess_type: string;
  cutoff_time: string;
  cutoff_day_offset: number;
  safety_buffer_pct: number | string;
  reply_gap_rate_override: number | string | null;
  eligible_students_override: number | null;
}

interface SlotOverrideRow {
  cutoff_at: string | null;
  eligible_students_override: number | null;
  safety_buffer_pct_override: number | string | null;
  reply_gap_rate_override: number | string | null;
}

interface DishRef {
  id: string | null;
  name: string;
  mealType: MealType;
}

interface DishPortionRow {
  dish_id: string | null;
  dish_name: string;
  meal_type: string;
  portion_qty: number | string;
  portion_unit: string;
}

interface ActualRow {
  id: string;
  meal_date: string;
  meal_type: string;
  mess_type: string;
  served_plates: number;
  sold_out: boolean;
  walk_ins_actual: number | null;
  eligible_snapshot: number;
  yes_snapshot: number;
  no_snapshot: number;
  no_reply_snapshot: number;
  predicted_diners_snapshot: number | string | null;
  notes: string | null;
  is_sample: boolean;
}

interface DishActualRow {
  dish_name: string;
  meal_date: string;
  meal_type: string;
  cooked_qty: number | string;
  leftover_qty: number | string;
  portion_unit: string;
  served_plates: number;
  sold_out: boolean;
  is_sample: boolean;
}

interface SavedPredictionRow {
  id: string;
  predicted_diners: number | string;
  override_diners: number | string | null;
  saved_at: string;
}

interface SavedDishPredictionRow {
  dish_name: string;
  predicted_total_qty: number | string;
  override_total_qty: number | string | null;
}

interface DishDraft {
  portionQty: string;
  portionUnit: PortionUnit;
  overrideTotalQty: string;
  cookedQty: string;
  leftoverQty: string;
}

function getWeekdayNameFromIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .toLowerCase();
}

function normalizeUnit(raw?: string | null): PortionUnit {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'ml' || lower === 'pieces') return lower;
  return 'g';
}

function PredictedVsServedChart({ records }: { records: HistoricalMealRecord[] }) {
  const chartData = useMemo(
    () =>
      records
        .filter((r) => typeof r.predictedDiners === 'number' && Number.isFinite(r.predictedDiners))
        .slice(0, 14)
        .reverse(),
    [records]
  );

  if (chartData.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-8 text-center">
        <BarChart3 className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-slate-800">No completed meal history yet</p>
        <p className="mt-1 text-xs text-slate-500">
          Record post-meal served plates below (or toggle &ldquo;Include sample data&rdquo;) to plot predicted vs served.
        </p>
      </div>
    );
  }

  const maxVal = Math.max(
    10,
    ...chartData.flatMap((d) => [d.predictedDiners ?? 0, d.servedPlates])
  );
  const width = 760;
  const height = 240;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 42;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const slotW = innerW / chartData.length;
  const barW = Math.min(22, Math.max(8, slotW * 0.34));

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => Math.round(maxVal * frac));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" aria-hidden="true" />
          Predicted diners
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-slate-800" aria-hidden="true" />
          Plates served
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-600" aria-hidden="true" />
          Food ran out
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[240px] w-full min-w-[520px]"
          role="img"
          aria-label="Predicted diners versus actual plates served chart"
        >
          {/* Gridlines & Y labels */}
          {yTicks.map((tick) => {
            const y = padTop + innerH - (tick / maxVal) * innerH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[10px]"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Bars */}
          {chartData.map((item, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const predVal = item.predictedDiners ?? 0;
            const predH = (predVal / maxVal) * innerH;
            const servH = (item.servedPlates / maxVal) * innerH;
            const predY = padTop + innerH - predH;
            const servY = padTop + innerH - servH;
            const dateLabel = item.mealDate.slice(5); // MM-DD

            return (
              <g key={`${item.mealDate}-${idx}`}>
                <rect
                  x={cx - barW - 1}
                  y={predY}
                  width={barW}
                  height={Math.max(1, predH)}
                  rx={3}
                  fill="#6366f1"
                >
                  <title>{`${item.mealDate} Predicted: ${Math.round(predVal)}`}</title>
                </rect>
                <rect
                  x={cx + 1}
                  y={servY}
                  width={barW}
                  height={Math.max(1, servH)}
                  rx={3}
                  fill={item.soldOut ? '#e11d48' : '#1e293b'}
                >
                  <title>
                    {`${item.mealDate} Served: ${item.servedPlates}${item.soldOut ? ' (Sold out)' : ''}`}
                  </title>
                </rect>
                {item.soldOut && (
                  <circle cx={cx + 1 + barW / 2} cy={Math.max(8, servY - 6)} r={3.5} fill="#e11d48" />
                )}
                <text
                  x={cx}
                  y={height - 20}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px]"
                >
                  {dateLabel}
                </text>
                {item.isSample && (
                  <text
                    x={cx}
                    y={height - 8}
                    textAnchor="middle"
                    className="fill-amber-700 text-[8px]"
                  >
                    sample
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export default function Demand({ onBackToHome }: DemandProps) {
  const { user } = useAuth();
  const [selectedDate, setSelectedDate] = useState(() => getTodayIstIsoDate());
  const [selectedMeal, setSelectedMeal] = useState<MealType>('lunch');
  const [selectedMess, setSelectedMess] = useState<MessType>('all');
  const [includeSample, setIncludeSample] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tableMissing, setTableMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Live totals from get_meal_demand_totals RPC (NO student IDs)
  const [totals, setTotals] = useState<{
    eligible: number;
    yes: number;
    no: number;
    noReply: number;
    cutoffAt: string | null;
    isOpen: boolean;
    eligibleSource: string;
  }>({
    eligible: 0,
    yes: 0,
    no: 0,
    noReply: 0,
    cutoffAt: null,
    isOpen: true,
    eligibleSource: 'profiles',
  });

  // Config / settings inputs
  const [cutoffTime, setCutoffTime] = useState('08:30');
  const [cutoffDayOffset, setCutoffDayOffset] = useState<number>(0);
  const [safetyBufferInput, setSafetyBufferInput] = useState(String(DEFAULT_SAFETY_BUFFER_PCT));
  const [replyGapOverrideInput, setReplyGapOverrideInput] = useState('');
  const [eligibleOverrideInput, setEligibleOverrideInput] = useState('');
  const [slotCutoffOverrideInput, setSlotCutoffOverrideInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Dish catalog + drafts
  const [slotDishes, setSlotDishes] = useState<DishRef[]>([]);
  const [dishDrafts, setDishDrafts] = useState<Record<string, DishDraft>>({});
  const [expectedOverrideInput, setExpectedOverrideInput] = useState('');
  const [savedPrediction, setSavedPrediction] = useState<SavedPredictionRow | null>(null);
  const [savingPrediction, setSavingPrediction] = useState(false);

  // History (real vs sample cleanly tagged)
  const [mealHistory, setMealHistory] = useState<HistoricalMealRecord[]>([]);
  const [dishActualHistory, setDishActualHistory] = useState<HistoricalDishActual[]>([]);

  // Post-meal actuals form
  const [servedPlatesInput, setServedPlatesInput] = useState('');
  const [soldOutInput, setSoldOutInput] = useState(false);
  const [walkInsActualInput, setWalkInsActualInput] = useState('');
  const [actualNotesInput, setActualNotesInput] = useState('');
  const [savingActuals, setSavingActuals] = useState(false);

  const loadDemandData = useCallback(
    async (isManual = false) => {
      if (!isSupabaseConfigured) {
        setError('Supabase is not configured.');
        setLoading(false);
        return;
      }

      if (isManual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const weekday = getWeekdayNameFromIso(selectedDate);

        const actualsQuery = supabase
          .from('meal_actuals')
          .select(
            'id, meal_date, meal_type, mess_type, served_plates, sold_out, walk_ins_actual, eligible_snapshot, yes_snapshot, no_snapshot, no_reply_snapshot, predicted_diners_snapshot, notes, is_sample'
          )
          .eq('meal_type', selectedMeal)
          .eq('mess_type', selectedMess)
          .order('meal_date', { ascending: false })
          .limit(40);

        const dishActualsQuery = supabase
          .from('meal_dish_actuals')
          .select(
            'dish_name, meal_date, meal_type, cooked_qty, leftover_qty, portion_unit, served_plates, sold_out, is_sample'
          )
          .eq('meal_type', selectedMeal)
          .eq('mess_type', selectedMess)
          .order('meal_date', { ascending: false })
          .limit(300);

        const [
          totalsRes,
          settingsRes,
          overrideRes,
          menuRes,
          dishesRes,
          portionsRes,
          predRes,
          actualsRes,
          dishActualsRes,
        ] = await Promise.all([
          supabase.rpc('get_meal_demand_totals', {
            p_meal_date: selectedDate,
            p_meal_type: selectedMeal,
            p_mess_type: selectedMess,
          }),
          supabase
            .from('mess_demand_settings')
            .select(
              'meal_type, mess_type, cutoff_time, cutoff_day_offset, safety_buffer_pct, reply_gap_rate_override, eligible_students_override'
            )
            .eq('meal_type', selectedMeal)
            .eq('mess_type', selectedMess)
            .maybeSingle(),
          supabase
            .from('mess_demand_slot_overrides')
            .select(
              'cutoff_at, eligible_students_override, safety_buffer_pct_override, reply_gap_rate_override'
            )
            .eq('meal_date', selectedDate)
            .eq('meal_type', selectedMeal)
            .eq('mess_type', selectedMess)
            .maybeSingle(),
          supabase
            .from('mess_menu')
            .select('menu_date, day_of_week, meal_type, dish_name')
            .eq('meal_type', selectedMeal),
          supabase
            .from('dishes')
            .select('id, name, meal_type, active')
            .eq('meal_type', selectedMeal)
            .eq('active', true)
            .order('name', { ascending: true }),
          supabase
            .from('dish_portions')
            .select('dish_id, dish_name, meal_type, portion_qty, portion_unit')
            .eq('meal_type', selectedMeal),
          supabase
            .from('meal_predictions')
            .select('id, predicted_diners, override_diners, saved_at')
            .eq('meal_date', selectedDate)
            .eq('meal_type', selectedMeal)
            .eq('mess_type', selectedMess)
            .eq('is_sample', false)
            .maybeSingle(),
          includeSample ? actualsQuery : actualsQuery.eq('is_sample', false),
          includeSample ? dishActualsQuery : dishActualsQuery.eq('is_sample', false),
        ]);

        if (
          isMissingTableError(totalsRes.error) ||
          isMissingTableError(settingsRes.error) ||
          isMissingTableError(actualsRes.error)
        ) {
          setTableMissing(true);
          setLoading(false);
          setRefreshing(false);
          return;
        }
        setTableMissing(false);

        if (totalsRes.error) {
          setError(totalsRes.error.message || 'Could not load demand totals.');
        } else if (Array.isArray(totalsRes.data) && totalsRes.data[0]) {
          const row = totalsRes.data[0] as TotalsRow;
          setTotals({
            eligible: Number(row.eligible_students) || 0,
            yes: Number(row.yes_count) || 0,
            no: Number(row.no_count) || 0,
            noReply: Number(row.no_reply_count) || 0,
            cutoffAt: row.cutoff_at,
            isOpen: Boolean(row.is_open),
            eligibleSource: row.eligible_source || 'profiles',
          });
        }

        const s = settingsRes.data as DemandSettingRow | null;
        const ov = overrideRes.data as SlotOverrideRow | null;
        if (s) {
          setCutoffTime(String(s.cutoff_time).slice(0, 5));
          setCutoffDayOffset(Number(s.cutoff_day_offset) === -1 ? -1 : 0);
          setSafetyBufferInput(
            String(
              ov?.safety_buffer_pct_override ?? s.safety_buffer_pct ?? DEFAULT_SAFETY_BUFFER_PCT
            )
          );
          const effectiveGap = ov?.reply_gap_rate_override ?? s.reply_gap_rate_override;
          setReplyGapOverrideInput(
            effectiveGap !== null && effectiveGap !== undefined ? String(effectiveGap) : ''
          );
          const effectiveEligible = ov?.eligible_students_override ?? s.eligible_students_override;
          setEligibleOverrideInput(
            effectiveEligible !== null && effectiveEligible !== undefined
              ? String(effectiveEligible)
              : ''
          );
        }
        setSlotCutoffOverrideInput(ov?.cutoff_at ? toIstDatetimeLocalValue(ov.cutoff_at) : '');

        // Resolve dishes for this date & meal from mess_menu first, else active dishes.
        const dishByName = new Map<string, string>();
        for (const d of (dishesRes.data ?? []) as Array<{ id: string; name: string }>) {
          dishByName.set(d.name.trim().toLowerCase(), d.id);
        }

        const menuRows = (menuRes.data ?? []) as Array<{
          menu_date?: string | null;
          day_of_week?: string | null;
          dish_name?: string | null;
        }>;
        const datedMenu = menuRows.filter(
          (r) => r.menu_date && r.menu_date.slice(0, 10) === selectedDate
        );
        const selectedMenu =
          datedMenu.length > 0
            ? datedMenu
            : menuRows.filter(
                (r) =>
                  !r.menu_date &&
                  r.day_of_week?.trim().toLowerCase() === weekday
              );

        const resolvedDishes: DishRef[] = [];
        const seenNames = new Set<string>();
        if (selectedMenu.length > 0) {
          for (const row of selectedMenu) {
            const name = row.dish_name?.trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (seenNames.has(key)) continue;
            seenNames.add(key);
            resolvedDishes.push({
              id: dishByName.get(key) ?? null,
              name,
              mealType: selectedMeal,
            });
          }
        } else {
          for (const d of (dishesRes.data ?? []) as Array<{ id: string; name: string }>) {
            const name = d.name.trim();
            const key = name.toLowerCase();
            if (seenNames.has(key)) continue;
            seenNames.add(key);
            resolvedDishes.push({ id: d.id, name, mealType: selectedMeal });
          }
        }
        setSlotDishes(resolvedDishes);

        // Saved prediction + per-dish overrides
        const predRow = predRes.data as SavedPredictionRow | null;
        setSavedPrediction(predRow);
        setExpectedOverrideInput(
          predRow?.override_diners !== null && predRow?.override_diners !== undefined
            ? String(predRow.override_diners)
            : ''
        );

        const savedDishMap = new Map<string, SavedDishPredictionRow>();
        if (predRow?.id) {
          const { data: savedDishes } = await supabase
            .from('meal_dish_predictions')
            .select('dish_name, predicted_total_qty, override_total_qty')
            .eq('prediction_id', predRow.id);
          for (const sd of (savedDishes ?? []) as SavedDishPredictionRow[]) {
            savedDishMap.set(sd.dish_name.trim().toLowerCase(), sd);
          }
        }

        // Portion defaults lookup
        const portionMap = new Map<string, { qty: number; unit: PortionUnit }>();
        for (const p of (portionsRes.data ?? []) as DishPortionRow[]) {
          portionMap.set(p.dish_name.trim().toLowerCase(), {
            qty: Number(p.portion_qty),
            unit: normalizeUnit(p.portion_unit),
          });
        }

        // Existing post-meal actuals for selectedDate (real record only)
        const actualList = ((actualsRes.data ?? []) as ActualRow[]).map<HistoricalMealRecord>(
          (r) => ({
            mealDate: r.meal_date,
            mealType: normalizeMealType(r.meal_type),
            messType: (r.mess_type as MessType) || 'all',
            eligible: r.eligible_snapshot,
            yes: r.yes_snapshot,
            no: r.no_snapshot,
            noReply: r.no_reply_snapshot,
            servedPlates: r.served_plates,
            soldOut: Boolean(r.sold_out),
            walkInsActual: r.walk_ins_actual,
            predictedDiners:
              r.predicted_diners_snapshot !== null ? Number(r.predicted_diners_snapshot) : null,
            isSample: Boolean(r.is_sample),
          })
        );
        setMealHistory(actualList);

        const existingRealActual = ((actualsRes.data ?? []) as ActualRow[]).find(
          (r) => r.meal_date === selectedDate && !r.is_sample
        );
        if (existingRealActual) {
          setServedPlatesInput(String(existingRealActual.served_plates));
          setSoldOutInput(Boolean(existingRealActual.sold_out));
          setWalkInsActualInput(
            existingRealActual.walk_ins_actual !== null
              ? String(existingRealActual.walk_ins_actual)
              : ''
          );
          setActualNotesInput(existingRealActual.notes ?? '');
        } else {
          setServedPlatesInput('');
          setSoldOutInput(false);
          setWalkInsActualInput('');
          setActualNotesInput('');
        }

        const dishActualRows = (dishActualsRes.data ?? []) as DishActualRow[];
        setDishActualHistory(
          dishActualRows.map((d) => ({
            mealDate: d.meal_date,
            dishName: d.dish_name,
            mealType: normalizeMealType(d.meal_type),
            cookedQty: Number(d.cooked_qty),
            leftoverQty: Number(d.leftover_qty),
            servedPlates: d.served_plates,
            soldOut: Boolean(d.sold_out),
            portionUnit: normalizeUnit(d.portion_unit),
            isSample: Boolean(d.is_sample),
          }))
        );

        const existingDishActualMap = new Map<string, DishActualRow>();
        for (const da of dishActualRows) {
          if (da.meal_date === selectedDate && !da.is_sample) {
            existingDishActualMap.set(da.dish_name.trim().toLowerCase(), da);
          }
        }

        const drafts: Record<string, DishDraft> = {};
        for (const dish of resolvedDishes) {
          const key = dish.name.toLowerCase();
          const savedPortion = portionMap.get(key);
          const savedPred = savedDishMap.get(key);
          const existingActual = existingDishActualMap.get(key);
          drafts[dish.name] = {
            portionQty: savedPortion ? String(savedPortion.qty) : '150',
            portionUnit: savedPortion ? savedPortion.unit : 'g',
            overrideTotalQty:
              savedPred?.override_total_qty !== null && savedPred?.override_total_qty !== undefined
                ? String(savedPred.override_total_qty)
                : '',
            cookedQty: existingActual ? String(existingActual.cooked_qty) : '',
            leftoverQty: existingActual ? String(existingActual.leftover_qty) : '0',
          };
        }
        setDishDrafts(drafts);
      } catch {
        setError('Could not load demand prediction data. Please try again.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [includeSample, selectedDate, selectedMeal, selectedMess]
  );

  useEffect(() => {
    void loadDemandData(false);
  }, [loadDemandData]);

  // Deterministic calculations (no AI model)
  const safetyBufferPct = useMemo(() => {
    const val = Number(safetyBufferInput);
    if (!Number.isFinite(val)) return DEFAULT_SAFETY_BUFFER_PCT;
    return Math.max(0, Math.min(100, val));
  }, [safetyBufferInput]);

  const parsedReplyGapOverride = useMemo(() => {
    if (!replyGapOverrideInput.trim()) return null;
    const num = Number(replyGapOverrideInput);
    if (!Number.isFinite(num) || num < 0 || num > 1) return null;
    return num;
  }, [replyGapOverrideInput]);

  const replyGapResult = useMemo(
    () => computeReplyGapRate(mealHistory, parsedReplyGapOverride),
    [mealHistory, parsedReplyGapOverride]
  );

  const walkInsResult = useMemo(() => computeWalkIns(mealHistory), [mealHistory]);

  const expectedDiners = useMemo(
    () =>
      computeExpectedDiners({
        yes: totals.yes,
        noReply: totals.noReply,
        replyGapRate: replyGapResult.rate,
        walkIns: walkInsResult.walkIns,
      }),
    [replyGapResult.rate, totals.noReply, totals.yes, walkInsResult.walkIns]
  );

  const effectiveDiners = useMemo(() => {
    if (!expectedOverrideInput.trim()) return expectedDiners;
    const num = Number(expectedOverrideInput);
    if (!Number.isFinite(num) || num < 0) return expectedDiners;
    return roundTo(num, 2);
  }, [expectedDiners, expectedOverrideInput]);

  const confidenceLevel = useMemo(
    () => getConfidenceLevel(replyGapResult.sampleCount),
    [replyGapResult.sampleCount]
  );
  const confidenceLabel = getConfidenceLabel(confidenceLevel);

  const errorSummary = useMemo(
    () => computePredictionErrors(mealHistory),
    [mealHistory]
  );

  const dishCalculations = useMemo(() => {
    return slotDishes.map((dish) => {
      const draft = dishDrafts[dish.name] ?? {
        portionQty: '150',
        portionUnit: 'g' as PortionUnit,
        overrideTotalQty: '',
        cookedQty: '',
        leftoverQty: '0',
      };
      const basePortion = Math.max(0.01, Number(draft.portionQty) || 150);
      const matchingHistory = dishActualHistory.filter(
        (h) => h.dishName.trim().toLowerCase() === dish.name.trim().toLowerCase()
      );
      const portionAdj = computeAdjustedPortion(basePortion, matchingHistory, draft.portionUnit);
      const predictedQty = computeDishQuantity(
        expectedDiners,
        portionAdj.adjustedPortion,
        safetyBufferPct
      );
      const overriddenQty =
        draft.overrideTotalQty.trim() && Number.isFinite(Number(draft.overrideTotalQty))
          ? Math.max(0, Number(draft.overrideTotalQty))
          : null;

      return {
        dish,
        draft,
        portionAdj,
        predictedQty,
        overriddenQty,
      };
    });
  }, [dishActualHistory, dishDrafts, expectedDiners, safetyBufferPct, slotDishes]);

  function updateDishDraft(dishName: string, patch: Partial<DishDraft>) {
    setDishDrafts((prev) => ({
      ...prev,
      [dishName]: {
        ...(prev[dishName] ?? {
          portionQty: '150',
          portionUnit: 'g',
          overrideTotalQty: '',
          cookedQty: '',
          leftoverQty: '0',
        }),
        ...patch,
      },
    }));
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!isSupabaseConfigured || !user?.id) return;

    const bufferNum = Number(safetyBufferInput);
    if (!Number.isFinite(bufferNum) || bufferNum < 0 || bufferNum > 100) {
      setError('Safety buffer must be between 0% and 100%.');
      return;
    }

    let gapOverride: number | null = null;
    if (replyGapOverrideInput.trim()) {
      const parsed = Number(replyGapOverrideInput);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        setError('Reply gap rate must be between 0 and 1 (for example 0.7).');
        return;
      }
      gapOverride = parsed;
    }

    let eligibleOverride: number | null = null;
    if (eligibleOverrideInput.trim()) {
      const parsed = Number(eligibleOverrideInput);
      if (!Number.isInteger(parsed) || parsed < 0) {
        setError('Eligible students override must be a whole number (0 or higher).');
        return;
      }
      eligibleOverride = parsed;
    }

    let cutoffOverrideIso: string | null = null;
    if (slotCutoffOverrideInput.trim()) {
      cutoffOverrideIso = istLocalInputToIso(slotCutoffOverrideInput.trim());
      if (!cutoffOverrideIso) {
        setError('Enter a valid date/time override (IST / Asia/Kolkata).');
        return;
      }
    }

    setSavingSettings(true);
    setError(null);
    setNotice(null);

    try {
      const { error: settingsErr } = await supabase
        .from('mess_demand_settings')
        .upsert(
          {
            meal_type: selectedMeal,
            mess_type: selectedMess,
            cutoff_time: `${cutoffTime}:00`,
            cutoff_day_offset: cutoffDayOffset,
            safety_buffer_pct: bufferNum,
            reply_gap_rate_override: gapOverride,
            eligible_students_override: eligibleOverride,
            updated_by: user.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'meal_type,mess_type' }
        );

      if (settingsErr) {
        setError(settingsErr.message);
        return;
      }

      if (cutoffOverrideIso) {
        const { error: ovErr } = await supabase
          .from('mess_demand_slot_overrides')
          .upsert(
            {
              meal_date: selectedDate,
              meal_type: selectedMeal,
              mess_type: selectedMess,
              cutoff_at: cutoffOverrideIso,
              updated_by: user.id,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'meal_date,meal_type,mess_type' }
          );
        if (ovErr) {
          setError(ovErr.message);
          return;
        }
      } else {
        await supabase
          .from('mess_demand_slot_overrides')
          .delete()
          .eq('meal_date', selectedDate)
          .eq('meal_type', selectedMeal)
          .eq('mess_type', selectedMess);
      }

      setNotice('Cutoff, buffer, and demand settings saved (Asia/Kolkata enforced).');
      await loadDemandData(true);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSavePredictionAndPortions() {
    if (!isSupabaseConfigured || !user?.id) return;

    let overrideDiners: number | null = null;
    if (expectedOverrideInput.trim()) {
      const num = Number(expectedOverrideInput);
      if (!Number.isFinite(num) || num < 0) {
        setError('Override diners must be 0 or higher.');
        return;
      }
      overrideDiners = roundTo(num, 2);
    }

    setSavingPrediction(true);
    setError(null);
    setNotice(null);

    try {
      // 1. Save default dish portions per dish
      for (const item of dishCalculations) {
        const qty = Number(item.draft.portionQty);
        if (!Number.isFinite(qty) || qty <= 0) continue;

        const { data: existingPortion } = await supabase
          .from('dish_portions')
          .select('id')
          .ilike('dish_name', item.dish.name)
          .eq('meal_type', selectedMeal)
          .maybeSingle();

        if (existingPortion?.id) {
          await supabase
            .from('dish_portions')
            .update({
              dish_id: item.dish.id,
              portion_qty: qty,
              portion_unit: item.draft.portionUnit,
              updated_by: user.id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingPortion.id);
        } else {
          await supabase.from('dish_portions').insert({
            dish_id: item.dish.id,
            dish_name: item.dish.name,
            meal_type: selectedMeal,
            portion_qty: qty,
            portion_unit: item.draft.portionUnit,
            updated_by: user.id,
          });
        }
      }

      // 2. Save prediction header (stores BOTH predicted and override values)
      const { data: savedHeader, error: predErr } = await supabase
        .from('meal_predictions')
        .upsert(
          {
            meal_date: selectedDate,
            meal_type: selectedMeal,
            mess_type: selectedMess,
            eligible_students: totals.eligible,
            yes_count: totals.yes,
            no_count: totals.no,
            no_reply_count: totals.noReply,
            reply_gap_rate_used: replyGapResult.rate,
            reply_gap_rate_is_override: replyGapResult.isOverride,
            walk_ins_used: walkInsResult.walkIns,
            safety_buffer_pct: safetyBufferPct,
            predicted_diners: expectedDiners,
            override_diners: overrideDiners,
            confidence_label: confidenceLevel,
            similar_records_count: replyGapResult.sampleCount,
            is_sample: false,
            saved_by: user.id,
            saved_at: new Date().toISOString(),
          },
          { onConflict: 'meal_date,meal_type,mess_type,is_sample' }
        )
        .select('id, predicted_diners, override_diners, saved_at')
        .single();

      if (predErr || !savedHeader) {
        setError(predErr?.message || 'Could not save prediction.');
        return;
      }

      // 3. Save per-dish predictions (both predicted and override quantities)
      if (dishCalculations.length > 0) {
        const rows = dishCalculations.map((item) => ({
          prediction_id: savedHeader.id,
          dish_id: item.dish.id,
          dish_name: item.dish.name,
          portion_unit: item.draft.portionUnit,
          base_portion_qty: item.portionAdj.basePortion,
          adjusted_portion_qty: item.portionAdj.adjustedPortion,
          portion_sample_count: item.portionAdj.sampleCount,
          sold_out_adjusted: item.portionAdj.soldOutAdjusted,
          predicted_total_qty: item.predictedQty,
          override_total_qty: item.overriddenQty,
        }));

        const { error: dishPredErr } = await supabase
          .from('meal_dish_predictions')
          .upsert(rows, { onConflict: 'prediction_id,dish_name' });

        if (dishPredErr) {
          setError(dishPredErr.message);
          return;
        }
      }

      setSavedPrediction(savedHeader as SavedPredictionRow);
      setNotice('Saved predicted values, portion sizes, and any staff overrides.');
      await loadDemandData(true);
    } finally {
      setSavingPrediction(false);
    }
  }

  async function handleSaveActuals(e: FormEvent) {
    e.preventDefault();
    if (!isSupabaseConfigured || !user?.id) return;

    const served = Number(servedPlatesInput);
    if (!Number.isInteger(served) || served < 0) {
      setError('Plates served must be a whole number (0 or higher).');
      return;
    }

    let walkInsActual: number | null = null;
    if (walkInsActualInput.trim()) {
      const parsed = Number(walkInsActualInput);
      if (!Number.isInteger(parsed) || parsed < 0) {
        setError('Measured walk-ins must be a whole number (or leave blank).');
        return;
      }
      walkInsActual = parsed;
    }

    setSavingActuals(true);
    setError(null);
    setNotice(null);

    try {
      const predictedSnapshot = savedPrediction
        ? Number(savedPrediction.override_diners ?? savedPrediction.predicted_diners)
        : expectedDiners;

      const { data: actualHeader, error: actErr } = await supabase
        .from('meal_actuals')
        .upsert(
          {
            meal_date: selectedDate,
            meal_type: selectedMeal,
            mess_type: selectedMess,
            served_plates: served,
            sold_out: soldOutInput,
            walk_ins_actual: walkInsActual,
            eligible_snapshot: totals.eligible,
            yes_snapshot: totals.yes,
            no_snapshot: totals.no,
            no_reply_snapshot: totals.noReply,
            predicted_diners_snapshot: predictedSnapshot,
            notes: actualNotesInput.trim() || null,
            is_sample: false,
            recorded_by: user.id,
            recorded_at: new Date().toISOString(),
          },
          { onConflict: 'meal_date,meal_type,mess_type,is_sample' }
        )
        .select('id')
        .single();

      if (actErr || !actualHeader) {
        setError(actErr?.message || 'Could not save post-meal actuals.');
        return;
      }

      const dishRows = dishCalculations
        .filter((item) => item.draft.cookedQty.trim() !== '')
        .map((item) => {
          const cooked = Math.max(0, Number(item.draft.cookedQty) || 0);
          const leftover = Math.max(0, Number(item.draft.leftoverQty) || 0);
          return {
            meal_actual_id: actualHeader.id,
            dish_id: item.dish.id,
            dish_name: item.dish.name,
            meal_date: selectedDate,
            meal_type: selectedMeal,
            mess_type: selectedMess,
            cooked_qty: cooked,
            leftover_qty: leftover,
            portion_unit: item.draft.portionUnit,
            served_plates: served,
            sold_out: soldOutInput,
            is_sample: false,
          };
        });

      if (dishRows.length > 0) {
        const { error: dishActErr } = await supabase
          .from('meal_dish_actuals')
          .upsert(dishRows, { onConflict: 'meal_actual_id,dish_name' });
        if (dishActErr) {
          setError(dishActErr.message);
          return;
        }
      }

      setNotice('Post-meal actuals saved to real history.');
      await loadDemandData(true);
    } finally {
      setSavingActuals(false);
    }
  }

  const confidenceBadgeClass =
    confidenceLevel === 'high'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : confidenceLevel === 'medium'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-800';

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {onBackToHome && (
            <button
              type="button"
              onClick={onBackToHome}
              className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-indigo-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Mess Home
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Mess Demand Prediction
            </h1>
            <span
              className={`rounded-md border px-2 py-0.5 text-xs font-medium ${confidenceBadgeClass}`}
            >
              {confidenceLabel} ({replyGapResult.sampleCount} records)
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Deterministic headcount and dish quantity planning using live attendance totals and past meal records (no AI model for numbers).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDemandData(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </header>

      {/* Filters & Real vs Sample Toggle */}
      <section className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Date</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="block min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Meal</span>
            <select
              value={selectedMeal}
              onChange={(e) => setSelectedMeal(e.target.value as MealType)}
              className="block min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              {MEAL_ORDER.map((m) => (
                <option key={m} value={m}>
                  {MEAL_LABELS[m]}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-600">Mess</span>
            <select
              value={selectedMess}
              onChange={(e) => setSelectedMess(e.target.value as MessType)}
              className="block min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              {MESS_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={includeSample}
            onChange={(e) => setIncludeSample(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
          />
          <span>Include sample data (testing only)</span>
        </label>
      </section>

      {includeSample && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            Sample data is currently included for testing charts and portion math. Uncheck &ldquo;Include sample data&rdquo; for real-only hostel planning.
          </p>
        </div>
      )}

      {tableMissing && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            Run migration <span className="font-mono">013_mess_demand_prediction.sql</span> in Supabase SQL Editor to enable Mess Demand Prediction.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Eligible students</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
            {loading ? '—' : totals.eligible}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Source: {totals.eligibleSource}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Yes (Eating)</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-emerald-700">
            {loading ? '—' : totals.yes}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Totals only (private)</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">No (Not eating)</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-700">
            {loading ? '—' : totals.no}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Walk-ins: {walkInsResult.walkIns} ({walkInsResult.measurableCount > 0 ? 'measured avg' : 'unmeasurable -> 0'})
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">No reply</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-700">
            {loading ? '—' : totals.noReply}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Gap rate: {replyGapResult.rate}{' '}
            {replyGapResult.isOverride
              ? '(override)'
              : replyGapResult.usedDefault
                ? '(default)'
                : '(auto)'}
          </p>
        </div>
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
          <p className="text-xs font-medium text-indigo-800">Expected diners</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-indigo-950">
            {loading ? '—' : Math.ceil(effectiveDiners)}
          </p>
          <p className="mt-1 text-[11px] text-indigo-800/80">
            Formula: {roundTo(expectedDiners, 1)}
            {expectedOverrideInput.trim() ? ' (overridden)' : ''} · Buffer {safetyBufferPct}%
          </p>
        </div>
      </section>

      {/* Formula + Cutoff Strip */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 sm:flex-row sm:items-center sm:justify-between">
        <p>
          <span className="font-semibold text-slate-900">Formula:</span>{' '}
          <span className="font-mono">
            expected = {totals.yes} + ({totals.noReply} × {replyGapResult.rate}) + {walkInsResult.walkIns} = {roundTo(expectedDiners, 2)}
          </span>
        </p>
        <p className="inline-flex items-center gap-1.5 font-medium text-slate-700 whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          <span>
            {totals.isOpen ? 'RSVP Open' : 'RSVP Closed'} · Cutoff: {formatIstDateTime(totals.cutoffAt)}
          </span>
        </p>
      </div>

      {/* Dishes & Quantity Table + Override */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Quantity Needed per Dish
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              <span className="font-mono">quantity = expected × portion × (1 + buffer)</span>. Portions adjust automatically from the last 4–8 valid records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <span className="whitespace-nowrap">Override diners:</span>
              <input
                type="number"
                min={0}
                step="1"
                value={expectedOverrideInput}
                onChange={(e) => setExpectedOverrideInput(e.target.value)}
                placeholder={String(Math.ceil(expectedDiners))}
                className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void handleSavePredictionAndPortions()}
              disabled={savingPrediction || tableMissing}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
            >
              {savingPrediction ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Save prediction &amp; overrides
            </button>
          </div>
        </div>

        {dishCalculations.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center">
            <UtensilsCrossed className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-800">
              No dishes published for {MEAL_LABELS[selectedMeal]} on {selectedDate}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Publish a menu or add active dishes for this meal slot to calculate dish quantities.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 pr-3">Dish</th>
                  <th className="py-2.5 px-2">Base portion</th>
                  <th className="py-2.5 px-2">Unit</th>
                  <th className="py-2.5 px-2">Adjusted portion</th>
                  <th className="py-2.5 px-2">Predicted qty</th>
                  <th className="py-2.5 pl-2">Override qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dishCalculations.map(({ dish, draft, portionAdj, predictedQty }) => (
                  <tr key={dish.name} className="align-middle">
                    <td className="py-3 pr-3 font-medium text-slate-900">{dish.name}</td>
                    <td className="py-3 px-2">
                      <input
                        type="number"
                        min="0.1"
                        step="any"
                        value={draft.portionQty}
                        onChange={(e) => updateDishDraft(dish.name, { portionQty: e.target.value })}
                        className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
                      />
                    </td>
                    <td className="py-3 px-2">
                      <select
                        value={draft.portionUnit}
                        onChange={(e) =>
                          updateDishDraft(dish.name, {
                            portionUnit: e.target.value as PortionUnit,
                          })
                        }
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-indigo-600 focus:outline-none"
                      >
                        {PORTION_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-2">
                      <div className="flex flex-col">
                        <span className="font-mono font-medium text-slate-800">
                          {portionAdj.adjustedPortion} {draft.portionUnit}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {portionAdj.usedAdjustment
                            ? `From ${portionAdj.sampleCount} meals`
                            : `Default (${portionAdj.sampleCount}/4 min)`}
                          {portionAdj.soldOutAdjusted && (
                            <span className="ml-1 font-medium text-rose-700">
                              · {portionAdj.soldOutCount} sold out (+10%)
                            </span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-2 font-mono font-semibold text-indigo-900">
                      {formatQuantityWithUnit(predictedQty, draft.portionUnit)}
                    </td>
                    <td className="py-3 pl-2">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={draft.overrideTotalQty}
                        onChange={(e) =>
                          updateDishDraft(dish.name, { overrideTotalQty: e.target.value })
                        }
                        placeholder="Optional"
                        className="w-24 rounded-md border border-slate-300 px-2 py-1 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Two-Column: Settings + Post-Meal Actuals */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Settings */}
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Settings2 className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              Cutoff &amp; Prediction Settings
            </h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Cutoff time (IST)</span>
              <input
                type="time"
                value={cutoffTime}
                onChange={(e) => setCutoffTime(e.target.value)}
                required
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Cutoff day</span>
              <select
                value={cutoffDayOffset}
                onChange={(e) => setCutoffDayOffset(Number(e.target.value))}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-600 focus:outline-none"
              >
                <option value={-1}>Previous day</option>
                <option value={0}>Same day</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Safety buffer (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={safetyBufferInput}
                onChange={(e) => setSafetyBufferInput(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Reply gap rate override (0–1)
              </span>
              <input
                type="number"
                min={0}
                max={1}
                step="0.01"
                value={replyGapOverrideInput}
                onChange={(e) => setReplyGapOverrideInput(e.target.value)}
                placeholder={`Auto (${replyGapResult.autoRate})`}
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Eligible students override
              </span>
              <input
                type="number"
                min={0}
                step="1"
                value={eligibleOverrideInput}
                onChange={(e) => setEligibleOverrideInput(e.target.value)}
                placeholder="Auto from active profiles"
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Exact cutoff for {selectedDate} (IST)
              </span>
              <input
                type="datetime-local"
                value={slotCutoffOverrideInput}
                onChange={(e) => setSlotCutoffOverrideInput(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-600 focus:outline-none"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={savingSettings || tableMissing}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {savingSettings ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Save settings
          </button>
        </form>

        {/* Post-Meal Actuals */}
        <form
          onSubmit={(e) => void handleSaveActuals(e)}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-semibold text-slate-900">
              Post-Meal Actuals ({selectedDate})
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Enter actual plates served and dish cooking figures after the meal to improve future predictions.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Plates served</span>
              <input
                type="number"
                min={0}
                step="1"
                required
                value={servedPlatesInput}
                onChange={(e) => setServedPlatesInput(e.target.value)}
                placeholder="e.g. 165"
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Measured walk-ins (optional)
              </span>
              <input
                type="number"
                min={0}
                step="1"
                value={walkInsActualInput}
                onChange={(e) => setWalkInsActualInput(e.target.value)}
                placeholder="Leave blank if unmeasurable"
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums focus:border-indigo-600 focus:outline-none"
              />
            </label>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
            <input
              type="checkbox"
              checked={soldOutInput}
              onChange={(e) => setSoldOutInput(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-rose-600"
            />
            <span>Food ran out (treated as higher demand than recorded)</span>
          </label>

          {slotDishes.length > 0 && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Per-dish cooked &amp; leftover
              </p>
              <div className="space-y-2">
                {slotDishes.map((dish) => {
                  const d = dishDrafts[dish.name];
                  if (!d) return null;
                  return (
                    <div
                      key={dish.name}
                      className="grid grid-cols-12 items-center gap-2 text-xs"
                    >
                      <span className="col-span-4 truncate font-medium text-slate-800">
                        {dish.name} ({d.portionUnit})
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={d.cookedQty}
                        onChange={(e) => updateDishDraft(dish.name, { cookedQty: e.target.value })}
                        placeholder="Cooked"
                        className="col-span-4 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums"
                      />
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={d.leftoverQty}
                        onChange={(e) =>
                          updateDishDraft(dish.name, { leftoverQty: e.target.value })
                        }
                        placeholder="Leftover"
                        className="col-span-4 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Notes (optional)</span>
            <input
              type="text"
              value={actualNotesInput}
              onChange={(e) => setActualNotesInput(e.target.value)}
              placeholder="e.g. Exam day, fewer hostellers"
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-600 focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={savingActuals || tableMissing}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {savingActuals ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Save post-meal actuals
          </button>
        </form>
      </div>

      {/* Chart & Average Error */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Predicted vs Served &amp; Average Error
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Accuracy across {errorSummary.count} completed {MEAL_LABELS[selectedMeal].toLowerCase()} records
              {includeSample ? ' (including sample data)' : ' (real data only)'}.
            </p>
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Avg error (MAE)</p>
              <p className="font-mono text-sm font-semibold text-slate-900">
                {errorSummary.count > 0 ? `${errorSummary.mae} plates` : '—'}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Avg % error</p>
              <p className="font-mono text-sm font-semibold text-slate-900">
                {errorSummary.mapePct !== null ? `${errorSummary.mapePct}%` : '—'}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Bias</p>
              <p className="font-mono text-sm font-semibold text-slate-900">
                {errorSummary.count > 0
                  ? `${errorSummary.bias > 0 ? '+' : ''}${errorSummary.bias}`
                  : '—'}
              </p>
            </div>
          </div>
        </div>

        <PredictedVsServedChart records={mealHistory} />

        {mealHistory.length > 0 && (
          <div className="overflow-x-auto pt-2">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 px-2">Yes</th>
                  <th className="py-2 px-2">No reply</th>
                  <th className="py-2 px-2">Predicted</th>
                  <th className="py-2 px-2">Served</th>
                  <th className="py-2 px-2">Est. extra (clamped)</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 pl-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mealHistory.slice(0, 12).map((row) => (
                  <tr key={`${row.mealDate}-${row.isSample ? 's' : 'r'}`}>
                    <td className="py-2 pr-3 font-mono text-slate-800">{row.mealDate}</td>
                    <td className="py-2 px-2 tabular-nums">{row.yes}</td>
                    <td className="py-2 px-2 tabular-nums">{row.noReply}</td>
                    <td className="py-2 px-2 font-mono tabular-nums text-indigo-800">
                      {row.predictedDiners !== null ? roundTo(row.predictedDiners, 1) : '—'}
                    </td>
                    <td className="py-2 px-2 font-mono font-semibold tabular-nums text-slate-900">
                      {row.servedPlates}
                    </td>
                    <td className="py-2 px-2 font-mono tabular-nums text-slate-700">
                      {estimateExtraDiners(row.servedPlates, row.yes, row.eligible)}
                    </td>
                    <td className="py-2 px-2">
                      {row.soldOut ? (
                        <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-800">
                          Sold out
                        </span>
                      ) : (
                        <span className="text-slate-500">OK</span>
                      )}
                    </td>
                    <td className="py-2 pl-2">
                      {row.isSample ? (
                        <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          Sample
                        </span>
                      ) : (
                        <span className="text-emerald-700">Real</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
