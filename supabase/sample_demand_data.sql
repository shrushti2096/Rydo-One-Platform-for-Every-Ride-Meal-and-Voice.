-- sample_demand_data.sql
-- SEPARATE SAMPLE DATA FOR TESTING MESS DEMAND PREDICTION
-- All rows inserted here are tagged with is_sample = true so they NEVER mix
-- with real hostel records unless staff explicitly toggle "Include sample data".
--
-- To remove all sample data later:
--   delete from public.meal_dish_actuals where is_sample = true;
--   delete from public.meal_actuals where is_sample = true;
--   delete from public.meal_predictions where is_sample = true;

-- Sample 12 historical lunch records (enough to cross the 10-record confidence threshold).
insert into public.meal_actuals (
  meal_date, meal_type, mess_type, served_plates, sold_out, walk_ins_actual,
  eligible_snapshot, yes_snapshot, no_snapshot, no_reply_snapshot,
  predicted_diners_snapshot, notes, is_sample
)
values
  (current_date - 12, 'lunch', 'all', 172, false, null, 220, 130, 35, 55, 168.5, 'Sample normal day', true),
  (current_date - 11, 'lunch', 'all', 180, true,  null, 220, 138, 30, 52, 174.4, 'Sample sold-out meal', true),
  (current_date - 10, 'lunch', 'all', 165, false, null, 220, 126, 40, 54, 163.8, 'Sample normal day', true),
  (current_date - 9,  'lunch', 'all', 176, false, null, 220, 134, 32, 54, 171.8, 'Sample normal day', true),
  (current_date - 8,  'lunch', 'all', 158, false, null, 220, 118, 48, 54, 155.8, 'Sample lower turnout', true),
  (current_date - 7,  'lunch', 'all', 182, true,  null, 220, 140, 28, 52, 176.4, 'Sample sold-out meal', true),
  (current_date - 6,  'lunch', 'all', 170, false, null, 220, 129, 36, 55, 167.5, 'Sample normal day', true),
  (current_date - 5,  'lunch', 'all', 174, false, null, 220, 132, 34, 54, 169.8, 'Sample normal day', true),
  (current_date - 4,  'lunch', 'all', 169, false, null, 220, 128, 38, 54, 165.8, 'Sample normal day', true),
  (current_date - 3,  'lunch', 'all', 178, false, null, 220, 136, 30, 54, 173.8, 'Sample normal day', true),
  (current_date - 2,  'lunch', 'all', 162, false, null, 220, 122, 44, 54, 159.8, 'Sample normal day', true),
  (current_date - 1,  'lunch', 'all', 175, false, null, 220, 135, 31, 54, 172.8, 'Sample normal day', true)
on conflict (meal_date, meal_type, mess_type, is_sample) do nothing;

-- Sample dish actuals (Rice & Dal Fry) so portion adjustment (last 4-8 meals) can be tested.
with sample_actuals as (
  select id, meal_date, served_plates, sold_out
  from public.meal_actuals
  where is_sample = true
    and meal_type = 'lunch'
    and mess_type = 'all'
)
insert into public.meal_dish_actuals (
  meal_actual_id, dish_name, meal_date, meal_type, mess_type,
  cooked_qty, leftover_qty, portion_unit, served_plates, sold_out, is_sample
)
select
  sa.id,
  'Steamed Rice',
  sa.meal_date,
  'lunch',
  'all',
  round((sa.served_plates * 215)::numeric, 2),
  case when sa.sold_out then 0 else round((sa.served_plates * 8)::numeric, 2) end,
  'g',
  sa.served_plates,
  sa.sold_out,
  true
from sample_actuals sa
on conflict (meal_actual_id, dish_name) do nothing;

with sample_actuals as (
  select id, meal_date, served_plates, sold_out
  from public.meal_actuals
  where is_sample = true
    and meal_type = 'lunch'
    and mess_type = 'all'
)
insert into public.meal_dish_actuals (
  meal_actual_id, dish_name, meal_date, meal_type, mess_type,
  cooked_qty, leftover_qty, portion_unit, served_plates, sold_out, is_sample
)
select
  sa.id,
  'Dal Fry',
  sa.meal_date,
  'lunch',
  'all',
  round((sa.served_plates * 160)::numeric, 2),
  case when sa.sold_out then 0 else round((sa.served_plates * 10)::numeric, 2) end,
  'ml',
  sa.served_plates,
  sa.sold_out,
  true
from sample_actuals sa
on conflict (meal_actual_id, dish_name) do nothing;
