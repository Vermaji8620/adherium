const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAdherenceDayDetail,
  buildAdherenceSummary,
} = require('../src/services/adherence-summary');

const patients = [
  { _id: 'adult-1', externalId: 'PT-001', cohort: 'asthma-adult' },
  { _id: 'pediatric-1', externalId: 'PT-002', cohort: 'asthma-pediatric' },
  { _id: 'copd-1', externalId: 'PT-003', cohort: 'copd' },
  { _id: 'empty-1', externalId: 'PT-004', cohort: 'asthma-adult' },
];

const record = (patient, date, taken) => ({
  patient,
  date: new Date(`${date}T00:00:00.000Z`),
  taken,
});

const rows = [
  record('adult-1', '2026-11-09', 2),
  record('adult-1', '2026-11-08', 1),
  record('adult-1', '2026-11-03', 0),
  record('adult-1', '2026-11-01', 2),
  record('pediatric-1', '2026-11-09', 0),
  record('pediatric-1', '2026-11-08', 2),
  record('copd-1', '2026-11-09', 1),
  record('copd-1', '2026-11-08', 2),
];

test('adherence summary preserves range, cohort, and day-of-week metrics', () => {
  const summary = buildAdherenceSummary({
    patients,
    records: rows,
    from: new Date('2026-09-15T00:00:00.000Z'),
    to: new Date('2026-11-09T23:59:59.999Z'),
  });

  assert.equal(summary.days.length, 56);
  assert.deepEqual(summary.days[0].cohorts['asthma-adult'], {
    taken: 2,
    recordedDays: 1,
  });
  assert.deepEqual(summary.days[0].cohorts['asthma-pediatric'], {
    taken: 0,
    recordedDays: 1,
  });
  assert.deepEqual(summary.days[0].cohorts.copd, {
    taken: 1,
    recordedDays: 1,
  });

  assert.equal(summary.ranges[7].all.overall, 0.4375);
  assert.equal(summary.ranges[7].all.morning, 5 / 7);
  assert.equal(summary.ranges[7].all.evening, 3 / 7);
  assert.deepEqual(summary.ranges[7].all.bandCounts, [1, 2, 1, 0, 0]);
  assert.equal(summary.ranges[7].asthma.overall, 1 / 3);
  assert.equal(summary.ranges[7].copd.overall, 0.75);

  assert.equal(summary.ranges[14].all.overall, 0.46875);
  assert.equal(summary.ranges[14].all.morning, 0.75);
  assert.equal(summary.ranges[14].all.evening, 0.5);
});

test('adherence day detail returns cohort totals and missed patient links', () => {
  const detail = buildAdherenceDayDetail({
    patients,
    records: rows.filter(
      (item) => item.date.toISOString().slice(0, 10) === '2026-11-09',
    ),
  });

  assert.deepEqual(detail.cohorts['asthma-adult'], {
    taken: 2,
    recordedDays: 1,
  });
  assert.deepEqual(detail.cohorts['asthma-pediatric'], {
    taken: 0,
    recordedDays: 1,
  });
  assert.deepEqual(detail.cohorts.copd, { taken: 1, recordedDays: 1 });
  assert.deepEqual(detail.missedPatients, [
    { externalId: 'PT-002', cohort: 'asthma-pediatric' },
  ]);
});
