const {
  express,
  Patient,
  Device,
  InhalerEvent,
  MedicationSchedule,
  AdherenceRecord,
  Alert,
  CareNote,
  Report,
  ImportHistory,
  AuditEvent,
  IntegrationStatus,
  Firmware,
  FirmwareJob,
  objectBody,
  boundedString,
  pageQuery,
  dates,
  fail,
  analytics,
  handler,
  patientById,
  audit,
} = require('../shared');
const router = express.Router();
const { TODAY: DEMO_DATA_END } = require('../../seed/generate');
const {
  buildAdherenceDayDetail,
  buildAdherenceSummary,
} = require('../../services/adherence-summary');
const {
  buildRespiratoryAnalyticsSummary,
} = require('../../services/respiratory-analytics-summary');
const elapsedMs = (startedAt) =>
  Number(process.hrtime.bigint() - startedAt) / 1e6;

router.get(
  '/events',
  handler(async (req, res) => {
    const filter = {},
      d = dates(req.query);
    if (req.query.patient) {
      const p = await patientById(req.query.patient);
      filter.patient = p._id;
    }
    if (req.query.type) filter.type = req.query.type;
    if (Object.keys(d).length) filter.occurredAt = d;
    const { page, limit, skip } = pageQuery(req.query, 5000);
    const [items, total] = await Promise.all([
      InhalerEvent.find(filter)
        .populate('patient', 'externalId cohort')
        .sort({ occurredAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      InhalerEvent.countDocuments(filter),
    ]);
    res.json({ items, page, limit, total });
  }),
);

router.get(
  '/adherence',
  handler(async (req, res) => {
    const measureOverviewHistory =
      req.get('x-adherium-perf-scope') === 'overview-history';
    const handlerStartedAt = measureOverviewHistory
      ? process.hrtime.bigint()
      : undefined;
    const filter = {},
      d = dates(req.query);
    if (req.query.patient) {
      const p = await patientById(req.query.patient);
      filter.patient = p._id;
    }
    if (Object.keys(d).length) filter.date = d;
    if (req.query.cohort) {
      const ps = await Patient.find({ cohort: req.query.cohort }).select('_id');
      filter.patient = { $in: ps.map((x) => x._id) };
    }
    const { page, limit, skip } = pageQuery(req.query, 5000);
    const findStartedAt = measureOverviewHistory
      ? process.hrtime.bigint()
      : undefined;
    const findPromise = AdherenceRecord.find(filter)
      .populate('patient', 'externalId cohort')
      .sort({ date: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const countStartedAt = measureOverviewHistory
      ? process.hrtime.bigint()
      : undefined;
    const countPromise = AdherenceRecord.countDocuments(filter);
    let findMs;
    let countMs;
    const [items, total] = await Promise.all([
      findPromise.then((rows) => {
        if (findStartedAt) findMs = elapsedMs(findStartedAt);
        return rows;
      }),
      countPromise.then((count) => {
        if (countStartedAt) countMs = elapsedMs(countStartedAt);
        return count;
      }),
    ]);

    if (handlerStartedAt) {
      const timing = res.locals.overviewHistoryTiming;
      const dbConnectMs = timing?.dbConnectMs ?? 0;
      const requestStartedAt = timing?.requestStartedAt ?? handlerStartedAt;
      res.set(
        'Server-Timing',
        `db-connect;dur=${dbConnectMs.toFixed(1)}, find;dur=${findMs.toFixed(1)}, count;dur=${countMs.toFixed(1)}, backend;dur=${elapsedMs(requestStartedAt).toFixed(1)}`,
      );
      res.on('finish', () => {
        console.info(
          '[overview-history-timing]',
          JSON.stringify({
            dbConnectMs,
            findMs,
            countMs,
            backendMs: elapsedMs(requestStartedAt),
            page,
            limit,
            rows: items.length,
            total,
          }),
        );
      });
    }
    res.json({ items, page, limit, total });
  }),
);

router.get(
  '/analytics/adherence-summary/day',
  handler(async (req, res) => {
    if (!req.query.date) fail('date is required.');
    const requestedDate = new Date(req.query.date);
    if (Number.isNaN(requestedDate.getTime()))
      fail('date must be a valid date.');

    const from = new Date(
      Date.UTC(
        requestedDate.getUTCFullYear(),
        requestedDate.getUTCMonth(),
        requestedDate.getUTCDate(),
      ),
    );
    const to = new Date(from.getTime() + 86_400_000);
    const records = await AdherenceRecord.find({
      date: { $gte: from, $lt: to },
    })
      .select('patient taken')
      .lean();
    const patientIds = [
      ...new Map(
        records.map((record) => [String(record.patient), record.patient]),
      ).values(),
    ];
    const patients = patientIds.length
      ? await Patient.find({ _id: { $in: patientIds } })
          .select('externalId cohort')
          .lean()
      : [];

    res.json(buildAdherenceDayDetail({ patients, records }));
  }),
);

router.get(
  '/analytics/adherence-summary',
  handler(async (req, res) => {
    const dateFilter = dates(req.query);
    if (!dateFilter.$gte || !dateFilter.$lte)
      fail('from and to dates are required.');
    if (dateFilter.$gte > dateFilter.$lte)
      fail('from must be earlier than or equal to to.');
    if (dateFilter.$lte - dateFilter.$gte > 90 * 86_400_000)
      fail('The adherence summary window cannot exceed 90 days.');

    const startedAt = process.hrtime.bigint();
    const [patients, records] = await Promise.all([
      Patient.find({})
        .select(
          'externalId cohort status battery lastSyncAt enrolledDaysAgo synthetic',
        )
        .sort({ externalId: 1 })
        .lean(),
      AdherenceRecord.find({ date: dateFilter })
        .select('patient date taken')
        .lean(),
    ]);
    const queryMs = elapsedMs(startedAt);
    const summarizeStartedAt = process.hrtime.bigint();
    const summary = buildAdherenceSummary({
      patients,
      records,
      from: dateFilter.$gte,
      to: dateFilter.$lte,
    });
    const summarizeMs = elapsedMs(summarizeStartedAt);
    res.set(
      'Server-Timing',
      `query;dur=${queryMs.toFixed(1)}, summarize;dur=${summarizeMs.toFixed(1)}`,
    );
    res.json({
      ...summary,
      patients: patients.map(
        ({
          externalId,
          cohort,
          status,
          battery,
          lastSyncAt,
          enrolledDaysAgo,
          synthetic,
        }) => ({
          externalId,
          cohort,
          status,
          battery,
          lastSyncAt,
          enrolledDaysAgo,
          synthetic,
        }),
      ),
    });
  }),
);

router.get(
  '/analytics/overview-trends',
  handler(async (req, res) => {
    const dateFilter = dates(req.query);
    if (!dateFilter.$gte || !dateFilter.$lte)
      fail('from and to dates are required.');
    if (dateFilter.$gte > dateFilter.$lte)
      fail('from must be earlier than or equal to to.');
    if (dateFilter.$lte - dateFilter.$gte > 42 * 86_400_000)
      fail('The Overview trend window cannot exceed 42 days.');

    const startedAt = process.hrtime.bigint();
    const endDay = Date.UTC(
      dateFilter.$lte.getUTCFullYear(),
      dateFilter.$lte.getUTCMonth(),
      dateFilter.$lte.getUTCDate(),
    );
    const [patientCounts, trendAggregates] = await Promise.all([
      Patient.aggregate([{ $group: { _id: '$cohort', count: { $sum: 1 } } }]),
      AdherenceRecord.aggregate([
        { $match: { date: dateFilter } },
        {
          $lookup: {
            from: Patient.collection.name,
            localField: 'patient',
            foreignField: '_id',
            as: 'patientRecord',
          },
        },
        { $unwind: '$patientRecord' },
        {
          $project: {
            patient: 1,
            cohort: '$patientRecord.cohort',
            taken: 1,
            rescueUses: 1,
            day: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$date',
                timezone: 'UTC',
              },
            },
            week: {
              $floor: {
                $divide: [
                  { $subtract: [endDay, { $toLong: '$date' }] },
                  7 * 86_400_000,
                ],
              },
            },
          },
        },
        {
          $facet: {
            weekly: [
              {
                $group: {
                  _id: {
                    patient: '$patient',
                    cohort: '$cohort',
                    week: '$week',
                  },
                  taken: { $sum: '$taken' },
                  recordedDays: { $sum: 1 },
                  rescueUses: { $sum: '$rescueUses' },
                },
              },
              {
                $group: {
                  _id: { cohort: '$_id.cohort', week: '$_id.week' },
                  adherenceSum: {
                    $sum: {
                      $divide: ['$taken', { $multiply: ['$recordedDays', 2] }],
                    },
                  },
                  rescueUses: { $sum: '$rescueUses' },
                },
              },
            ],
            daily: [
              {
                $group: {
                  _id: { cohort: '$cohort', day: '$day' },
                  taken: { $sum: '$taken' },
                  recordedPatients: { $sum: 1 },
                },
              },
            ],
          },
        },
      ]),
    ]);
    const queryMs = elapsedMs(startedAt);

    const counts = { all: 0, asthma: 0, copd: 0 };
    for (const { _id: cohort, count } of patientCounts) {
      counts.all += count;
      if (cohort === 'copd') counts.copd += count;
      else if (String(cohort).startsWith('asthma')) counts.asthma += count;
    }
    const totals = Object.fromEntries(
      Object.keys(counts).map((group) => [
        group,
        Array.from({ length: 6 }, () => ({ adherence: 0, rescue: 0 })),
      ]),
    );
    const weeklyPatientTotals = trendAggregates[0]?.weekly || [];
    for (const { _id, adherenceSum, rescueUses } of weeklyPatientTotals) {
      const week = Number(_id.week);
      if (!Number.isInteger(week) || week < 0 || week >= 6) continue;
      const groups =
        _id.cohort === 'copd'
          ? ['copd', 'all']
          : String(_id.cohort).startsWith('asthma')
            ? ['asthma', 'all']
            : ['all'];
      for (const group of groups) {
        totals[group][week].adherence += adherenceSum;
        totals[group][week].rescue += rescueUses;
      }
    }
    const weeks = Object.fromEntries(
      Object.entries(totals).map(([group, values]) => [
        group,
        values.map((value) => ({
          controller: counts[group] ? value.adherence / counts[group] : 0,
          rescue: counts[group] ? value.rescue / counts[group] : 0,
        })),
      ]),
    );
    const dailyValues = new Map(
      (trendAggregates[0]?.daily || []).map((entry) => [
        `${entry._id.cohort}:${entry._id.day}`,
        entry,
      ]),
    );
    const dailyByCohort = Object.fromEntries(
      ['asthma-adult', 'asthma-pediatric', 'copd'].map((cohort) => [
        cohort,
        Array.from({ length: 36 }, (_, index) => {
          const day = new Date(endDay - (35 - index) * 86_400_000)
            .toISOString()
            .slice(0, 10);
          const item = dailyValues.get(`${cohort}:${day}`);
          return item?.recordedPatients
            ? item.taken / (item.recordedPatients * 2)
            : null;
        }),
      ]),
    );
    res.set('Server-Timing', `query;dur=${queryMs.toFixed(1)}`);
    res.json({ weeks, daily: dailyByCohort });
  }),
);

router.get(
  '/analytics/respiratory-summary',
  handler(async (req, res) => {
    const dateFilter = dates(req.query);
    if (!dateFilter.$gte || !dateFilter.$lte)
      fail('from and to dates are required.');
    if (dateFilter.$gte > dateFilter.$lte)
      fail('from must be earlier than or equal to to.');
    if (dateFilter.$lte - dateFilter.$gte > 90 * 86_400_000)
      fail('The respiratory analytics window cannot exceed 90 days.');

    const endDay = new Date(dateFilter.$lte);
    endDay.setUTCHours(0, 0, 0, 0);
    const eventFrom = new Date(endDay.getTime() - 30 * 86_400_000);
    const startedAt = process.hrtime.bigint();
    const [patients, adherence, rescueEvents] = await Promise.all([
      Patient.find({})
        .select('_id externalId cohort')
        .sort({ externalId: 1 })
        .lean(),
      AdherenceRecord.find({ date: dateFilter })
        .select('patient date taken rescueUses')
        .lean(),
      InhalerEvent.find({
        type: 'rescue-use',
        occurredAt: { $gte: eventFrom, $lte: dateFilter.$lte },
      })
        .select('patient occurredAt hour')
        .lean(),
    ]);
    const queryMs = elapsedMs(startedAt);
    const summarizeStartedAt = process.hrtime.bigint();
    const summary = buildRespiratoryAnalyticsSummary({
      patients,
      adherence,
      rescueEvents,
      from: dateFilter.$gte,
      to: dateFilter.$lte,
    });
    const summarizeMs = elapsedMs(summarizeStartedAt);
    res.set(
      'Server-Timing',
      `query;dur=${queryMs.toFixed(1)}, summarize;dur=${summarizeMs.toFixed(1)}`,
    );
    res.json(summary);
  }),
);

router.get(
  '/analytics/overview',
  handler(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    res.json(
      await analytics.overview({
        days,
        cohort: req.query.cohort,
        referenceDate: DEMO_DATA_END,
      }),
    );
  }),
);

module.exports = router;
