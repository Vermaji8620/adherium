const DAY_MS = 86_400_000;
const COHORTS = ['asthma-adult', 'asthma-pediatric', 'copd'];
const RANGES = [7, 14, 30];
const WEEK_COUNT = 12;

function dayStart(value) {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function createCohortRecord(createValue) {
  return Object.fromEntries(COHORTS.map((cohort) => [cohort, createValue()]));
}

function buildRespiratoryAnalyticsSummary({
  patients,
  adherence,
  rescueEvents,
  from,
  to,
}) {
  const endDay = dayStart(to);
  const startDay = dayStart(from);
  const days = Math.floor((endDay - startDay) / DAY_MS) + 1;
  const patientById = new Map(
    patients.map((patient) => [String(patient._id), patient]),
  );
  const patientTotals = new Map(
    patients.map((patient) => [
      String(patient._id),
      {
        adherenceTaken: 0,
        adherenceDays: 0,
        rescueUses: 0,
        rescueDays: 0,
        symptomFreeDays: 0,
      },
    ]),
  );
  const weeklyTotals = Array.from({ length: WEEK_COUNT }, () =>
    createCohortRecord(() => 0),
  );
  const cohortCounts = createCohortRecord(() => 0);
  for (const patient of patients) {
    if (COHORTS.includes(patient.cohort)) cohortCounts[patient.cohort] += 1;
  }

  for (const record of adherence) {
    const patient = patientById.get(String(record.patient));
    if (!patient || !COHORTS.includes(patient.cohort)) continue;

    const daysAgo = Math.round((endDay - dayStart(record.date)) / DAY_MS);
    if (daysAgo < 0 || daysAgo >= days) continue;
    const totals = patientTotals.get(String(record.patient));
    const taken = Number(record.taken);
    if (Number.isFinite(taken)) {
      if (daysAgo < 30) {
        totals.adherenceTaken += taken;
        totals.adherenceDays += 1;
      }
      if (daysAgo < WEEK_COUNT * 7) {
        const rescueUses = Number(record.rescueUses);
        if (Number.isFinite(rescueUses)) {
          const weekIndex = WEEK_COUNT - 1 - Math.floor(daysAgo / 7);
          weeklyTotals[weekIndex][patient.cohort] += rescueUses;
        }
      }
    }

    if (daysAgo < 30) {
      const rescueUses = Number(record.rescueUses);
      if (Number.isFinite(rescueUses)) {
        totals.rescueUses += rescueUses;
        totals.rescueDays += 1;
        if (rescueUses === 0) totals.symptomFreeDays += 1;
      }
    }
  }

  const ranges = Object.fromEntries(
    RANGES.map((range) => [
      range,
      {
        cohorts: createCohortRecord(() => Array(24).fill(0)),
      },
    ]),
  );
  const rescueWindowStart = endDay - 30 * DAY_MS;
  const windowEnd = new Date(to).getTime();
  for (const event of rescueEvents) {
    const patient = patientById.get(String(event.patient));
    if (!patient || !COHORTS.includes(patient.cohort)) continue;

    const occurredAt = new Date(event.occurredAt);
    const occurredAtMs = occurredAt.getTime();
    if (
      occurredAtMs < rescueWindowStart ||
      occurredAtMs > windowEnd ||
      !Number.isFinite(occurredAtMs)
    )
      continue;
    const hour =
      event.hour !== undefined &&
      event.hour !== null &&
      Number.isFinite(Number(event.hour))
        ? Number(event.hour)
        : occurredAt.getUTCHours();
    if (hour < 0 || hour > 23) continue;

    for (const range of RANGES) {
      if (occurredAtMs >= endDay - range * DAY_MS)
        ranges[range].cohorts[patient.cohort][hour] += 1;
    }
  }

  const patientMetrics = patients
    .filter((patient) => COHORTS.includes(patient.cohort))
    .sort((left, right) => left.externalId.localeCompare(right.externalId))
    .map((patient) => {
      const totals = patientTotals.get(String(patient._id));
      return {
        externalId: patient.externalId,
        cohort: patient.cohort,
        adherence30: totals.adherenceDays
          ? totals.adherenceTaken / (totals.adherenceDays * 2)
          : 0,
        rescueUses30: totals.rescueUses,
        symptomFreeDays30: totals.symptomFreeDays,
      };
    });

  const weeks = weeklyTotals.map((totals) => ({
    cohorts: Object.fromEntries(
      COHORTS.map((cohort) => [
        cohort,
        cohortCounts[cohort] ? totals[cohort] / cohortCounts[cohort] : 0,
      ]),
    ),
  }));

  return { patientMetrics, ranges, weeks };
}

module.exports = { buildRespiratoryAnalyticsSummary };
