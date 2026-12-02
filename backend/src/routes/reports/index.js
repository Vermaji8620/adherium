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

function cohortLabel(cohort) {
  return (
    {
      'asthma-adult': 'Asthma, adult',
      'asthma-pediatric': 'Asthma, pediatric',
      copd: 'COPD',
    }[cohort] || cohort
  );
}

async function reportPatientRows(
  cohort,
  rangeDays,
  referenceDate = new Date(),
  patientRecords,
) {
  const patientFilter =
    cohort === 'all'
      ? {}
      : cohort === 'asthma'
        ? { cohort: /^asthma/ }
        : { cohort: 'copd' };
  const patients =
    patientRecords ||
    (await Patient.find(patientFilter)
      .select('_id externalId cohort synthetic')
      .sort({ externalId: 1 })
      .lean());
  const patientIds = patients.map((patient) => patient._id);
  const from = new Date(referenceDate.getTime() - rangeDays * 864e5);
  const recentFrom = new Date(referenceDate.getTime() - 7 * 864e5);
  const [adherence, devices] = await Promise.all([
    AdherenceRecord.aggregate([
      { $match: { patient: { $in: patientIds }, date: { $gte: from } } },
      {
        $group: {
          _id: '$patient',
          taken: { $sum: '$taken' },
          scheduled: { $sum: '$scheduled' },
          rescueUses: { $sum: '$rescueUses' },
          recentRescueUses: {
            $sum: {
              $cond: [{ $gte: ['$date', recentFrom] }, '$rescueUses', 0],
            },
          },
        },
      },
    ]),
    Device.find({ patient: { $in: patientIds } })
      .select('patient connectivity battery')
      .lean(),
  ]);
  const adherenceByPatient = new Map(
    adherence.map((item) => [String(item._id), item]),
  );
  const deviceByPatient = new Map(
    devices.map((device) => [String(device.patient), device]),
  );

  return patients.map((patient) => {
    const totals = adherenceByPatient.get(String(patient._id));
    const device = deviceByPatient.get(String(patient._id));
    const connectivity = device?.connectivity || patient.status;
    return {
      patient_id: patient.externalId,
      cohort: cohortLabel(patient.cohort),
      adherence: totals?.scheduled
        ? (totals.taken / totals.scheduled).toFixed(3)
        : '0.000',
      rescue_uses: totals?.rescueUses || 0,
      inhaler: device?.connectivity || 'unavailable',
      data_status: patient.synthetic === false ? 'recorded' : 'synthetic demo',
      battery: device?.battery ?? patient.battery,
      on_track:
        Boolean(totals?.scheduled) &&
        totals.taken / totals.scheduled >= 0.8 &&
        (totals.recentRescueUses || 0) < 6 &&
        connectivity !== 'offline',
      needs_follow_up:
        connectivity !== 'offline' &&
        (!totals?.scheduled ||
          totals.taken / totals.scheduled < 0.8 ||
          (totals.recentRescueUses || 0) >= 6),
    };
  });
}

function toCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? '');
          return /[",\r\n]/.test(text)
            ? `"${text.replaceAll('"', '""')}"`
            : text;
        })
        .join(','),
    )
    .join('\r\n');
}

async function nextReportId() {
  const reports = await Report.find({ externalId: /^RP-\d{3}$/ })
    .select('externalId')
    .lean();
  const highest = reports.reduce((max, report) => {
    const number = Number(report.externalId.slice(3));
    return Number.isInteger(number) ? Math.max(max, number) : max;
  }, 0);
  if (highest >= 999) throw new Error('No short report IDs are available.');
  return `RP-${String(highest + 1).padStart(3, '0')}`;
}

router.get(
  '/reports',
  handler(async (req, res) => {
    const { page, limit, skip } = pageQuery(req.query);
    const [items, total] = await Promise.all([
      Report.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Report.countDocuments(),
    ]);
    res.json({ items, page, limit, total });
  }),
);

