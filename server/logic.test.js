import test from 'node:test';
import assert from 'node:assert/strict';
import {
  densityLabel,
  densityColor,
  validateDensity,
  parsePositiveId,
  computeNextDensity,
  mapHubRow,
  computeDistribution
} from './logic.js';

test('densityLabel classifies thresholds accurately', () => {
  assert.equal(densityLabel(0), 'low');
  assert.equal(densityLabel(49), 'low');
  assert.equal(densityLabel(50), 'moderate');
  assert.equal(densityLabel(74), 'moderate');
  assert.equal(densityLabel(75), 'high');
  assert.equal(densityLabel(89), 'high');
  assert.equal(densityLabel(90), 'critical');
  assert.equal(densityLabel(100), 'critical');
});

test('densityColor matches severity thresholds', () => {
  assert.equal(densityColor(30), '#4ade80');
  assert.equal(densityColor(65), '#f7c93e');
  assert.equal(densityColor(80), '#fb8c28');
  assert.equal(densityColor(95), '#ef4444');
});

test('validateDensity accepts valid numbers 0..100 only', () => {
  assert.equal(validateDensity(0), true);
  assert.equal(validateDensity(55.5), true);
  assert.equal(validateDensity(100), true);
  assert.equal(validateDensity(-1), false);
  assert.equal(validateDensity(101), false);
  assert.equal(validateDensity(NaN), false);
  assert.equal(validateDensity('50'), false);
  assert.equal(validateDensity(null), false);
});

test('parsePositiveId accepts positive integer strings only', () => {
  assert.equal(parsePositiveId('1'), 1);
  assert.equal(parsePositiveId('42'), 42);
  assert.equal(parsePositiveId('0'), null);
  assert.equal(parsePositiveId('-3'), null);
  assert.equal(parsePositiveId('12abc'), null);
  assert.equal(parsePositiveId('undefined'), null);
  assert.equal(parsePositiveId(''), null);
});

test('computeNextDensity stays clamped and changes value', () => {
  assert.equal(computeNextDensity(100, () => 0.99), 97);
  assert.equal(computeNextDensity(0, () => 0.0), 3);
  const moved = computeNextDensity(60, () => 0.5);
  assert.ok(moved >= 57 && moved <= 63 && moved !== 60);
});

test('mapHubRow maps columns and computes label and color', () => {
  const row = [1, 'Sealdah Station', 92, 'critical', 5200, 4800, 18, 22.5726, 88.3639];
  const hub = mapHubRow(row);
  assert.deepEqual(hub, {
    id: 1,
    name: 'Sealdah Station',
    density: 92,
    status: 'critical',
    inflow: 5200,
    outflow: 4800,
    dwell: 18,
    lat: 22.5726,
    lng: 88.3639,
    label: 'critical',
    color: '#ef4444'
  });
});

test('computeDistribution sums to 100 across buckets', () => {
  const dist = computeDistribution([92, 87, 78, 65, 54, 42]);
  const total = dist.reduce((s, d) => s + d.value, 0);
  assert.equal(total, 100);
  assert.equal(dist.find((d) => d.name === 'Critical').value, 17);
  assert.equal(dist.find((d) => d.name === 'High').value, 33);
  assert.equal(dist.find((d) => d.name === 'Moderate').value, 33);
  assert.equal(dist.find((d) => d.name === 'Low').value, 17);
});
