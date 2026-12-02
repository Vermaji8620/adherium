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
