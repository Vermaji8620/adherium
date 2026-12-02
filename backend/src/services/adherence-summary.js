const DAY_MS = 86_400_000;
const COHORTS = ['asthma-adult', 'asthma-pediatric', 'copd'];
const GROUPS = ['all', 'asthma', 'copd'];
const RANGES = [7, 14, 30];
const BANDS = [
  [0, 0.5],
  [0.5, 0.7],
  [0.7, 0.8],
  [0.8, 0.9],
  [0.9, 1.01],
];

function dayStart(value) {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function createCohortTotals() {
  return Object.fromEntries(
    COHORTS.map((cohort) => [cohort, { taken: 0, recordedDays: 0 }]),
  );
}

function belongsToGroup(cohort, group) {
  if (group === 'all') return true;
  return group === 'copd' ? cohort === 'copd' : cohort !== 'copd';
}

function indexPatients(patients) {
  return new Map(patients.map((patient) => [String(patient._id), patient]));
}

function buildAdherenceSummary({ patients, records, from, to }) {
  const endDay = dayStart(to);
  const startDay = dayStart(from);
  const days = Math.floor((endDay - startDay) / DAY_MS) + 1;
  const patientById = indexPatients(patients);
  const recordsByPatient = new Map(
    patients.map((patient) => [String(patient._id), []]),
  );
  const daily = Array.from({ length: days }, (_, daysAgo) => ({
    daysAgo,
    cohorts: createCohortTotals(),
  }));

  for (const record of records) {
    const id = String(record.patient);
    const patient = patientById.get(id);
    const taken = Number(record.taken);
    if (
      !patient ||
      !COHORTS.includes(patient.cohort) ||
      !Number.isFinite(taken)
    )
      continue;

    const daysAgo = Math.round((endDay - dayStart(record.date)) / DAY_MS);
    if (daysAgo < 0 || daysAgo >= days) continue;

    recordsByPatient.get(id).push({ daysAgo, taken });
    const totals = daily[daysAgo].cohorts[patient.cohort];
    totals.taken += taken;
    totals.recordedDays += 1;
  }

  const ranges = {};
  for (const range of RANGES) {
    ranges[range] = {};
    for (const group of GROUPS) {
      const members = patients.filter((patient) =>
        belongsToGroup(patient.cohort, group),
      );
      let adherenceTotal = 0;
      let observedDays = 0;
      let morningTaken = 0;
      let eveningTaken = 0;
      const bandCounts = Array(BANDS.length).fill(0);

      for (const patient of members) {
        const patientRecords = (
          recordsByPatient.get(String(patient._id)) || []
        ).filter((record) => record.daysAgo < range);
        const takenTotal = patientRecords.reduce(
          (sum, record) => sum + record.taken,
          0,
        );
        const adherence = patientRecords.length
          ? takenTotal / (patientRecords.length * 2)
          : 0;

        adherenceTotal += adherence;
        observedDays += patientRecords.length;
        morningTaken += patientRecords.filter(
          (record) => record.taken >= 1,
        ).length;
        eveningTaken += patientRecords.filter(
          (record) => record.taken === 2,
        ).length;
        const band = BANDS.findIndex(
          ([minimum, maximum]) => adherence >= minimum && adherence < maximum,
        );
        if (band >= 0) bandCounts[band] += 1;
      }

      ranges[range][group] = {
        overall: members.length ? adherenceTotal / members.length : 0,
        morning: observedDays ? morningTaken / observedDays : 0,
        evening: observedDays ? eveningTaken / observedDays : 0,
        bandCounts,
      };
    }
  }

  return { days: daily, ranges };
}

function buildAdherenceDayDetail({ patients, records }) {
  const patientById = indexPatients(patients);
  const cohorts = createCohortTotals();
  const missedPatients = [];

  for (const record of records) {
    const patient = patientById.get(String(record.patient));
    const taken = Number(record.taken);
    if (
      !patient ||
      !COHORTS.includes(patient.cohort) ||
      !Number.isFinite(taken)
    )
      continue;

    const totals = cohorts[patient.cohort];
    totals.taken += taken;
    totals.recordedDays += 1;
    if (taken === 0)
      missedPatients.push({
        externalId: patient.externalId,
        cohort: patient.cohort,
      });
  }

  missedPatients.sort((left, right) =>
    left.externalId.localeCompare(right.externalId),
  );
  return { cohorts, missedPatients };
}

module.exports = { buildAdherenceSummary, buildAdherenceDayDetail };
