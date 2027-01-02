import { useState } from 'react';
import {
  BellRing,
  ChevronDown,
  ChevronUp,
  Coffee,
  Cookie,
  MoonStar,
  Sun,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MEAL_TIMES,
  type MealType,
  type TomorrowMenuSummary,
} from '../lib/mess';

interface TomorrowMenuNotificationProps {
  summary: TomorrowMenuSummary;
  /** 'banner' renders as a prominent global notification bar; 'card' embeds directly on dashboards & previews. */
  variant?: 'banner' | 'card';
  /** Optional kicker override (e.g., "Live notification preview"). */
  kickerLabel?: string;
  /** Optional subtitle override. */
  subtitle?: string;
  /** Whether the 4-meal grid starts expanded. */
  defaultExpanded?: boolean;
  /** Show action button to open the full menu page. */
  onOpenMenu?: () => void;
  openMenuLabel?: string;
  /** Show dismiss control (used for global banners). */
  onDismiss?: () => void;
  /** Show desktop alert opt-in button when browser notifications are not yet enabled. */
  showDesktopAlertButton?: boolean;
}

const MEAL_STYLES: Record<
  MealType,
  {
    icon: typeof Coffee;
    tileClass: string;
    headingClass: string;
  }
> = {
  breakfast: {
    icon: Coffee,
    tileClass: 'bg-amber-100/90 text-amber-800',
    headingClass: 'text-amber-950',
  },
  lunch: {
    icon: Sun,
    tileClass: 'bg-indigo-100/90 text-indigo-800',
    headingClass: 'text-indigo-950',
  },
  snacks: {
    icon: Cookie,
    tileClass: 'bg-coral-100/90 text-coral-700',
    headingClass: 'text-slate-900',
  },
  dinner: {
    icon: MoonStar,
    tileClass: 'bg-iris-100/90 text-iris-800',
    headingClass: 'text-slate-900',
  },
};

export function TomorrowMenuNotification({
  summary,
  variant = 'card',
  kickerLabel,
  subtitle,
  defaultExpanded = true,
  onOpenMenu,
  openMenuLabel = 'View full menu',
  onDismiss,
  showDesktopAlertButton = false,
}: TomorrowMenuNotificationProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [desktopPerm, setDesktopPerm] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported'
  );

  const isBanner = variant === 'banner';
  const filledMealCount = MEAL_ORDER.filter((meal) => summary.meals[meal].length > 0).length;

  async function handleEnableDesktopAlerts() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setDesktopPerm(result);
    } catch {
      // Ignore permission prompt errors.
    }
  }

  return (
    <section
      role={isBanner ? 'status' : 'region'}
      aria-live={isBanner ? 'polite' : undefined}
      aria-label={summary.title}
      className={`rydo-banner-enter relative overflow-hidden rounded-2xl border ${
        isBanner
          ? 'border-amber-200/90 bg-gradient-to-br from-amber-50/95 via-white to-indigo-50/75 shadow-[0_14px_34px_-20px_rgba(181,100,18,0.42)]'
          : 'border-amber-200/80 bg-gradient-to-br from-amber-50/85 via-white to-iris-50/55 shadow-sm'
      }`}
    >
      {/* Subtle sunrise-to-dusk top accent ribbon matching the 4 meal slots */}
      <div aria-hidden="true" className="rydo-menu-ribbon h-[3px] w-full" />

      <div className={isBanner ? 'p-4 sm:p-5' : 'p-5 sm:p-6'}>
        {/* Top Header Row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 via-coral-600 to-iris-600 text-white shadow-sm">
              <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-slate-600">
                <span className="font-semibold text-amber-800">
                  {kickerLabel ?? (summary.isTomorrow ? "Tomorrow's menu alert" : 'Menu announcement')}
                </span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span>{summary.dateLabel}</span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span className="tabular-nums">
                  {filledMealCount} {filledMealCount === 1 ? 'meal' : 'meals'}
                </span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span className="tabular-nums">
                  {summary.totalDishes} {summary.totalDishes === 1 ? 'dish' : 'dishes'}
                </span>
              </p>

              <h2 className="mt-1 text-base font-bold tracking-tight text-slate-900 sm:text-lg">
                {summary.isTomorrow ? "Tomorrow's Mess Menu" : `Mess Menu · ${summary.dateLabel}`}
              </h2>

              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                {subtitle ??
                  'Breakfast, lunch, snacks, and dinner published for students and the warden.'}
              </p>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center gap-2 self-end sm:self-start shrink-0">
            {showDesktopAlertButton && desktopPerm === 'default' && (
              <button
                type="button"
                onClick={() => void handleEnableDesktopAlerts()}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 whitespace-nowrap shrink-0"
              >
                <BellRing className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                <span>Enable popups</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <span>{expanded ? 'Hide meals' : 'Show meals'}</span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            {onOpenMenu && (
              <button
                type="button"
                onClick={onOpenMenu}
                className="rydo-btn-primary inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                <span>{openMenuLabel}</span>
              </button>
            )}

            {onDismiss && (
              <button
                type="button"
                aria-label="Dismiss tomorrow's menu alert"
                onClick={onDismiss}
                className="inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white/90 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* 4-Meal Breakdown */}
        {expanded && (
          <div className="mt-4 grid gap-4 border-t border-slate-200/80 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            {MEAL_ORDER.map((meal) => {
              const items = summary.meals[meal];
              const style = MEAL_STYLES[meal];
              const Icon = style.icon;

              return (
                <div
                  key={meal}
                  className="flex min-w-0 flex-col border-b border-slate-200/60 pb-3 last:border-b-0 last:pb-0 sm:border-b-0 sm:pb-0"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${style.tileClass}`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className={`text-sm font-semibold leading-tight ${style.headingClass}`}>
                        {MEAL_LABELS[meal]}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] leading-tight tabular-nums text-slate-500">
                        {MEAL_TIMES[meal]}
                      </p>
                    </div>
                  </div>

                  {items.length === 0 ? (
                    <p className="mt-2.5 text-xs italic text-slate-400">
                      Not scheduled yet
                    </p>
                  ) : (
                    <ul className="mt-2.5 divide-y divide-slate-200/50">
                      {items.map((dish) => (
                        <li
                          key={dish.id}
                          className="flex items-baseline justify-between gap-2 py-1.5 text-xs first:pt-0 last:pb-0"
                        >
                          <span className="min-w-0 break-words font-medium text-slate-800">
                            {dish.name}
                          </span>
                          {dish.isVeg !== null && (
                            <span
                              className={`shrink-0 text-[11px] font-medium whitespace-nowrap ${
                                dish.isVeg ? 'text-emerald-700' : 'text-amber-800'
                              }`}
                            >
                              {dish.isVeg ? 'Veg' : 'Non-veg'}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
