const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildRespiratoryAnalyticsSummary,
} = require('../src/services/respiratory-analytics-summary');

const patients = [
  { _id: 'adult-1', externalId: 'PT-001', cohort: 'asthma-adult' },
  { _id: 'adult-2', externalId: 'PT-002', cohort: 'asthma-adult' },
  { _id: 'pediatric-1', externalId: 'PT-003', cohort: 'asthma-pediatric' },
  { _id: 'copd-1', externalId: 'PT-004', cohort: 'copd' },
];

const dateAt = (daysAgo, hour = 0) =>
  new Date(Date.UTC(2026, 10, 9 - daysAgo, hour));
const record = (patient, daysAgo, taken, rescueUses) => ({
  patient,
  date: dateAt(daysAgo),
  taken,
  rescueUses,
});
const event = (patient, daysAgo, hour) => ({
  patient,
  occurredAt: dateAt(daysAgo, hour),
  hour,
});

const adherence = [
  record('adult-1', 0, 2, 2),
  record('adult-1', 1, 1, 0),
  record('adult-1', 7, 0, 1),
  record('adult-1', 29, 2, 0),
  record('adult-1', 30, 1, 3),
  record('pediatric-1', 0, 0, 1),
  record('pediatric-1', 6, 2, 2),
  record('copd-1', 29, 1, 0),
  record('copd-1', 83, 2, 4),
];

test('respiratory analytics summary keeps range, cohort, and patient metrics', () => {
  const summary = buildRespiratoryAnalyticsSummary({
    patients,
    adherence,
    rescueEvents: [
      event('adult-1', 0, 5),
      event('adult-1', 1, 23),
      event('adult-1', 7, 2),
      event('adult-1', 30, 11),
      event('pediatric-1', 6, 1),
      event('copd-1', 29, 9),
      event('copd-1', 30, 3),
      { patient: 'adult-2', occurredAt: dateAt(2, 22) },
    ],
    from: new Date('2026-08-18T00:00:00.000Z'),
    to: new Date('2026-11-09T23:59:59.999Z'),
  });

  assert.equal(summary.patientMetrics.length, 4);
  assert.deepEqual(summary.patientMetrics[0], {
    externalId: 'PT-001',
    cohort: 'asthma-adult',
    adherence30: 5 / 8,
    rescueUses30: 3,
    symptomFreeDays30: 2,
  });
  assert.deepEqual(summary.patientMetrics[1], {
    externalId: 'PT-002',
    cohort: 'asthma-adult',
    adherence30: 0,
    rescueUses30: 0,
    symptomFreeDays30: 0,
  });

  assert.equal(
    summary.ranges[7].cohorts['asthma-adult'].reduce(
      (sum, count) => sum + count,
      0,
    ),
    4,
  );
  assert.equal(summary.ranges[7].cohorts['asthma-adult'][22], 1);
  assert.equal(
    summary.ranges[14].cohorts['asthma-adult'].reduce(
      (sum, count) => sum + count,
      0,
    ),
    4,
  );
  assert.equal(
    summary.ranges[30].cohorts.copd.reduce((sum, count) => sum + count, 0),
    2,
  );
  assert.equal(
    summary.ranges[30].cohorts['asthma-adult'].reduce(
      (sum, count) => sum + count,
      0,
    ),
    5,
  );
  assert.equal(summary.ranges[30].cohorts['asthma-adult'][11], 1);
  assert.equal(summary.weeks[11].cohorts['asthma-adult'], 1);
  assert.equal(summary.weeks[11].cohorts['asthma-pediatric'], 3);
  assert.equal(summary.weeks[0].cohorts.copd, 4);
});

test('respiratory analytics summary handles empty cohorts and data', () => {
  const summary = buildRespiratoryAnalyticsSummary({
    patients: [],
    adherence: [],
    rescueEvents: [],
    from: new Date('2026-08-18T00:00:00.000Z'),
    to: new Date('2026-11-09T23:59:59.999Z'),
  });

  assert.deepEqual(summary.patientMetrics, []);
  assert.equal(summary.weeks.length, 12);
  assert.ok(
    summary.weeks.every((week) =>
      Object.values(week.cohorts).every((value) => value === 0),
    ),
  );
  for (const range of [7, 14, 30]) {
    assert.ok(
      Object.values(summary.ranges[range].cohorts).every(
        (hours) => hours.length === 24 && hours.every((value) => value === 0),
      ),
    );
  }
});
