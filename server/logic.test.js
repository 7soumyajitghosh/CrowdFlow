import test from 'node:test';
import assert from 'node:assert/strict';
import {
  densityLabel,
  densityColor,
  validateDensity,
  parsePositiveId,
  computeNextDensity,
  mapHubRow,
  computeDistribution,
  computeRoutesForPair,
  computeHubPredictions,
  validateAlertInput,
  formatCSV
} from './logic.js';

test('densityLabel classifies thresholds accurately', () => {
  assert.equal(densityLabel(95), 'critical');
  assert.equal(densityLabel(90), 'critical');
  assert.equal(densityLabel(89), 'high');
  assert.equal(densityLabel(75), 'high');
  assert.equal(densityLabel(74), 'moderate');
  assert.equal(densityLabel(50), 'moderate');
  assert.equal(densityLabel(49), 'low');
  assert.equal(densityLabel(0), 'low');
});

test('densityColor matches editorial signal palette thresholds', () => {
  assert.equal(densityColor(92), '#dc4a3d');
  assert.equal(densityColor(78), '#df7230');
  assert.equal(densityColor(65), '#d9a12b');
  assert.equal(densityColor(42), '#2ea06c');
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
  assert.equal(parsePositiveId(' 42 '), 42);
  assert.equal(parsePositiveId('0'), null);
  assert.equal(parsePositiveId('-5'), null);
  assert.equal(parsePositiveId('3.14'), null);
  assert.equal(parsePositiveId('abc'), null);
  assert.equal(parsePositiveId(''), null);
});

test('computeNextDensity stays clamped and changes value', () => {
  assert.notEqual(computeNextDensity(50, () => 0.5), 50);
  assert.equal(computeNextDensity(100, () => 0.99), 97);
  assert.equal(computeNextDensity(0, () => 0.01), 3);
  const sample = computeNextDensity(72, () => 0.8);
  assert.ok(sample >= 0 && sample <= 100 && sample !== 72);
});

test('mapHubRow maps columns and computes label and color', () => {
  const mapped = mapHubRow([1, 'Sealdah Station', 92, 'critical', 5200, 4800, 18, 22.5726, 88.3639]);
  assert.equal(mapped.id, 1);
  assert.equal(mapped.name, 'Sealdah Station');
  assert.equal(mapped.density, 92);
  assert.equal(mapped.label, 'critical');
  assert.equal(mapped.color, '#dc4a3d');
});

test('computeDistribution sums to 100 across buckets', () => {
  const dist = computeDistribution([92, 87, 78, 65, 54, 42]);
  assert.equal(dist.length, 4);
  assert.equal(dist.reduce((s, b) => s + b.value, 0), 100);
});

test('computeRoutesForPair returns 3 options with exactly one recommended', () => {
  const hubs = [
    { id: 1, name: 'Sealdah Station', density: 92, lat: 22.5726, lng: 88.3639 },
    { id: 2, name: 'Esplanade', density: 87, lat: 22.5668, lng: 88.3501 },
    { id: 3, name: 'Howrah Station', density: 72, lat: 22.5821, lng: 88.3441 },
    { id: 6, name: 'Dum Dum Junction', density: 38, lat: 22.6237, lng: 88.4228 }
  ];
  const routes = computeRoutesForPair(hubs[0], hubs[2], hubs);
  assert.equal(routes.length, 3);
  assert.equal(routes.filter((r) => r.recommended).length, 1);
  assert.equal(routes[0].recommended, true);
  assert.deepEqual(computeRoutesForPair(hubs[0], hubs[0], hubs), []);
});

test('computeHubPredictions generates ordered 15/30/60 offsets clamped 8..99', () => {
  const preds = computeHubPredictions({ density: 95, inflow: 5200, outflow: 4800 });
  assert.deepEqual(preds.map((p) => p.offset), [15, 30, 60]);
  preds.forEach((p) => assert.ok(p.level >= 8 && p.level <= 99));
});

test('validateAlertInput rejects bad inputs and trims valid ones', () => {
  assert.equal(validateAlertInput({ type: 'bogus', message: 'Valid msg', location: 'Howrah' }).ok, false);
  assert.equal(validateAlertInput({ type: 'high', message: 'Hi', location: 'Howrah' }).ok, false);
  const ok = validateAlertInput({ type: 'CRITICAL', message: ' Gate 3 blocked ', location: ' Howrah Concourse ' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { type: 'critical', message: 'Gate 3 blocked', location: 'Howrah Concourse' });
});

test('formatCSV escapes commas, quotes, and formula injection prefixes', () => {
  const csv = formatCSV(['Hub', 'Note'], [['Sealdah, Main', '=SUM(A1)'], ['Howrah', 'Say "hi"']]);
  assert.equal(
    csv,
    'Hub,Note\n"Sealdah, Main",\'=SUM(A1)\nHowrah,"Say ""hi"""\n'
  );
});
