import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMenuNotificationSummary,
  formatMenuDateShort,
  getTomorrowIstDate,
  getTomorrowIstWeekdayName,
  selectMenuRowsForDate,
} from '../mess.ts';

test('getTomorrowIstDate and weekday advance one day in Asia/Kolkata', () => {
  // 2027-01-02 19:00 UTC is 2027-01-03 00:30 AM IST -> tomorrow in IST is 2027-01-04 (Monday)
  const sample = new Date('2027-01-02T19:00:00Z');
  assert.equal(getTomorrowIstDate(sample), '2027-01-04');
  assert.equal(getTomorrowIstWeekdayName(sample), 'Monday');
  assert.match(formatMenuDateShort('2027-01-04'), /Mon/);
});

test('selectMenuRowsForDate prefers exact dated rows over weekday fallback', () => {
  const rows = [
    { id: '1', menu_date: '2027-01-03', day_of_week: 'Sunday', meal_type: 'breakfast', dish_name: 'Masala Dosa', is_veg: true },
    { id: '2', menu_date: null, day_of_week: 'Sunday', meal_type: 'breakfast', dish_name: 'Idli', is_veg: true },
  ];
  const selected = selectMenuRowsForDate(rows, '2027-01-03', 'Sunday');
  assert.equal(selected.length, 1);
  assert.equal(selected[0].dish_name, 'Masala Dosa');

  const fallback = selectMenuRowsForDate([rows[1]], '2027-01-03', 'Sunday');
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].dish_name, 'Idli');
});

test('buildMenuNotificationSummary groups all four meal slots and builds stable fingerprint', () => {
  const now = new Date('2027-01-02T10:00:00Z'); // IST 2027-01-02 -> tomorrow is 2027-01-03
  const rows = [
    { id: 'b1', meal_type: 'breakfast', dish_name: 'Poha', is_veg: true },
    { id: 'b2', meal_type: 'breakfast', dish_name: 'Boiled Eggs', is_veg: false },
    { id: 'l1', meal_type: 'lunch', dish_name: 'Paneer Butter Masala', is_veg: true },
    { id: 's1', meal_type: 'snacks', dish_name: 'Samosa & Chai', is_veg: true },
    { id: 'd1', meal_type: 'dinner', dish_name: 'Veg Pulao & Raita', is_veg: true },
    { id: 'dup', meal_type: 'breakfast', dish_name: 'poha', is_veg: true },
  ];

  const summary = buildMenuNotificationSummary(rows, '2027-01-03', now);
  assert.ok(summary);
  assert.equal(summary.isTomorrow, true);
  assert.equal(summary.totalDishes, 5);
  assert.equal(summary.meals.breakfast.length, 2);
  assert.equal(summary.meals.lunch.length, 1);
  assert.equal(summary.meals.snacks.length, 1);
  assert.equal(summary.meals.dinner.length, 1);
  assert.match(summary.title, /Tomorrow's Mess Menu/);
  assert.match(summary.body, /Breakfast: Poha, Boiled Eggs/);
  assert.match(summary.body, /Lunch: Paneer Butter Masala/);
  assert.match(summary.body, /Snacks: Samosa & Chai/);
  assert.match(summary.body, /Dinner: Veg Pulao & Raita/);

  const reversed = buildMenuNotificationSummary([...rows].reverse(), '2027-01-03', now);
  assert.ok(reversed);
  assert.equal(summary.fingerprint, reversed.fingerprint);
});

test('buildMenuNotificationSummary returns null when no valid dishes exist', () => {
  const empty = buildMenuNotificationSummary([{ meal_type: 'lunch', dish_name: '   ' }], '2027-01-03');
  assert.equal(empty, null);
});
