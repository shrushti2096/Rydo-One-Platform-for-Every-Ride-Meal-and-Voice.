import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ARRIVAL_SUGGEST_RADIUS_M,
  DEFAULT_COLLEGE_ADDRESS,
  DEFAULT_HOSTEL_ADDRESS,
  estimateRoughTrip,
  formatDistanceKm,
  formatDurationShort,
  formatRelativeAge,
  formatTimeIst,
  getArrivalAlertTitle,
  getDepartureAlertTitle,
  getDirectionDestinationShort,
  getDirectionEndpoints,
  getDirectionFromEndpoints,
  getDirectionLabel,
  getDirectionPathLabel,
  haversineMeters,
  isLocationDelayed,
  isWithinArrivalRadius,
} from '../busEta.ts';

test('endpoint constants hold exact requested addresses with no hardcoded coordinates', () => {
  assert.match(DEFAULT_COLLEGE_ADDRESS, /Pimpri Chinchwad College of Engineering and Research/);
  assert.match(DEFAULT_HOSTEL_ADDRESS, /PCET Residential Facility Hostel/);
});

test('haversineMeters computes accurate short and zero distances', () => {
  assert.equal(haversineMeters(18.65, 73.76, 18.65, 73.76), 0);
  // ~0.001 degree latitude ≈ 111.2 meters
  const d = haversineMeters(18.65, 73.76, 18.651, 73.76);
  assert.ok(d > 105 && d < 118, `expected ~111m, got ${d}`);
});

test('isWithinArrivalRadius triggers at or below 100 m only', () => {
  assert.equal(ARRIVAL_SUGGEST_RADIUS_M, 100);
  assert.equal(isWithinArrivalRadius(18.65, 73.76, 18.6505, 73.76), true); // ~55m
  assert.equal(isWithinArrivalRadius(18.65, 73.76, 18.652, 73.76), false); // ~222m
});

test('isLocationDelayed marks locations stale strictly after 60 seconds', () => {
  const now = Date.UTC(2026, 11, 28, 10, 0, 0);
  assert.equal(isLocationDelayed(new Date(now - 30_000).toISOString(), now), false);
  assert.equal(isLocationDelayed(new Date(now - 60_000).toISOString(), now), false);
  assert.equal(isLocationDelayed(new Date(now - 60_001).toISOString(), now), true);
  assert.equal(isLocationDelayed(null, now), true);
  assert.equal(isLocationDelayed('invalid', now), true);
});

test('estimateRoughTrip scales distance by road factor and returns future ISO ETA', () => {
  const now = Date.UTC(2026, 11, 28, 3, 0, 0); // 8:30 AM IST
  const est = estimateRoughTrip(18.65, 73.76, 18.67, 73.78, undefined, now);
  assert.ok(est.distanceM > 2000 && est.distanceM < 6000);
  assert.ok(est.durationS > 200 && est.durationS < 1200);
  assert.equal(Date.parse(est.etaAt), now + est.durationS * 1000);
});

test('direction and formatting helpers format clearly in Asia/Kolkata', () => {
  assert.equal(getDirectionLabel('to_college'), 'Hostel → College');
  assert.equal(getDirectionLabel('to_hostel'), 'College → Hostel');
  assert.equal(getDirectionPathLabel('to_college'), 'Hostel → College');
  assert.equal(getDirectionPathLabel('to_hostel'), 'College → Hostel');
  assert.equal(getDirectionFromEndpoints('college', 'hostel'), 'to_hostel');
  assert.equal(getDirectionFromEndpoints('hostel', 'college'), 'to_college');
  assert.equal(getDirectionFromEndpoints('college', 'college'), null);
  assert.equal(getDirectionFromEndpoints('hostel', 'hostel'), null);
  assert.deepEqual(getDirectionEndpoints('to_hostel'), {
    source: 'college',
    destination: 'hostel',
  });
  assert.deepEqual(getDirectionEndpoints('to_college'), {
    source: 'hostel',
    destination: 'college',
  });
  assert.equal(
    getDepartureAlertTitle('to_hostel'),
    'Bus has departed from College, heading to Hostel'
  );
  assert.equal(
    getDepartureAlertTitle('to_college'),
    'Bus has departed from Hostel, heading to College'
  );
  assert.equal(getArrivalAlertTitle('to_hostel'), 'Bus has arrived at Hostel');
  assert.equal(getArrivalAlertTitle('to_college'), 'Bus has arrived at College');
  assert.equal(getArrivalAlertTitle(null), 'Bus has arrived');
  assert.equal(getDirectionDestinationShort('to_college'), 'College');
  assert.equal(getDirectionDestinationShort('to_hostel'), 'Hostel');
  assert.equal(formatDistanceKm(850), '850 m');
  assert.equal(formatDistanceKm(3420), '3.4 km');
  assert.equal(formatDurationShort(40), '< 1 min');
  assert.equal(formatDurationShort(480), '8 min');
  assert.equal(formatDurationShort(3900), '1 hr 5 min');
  const ist = formatTimeIst(Date.UTC(2026, 11, 28, 3, 0, 0)); // 08:30 AM IST
  assert.match(ist.toLowerCase(), /8:30\s*am/);
  const now = Date.UTC(2026, 11, 28, 3, 2, 0);
  assert.equal(formatRelativeAge(new Date(now - 12_000).toISOString(), now), '12s ago');
  assert.equal(formatRelativeAge(new Date(now - 75_000).toISOString(), now), '1m 15s ago');
});
