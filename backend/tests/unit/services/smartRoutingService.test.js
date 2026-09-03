const test = require('node:test');
const assert = require('node:assert');
const {
  calculateDistanceKm,
  pointInPolygon,
  isBranchOpenNow,
} = require('../../../src/services/delivery/smartRoutingService');

test('calculateDistanceKm calculates accurate Haversine distance', () => {
  // Distance between Clifton (24.8138, 67.0299) and Saddar (24.8569, 67.0270) is ~4.8 km
  const dist = calculateDistanceKm(24.8138, 67.0299, 24.8569, 67.0270);
  assert.ok(dist > 4 && dist < 6, `Expected ~4.8 km, got ${dist}`);
});

test('pointInPolygon detects inside and outside coordinates', () => {
  // A triangle polygon around Karachi center
  const polygon = [
    [24.80, 67.00],
    [24.90, 67.00],
    [24.85, 67.10],
  ];

  // Inside point:
  const inside = pointInPolygon([24.85, 67.03], polygon);
  assert.strictEqual(inside, true, 'Point should be inside polygon');

  // Outside point:
  const outside = pointInPolygon([25.00, 67.20], polygon);
  assert.strictEqual(outside, false, 'Point should be outside polygon');
});

test('isBranchOpenNow evaluates opening hours correctly', () => {
  const openBranch = {
    opening_hours: {
      monday: { open: '00:00', close: '23:59', closed: false },
      tuesday: { open: '00:00', close: '23:59', closed: false },
      wednesday: { open: '00:00', close: '23:59', closed: false },
      thursday: { open: '00:00', close: '23:59', closed: false },
      friday: { open: '00:00', close: '23:59', closed: false },
      saturday: { open: '00:00', close: '23:59', closed: false },
      sunday: { open: '00:00', close: '23:59', closed: false },
    },
  };
  assert.strictEqual(isBranchOpenNow(openBranch), true);

  const closedBranch = {
    opening_hours: {
      monday: { closed: true },
      tuesday: { closed: true },
      wednesday: { closed: true },
      thursday: { closed: true },
      friday: { closed: true },
      saturday: { closed: true },
      sunday: { closed: true },
    },
  };
  assert.strictEqual(isBranchOpenNow(closedBranch), false);
});