router.post(
  '/reports',
  handler(async (req, res) => {
    const b = objectBody(req.body);
    if (!['weekly', 'devices', 'cohort', 'followup'].includes(b.type))
      fail('type must be weekly, devices, cohort, or followup.');
    const days = Number(b.rangeDays || 7);
    if (![7, 14, 30].includes(days)) fail('rangeDays must be 7, 14, or 30.');
    const cohort = b.cohort || 'all';
    const patientFilter =
      cohort === 'all'
        ? {}
        : cohort === 'asthma'
          ? { cohort: /^asthma/ }
          : { cohort: 'copd' };
    const ps = await Patient.find(patientFilter)
      .select('_id externalId cohort status battery synthetic')
      .sort({ externalId: 1 });
    const pids = ps.map((p) => p._id),
      createdAt = new Date(),
      from = new Date(createdAt.getTime() - days * 864e5);
    const [a, d, alertStatuses, notes] = await Promise.all([
      AdherenceRecord.aggregate([
        { $match: { patient: { $in: pids }, date: { $gte: from } } },
        {
          $group: {
            _id: null,
            taken: { $sum: '$taken' },
            scheduled: { $sum: '$scheduled' },
            rescue: { $sum: '$rescueUses' },
          },
        },
      ]),
      Device.aggregate([
        { $match: { patient: { $in: pids } } },
        { $group: { _id: '$connectivity', count: { $sum: 1 } } },
      ]),
      Alert.aggregate([
        { $match: { patient: { $in: pids } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      CareNote.countDocuments({ patient: { $in: pids } }),
    ]);
    const patientRows = await reportPatientRows(cohort, days, createdAt, ps);
    const stats = {
      metricsVersion: 1,
      patients: ps.length,
      adherence: a[0]?.scheduled ? a[0].taken / a[0].scheduled : 0,
      rescueUses: a[0]?.rescue || 0,
      devices: d,
      alerts: alertStatuses.reduce((total, item) => total + item.count, 0),
      openAlerts: alertStatuses.find((item) => item._id === 'open')?.count || 0,
      acknowledgedAlerts:
        alertStatuses.find((item) => item._id === 'ack')?.count || 0,
      notes,
      onTrack: patientRows.filter((row) => row.on_track).length,
      needsFollowUp: patientRows.filter((row) => row.needs_follow_up).length,
      lowBattery: patientRows.filter((row) => row.battery < 26).length,
      generatedFrom: 'stored synthetic records',
    };
    const item = await Report.create({
      externalId: await nextReportId(),
      type: b.type,
      cohort,
      rangeDays: days,
      snapshot: { ...stats, patientRows },
      createdAt,
    });
    await audit(
      `Generated ${b.type} report`,
      'Healthcare Provider',
      'report',
      item.externalId,
    );
    res.status(201).json({ item });
  }),
);

router.get(
  '/reports/:id',
  handler(async (req, res) => {
    const item = await Report.findOne({ externalId: req.params.id }).lean();
    if (!item) fail('Report was not found.');
    res.json({ item });
  }),
);

router.get(
  '/reports/:id/export.csv',
  handler(async (req, res) => {
    const r = await Report.findOne({ externalId: req.params.id }).lean();
    if (!r) fail('Report was not found.');
    const patientRows = Array.isArray(r.snapshot?.patientRows)
      ? r.snapshot.patientRows
      : await reportPatientRows(
          r.cohort,
          r.rangeDays,
          r.createdAt ? new Date(r.createdAt) : new Date(),
        );
    const columns = [
      'patient_id',
      'cohort',
      'adherence',
      'rescue_uses',
      'inhaler',
      'data_status',
    ];
    const csv = toCsv([
      columns,
      ...patientRows.map((row) => columns.map((column) => row[column])),
    ]);
    res.type('text/csv').attachment(`${r.externalId}.csv`).send(csv);
  }),
);

router.delete(
  '/reports/:id',
  handler(async (req, res) => {
    const x = await Report.findOneAndDelete({ externalId: req.params.id });
    if (!x) fail('Report was not found.');
    await audit(
      'Deleted report',
      'Healthcare Provider',
      'report',
      req.params.id,
    );
    res.json({ deleted: true });
  }),
);

module.exports = router;
