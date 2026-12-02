'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  api,
  allPages,
  ApiError,
  demoDateWindow,
  downloadCsv,
  loadBoot,
  projectDemoTimestamp,
  type MedicationAdherenceDayDetail,
  type OverviewTrendSummary,
  type PatientRecord,
} from '@/lib/api';

declare global {
  interface Window {
    __ADHERIUM_BOOT__: Awaited<ReturnType<typeof loadBoot>>;
    __ADHERIUM_PATIENTS__?: Array<{
      id: string;
      deviceId?: string;
      status: string;
      battery: number;
      lastSync: number;
      doses: number[];
      rescue: number[];
    }>;
    __ADHERIUM_API__: typeof api;
    __ADHERIUM_LOGOUT__?: () => Promise<void>;
    __ADHERIUM_DOWNLOAD__: (path: string, filename: string) => Promise<void>;
    PAGES?: Record<string, () => void>;
    __ADHERIUM_RENDER_AUDIT__?: () => void;
    __ADHERIUM_ROUTE_FOR_PAGE__: (page: string, patientId?: string) => string;
    __ADHERIUM_LOAD_PROFILE__: (id?: string) => Promise<void>;
    __ADHERIUM_REFRESH_AUDIT__?: () => void;
    __ADHERIUM_LOAD_MORE_AUDIT__?: () => Promise<void>;
    __ADHERIUM_LOAD_ALL_AUDIT__?: () => Promise<
      Array<{ action: string; role: string; createdAt: string }>
    >;
    __ADHERIUM_SHOW_ERROR__?: (error: unknown) => void;
    __ADHERIUM_PROFILE__?: {
      patientId: string;
      alerts: {
        id: string;
        p: NonNullable<Window['__ADHERIUM_PATIENTS__']>[number];
        kind: string;
        sev: string;
        icon: string;
        text: string;
        mins: number;
        status: string;
        by: string | null;
      }[];
      notes: {
        id: string;
        pt: string;
        role: string;
        cat: string;
        text: string;
        at: string;
      }[];
      events: {
        type: string;
        occurredAt: string;
        hour?: number;
        synthetic?: boolean;
      }[];
    };
    __ADHERIUM_APP_STARTED__?: boolean;
    __ADHERIUM_ENSURE_PAGE_DATA__?: (page: string) => Promise<void>;
    __ADHERIUM_ENSURE_OVERVIEW_RANGE__?: (days: number) => Promise<void>;
    __ADHERIUM_ENSURE_PATIENT_RANGE__?: (days: number) => Promise<void> | void;
    __ADHERIUM_LOAD_ADHERENCE_DAY__?: (
      daysAgo: number,
    ) => Promise<MedicationAdherenceDayDetail>;
    __ADHERIUM_LOAD_OVERVIEW_TRENDS__?: () => Promise<void>;
    __ADHERIUM_REFRESH_OVERVIEW__?: () => void;
  }
}

const routes: Record<string, string> = {
  dashboard: '/overview',
  patients: '/patients',
  'patient-profile': '/patient-profile',
  devices: '/devices',
  'medication-adherence': '/medication-adherence',
  'respiratory-analytics': '/analytics',
  alerts: '/alerts',
  'care-team': '/care-team',
  reports: '/reports',
  'data-management': '/data-management',
};

function routeState(pathname: string) {
  const parts = pathname.split('/').filter(Boolean);
  if (!parts.length || parts[0] === 'overview') return { page: 'dashboard' };
  if (parts[0] === 'patients' && parts[1])
    return { page: 'patient-profile', patientId: decodeURIComponent(parts[1]) };
  if (parts[0] === 'patient-profile')
    return {
      page: 'patient-profile',
      patientId: parts[1] ? decodeURIComponent(parts[1]) : undefined,
    };
  const alias: Record<string, string> = {
    analytics: 'respiratory-analytics',
    dashboard: 'dashboard',
  };
  const page = alias[parts[0]] || parts[0];
  return { page: routes[page] ? page : 'dashboard' };
}

function addScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.body.appendChild(script);
  });
}

type Boot = Awaited<ReturnType<typeof loadBoot>>;

function loadingMarkup(title: string) {
  return `<section class="loading-state" role="status" aria-busy="true" aria-label="Loading ${title}">
    <div class="loading-cards" aria-hidden="true">
      ${Array.from({ length: 3 }, () => '<div class="loading-card"><div class="sk loading-line short"></div><div class="sk loading-line value"></div><div class="sk loading-line"></div></div>').join('')}
    </div>
    <div class="loading-main" aria-hidden="true">
      <div class="loading-card loading-chart"><div class="sk loading-line medium"></div><div class="sk loading-chart-shape"></div></div>
      <div class="loading-card loading-side"><div class="sk loading-line medium"></div>${Array.from({ length: 4 }, () => '<div class="sk loading-line"></div>').join('')}</div>
    </div>
    <div class="loading-card loading-table" aria-hidden="true"><div class="sk loading-line medium"></div><div class="loading-table-head"></div>${Array.from({ length: 4 }, () => '<div class="loading-table-row"><div class="sk loading-line"></div><div class="sk loading-line"></div><div class="sk loading-line"></div><div class="sk loading-line"></div></div>').join('')}</div>
  </section>`;
}

function replaceArray<T>(target: T[], source: T[]) {
  target.splice(0, target.length, ...source);
}

function mergeBootData(current: Boot, next: Boot) {
  const loaded = new Set(next.loadedResources);
  if (
    loaded.has('patients') ||
    loaded.has('adherence') ||
    loaded.has('adherence-older')
  ) {
    const previous = new Map(
      current.patients.map((patient) => [patient.id, patient]),
    );
    const patients = next.patients.map((patient) => {
      const existing = previous.get(patient.id);
      if (!existing) return patient;
      Object.assign(existing, patient);
      return existing;
    });
    replaceArray(current.patients, patients);
    current.historyDays = next.historyDays;
  }
  if (loaded.has('alerts')) {
    const patientsById = new Map(
      current.patients.map((patient) => [patient.id, patient]),
    );
    const alerts = next.alerts.map((alert) => ({
      ...alert,
      p: patientsById.get(alert.p.id) || alert.p,
    }));
    replaceArray(current.alerts, alerts);
    current.db.alerts = next.db.alerts;
  }
  if (loaded.has('devices')) current.db.devs = next.db.devs;
  if (loaded.has('notes')) replaceArray(current.db.notes, next.db.notes);
  if (loaded.has('reports')) replaceArray(current.db.reports, next.db.reports);
  if (loaded.has('imports')) replaceArray(current.db.imports, next.db.imports);
  if (loaded.has('audit')) {
    replaceArray(current.db.audit, next.db.audit);
    current.auditTotal = next.auditTotal;
  }
  if (loaded.has('events')) replaceArray(current.events, next.events);
  if (loaded.has('integrations')) current.integrations = next.integrations;
  if (loaded.has('firmware')) current.firmware = next.firmware;
  if (loaded.has('overview')) current.overview = next.overview;
  if (loaded.has('adherence-summary'))
    current.adherenceSummary = next.adherenceSummary;
  if (loaded.has('respiratory-analytics-summary'))
    current.respiratoryAnalyticsSummary = next.respiratoryAnalyticsSummary;
  if (next.patientId) current.patientId = next.patientId;
  current.loadedResources = [
    ...new Set([...current.loadedResources, ...next.loadedResources]),
  ];
}

export default function PrototypeExperience({
  markup,
  pathname,
}: {
  markup: string;
  pathname: string;
}) {
  const router = useRouter();
  const host = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current || window.__ADHERIUM_APP_STARTED__) return;
    started.current = true;
    const root = host.current;
    if (!root) return;
    const route = routeState(pathname);
    root.style.visibility = 'visible';
    const work = root.querySelector<HTMLElement>('#work');
    const routeTitles: Record<string, string> = {
      dashboard: 'Overview',
      patients: 'Patient Monitoring',
      'patient-profile': 'Patient Health Profile',
      devices: 'Smart Inhaler Devices',
      'medication-adherence': 'Medication Adherence',
      'respiratory-analytics': 'Respiratory Analytics',
      alerts: 'Alerts & Follow-up',
      'care-team': 'Care Team Workspace',
      reports: 'Reports & Insights',
      'data-management': 'Data & Device Management',
    };
    if (work)
      work.innerHTML = loadingMarkup(routeTitles[route.page] || 'workspace');
    let activePage = route.page;
    const notifyError = (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        router.replace('/login?reason=unauthenticated');
        return;
      }
      const message =
        error instanceof Error ? error.message : 'The API request failed.';
      const work = root.querySelector<HTMLElement>('#work');
      if (work)
        work.innerHTML = `<section class="card" style="margin:20px;padding:24px"><h2>Unable to load workspace data</h2><p style="color:var(--muted);margin-top:8px">${message.replaceAll('<', '&lt;')}</p><p style="color:var(--muted);margin-top:8px">Confirm the backend is available and BACKEND_API_URL is set in the deployment environment.</p><button class="btn" onclick="location.reload()" style="margin-top:14px">Retry</button></section>`;
      root.style.visibility = 'visible';
    };
    window.__ADHERIUM_SHOW_ERROR__ = notifyError;
    window.__ADHERIUM_LOGOUT__ = async () => {
      try {
        await api<{ authenticated: boolean }>('/auth/logout', {
          method: 'POST',
        });
        router.replace('/login');
      } catch (error) {
        notifyError(error);
      }
    };

    void loadBoot(route.page, route.patientId)
      .then(async (boot) => {
        window.__ADHERIUM_BOOT__ = boot;
        window.__ADHERIUM_API__ = api;
        window.__ADHERIUM_DOWNLOAD__ = downloadCsv;
        window.__ADHERIUM_LOAD_MORE_AUDIT__ = async () => {
          const current = window.__ADHERIUM_BOOT__;
          const nextPage = Math.floor(current.db.audit.length / 20) + 1;
          const response = await api<{
            items: Array<{ action: string; role: string; createdAt: string }>;
            total: number;
          }>(`/data/audit?page=${nextPage}&limit=20`);
          current.db.audit.push(
            ...(response.items || []).map((row) => ({
              msg: row.action,
              role: row.role,
              at: row.createdAt,
            })),
          );
          current.auditTotal = response.total || 0;
        };
        window.__ADHERIUM_LOAD_ALL_AUDIT__ = () =>
          allPages<{ action: string; role: string; createdAt: string }>(
            '/data/audit',
          );
        window.__ADHERIUM_ENSURE_PAGE_DATA__ = async (page) => {
          activePage = page;
          const next = await loadBoot(
            page,
            page === 'patient-profile'
              ? window.__ADHERIUM_BOOT__.patientId
              : undefined,
          );
          mergeBootData(window.__ADHERIUM_BOOT__, next);
        };
        window.__ADHERIUM_LOAD_ADHERENCE_DAY__ = async (daysAgo) => {
          const date = new Date(`${boot.demoDataEnd}T00:00:00.000Z`);
          date.setUTCDate(date.getUTCDate() - daysAgo);
          return api<MedicationAdherenceDayDetail>(
            `/analytics/adherence-summary/day?date=${encodeURIComponent(date.toISOString())}`,
          );
        };
        window.__ADHERIUM_LOAD_OVERVIEW_TRENDS__ = async () => {
          const { from, to } = demoDateWindow(boot.demoDataEnd, 42);
          const summary = await api<OverviewTrendSummary>(
            `/analytics/overview-trends?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
          );
          boot.overviewTrendSummary = summary;
          window.__ADHERIUM_REFRESH_OVERVIEW__?.();
        };
        window.__ADHERIUM_ENSURE_OVERVIEW_RANGE__ = async (days) => {
          const requiredDays = days * 2;
          if (boot.historyDays >= requiredDays) return;

          const recentHistory = await loadBoot('overview-history');
          mergeBootData(boot, recentHistory);

          if (boot.historyDays < requiredDays) {
            const olderHistory = await loadBoot('overview-older-history');
            mergeBootData(boot, olderHistory);
          }
        };
        window.__ADHERIUM_ENSURE_PATIENT_RANGE__ = (days) => {
          if (activePage !== 'patients' || boot.historyDays >= days) return;
          return loadBoot('patients-history').then((next) => {
            mergeBootData(boot, next);
          });
        };
        window.__ADHERIUM_ROUTE_FOR_PAGE__ = (page, patientId) => {
          if (page === 'patient-profile')
            return `/patient-profile/${encodeURIComponent(patientId || window.__ADHERIUM_BOOT__.patientId || boot.patientId || 'PT-001')}`;
          return routes[page] || '/overview';
        };
        window.__ADHERIUM_LOAD_PROFILE__ = async (
          id = boot.patientId || 'PT-001',
        ) => {
          const { from, to } = demoDateWindow(boot.demoDataEnd, 30);
          const [profile, timeline] = await Promise.all([
            api<{
              patient: PatientRecord;
              device?: {
                externalId: string;
                connectivity: string;
                battery: number;
                lastSyncAt?: string;
              };
              adherence?: {
                date: string;
                taken: number;
                rescueUses: number;
                synthetic?: boolean;
              }[];
              alerts?: {
                externalId: string;
                type?: string;
                severity?: string;
                status?: string;
                detail?: string;
                assignedTo?: string;
                acknowledgedBy?: string;
                createdAt?: string;
              }[];
              notes?: {
                externalId: string;
                role: string;
                category: string;
                text: string;
                createdAt: string;
              }[];
            }>(`/patients/${encodeURIComponent(id)}`),
            allPages<{
              type: string;
              occurredAt: string;
              hour?: number;
              synthetic?: boolean;
            }>(
              `/patients/${encodeURIComponent(id)}/timeline?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
            ),
          ]);
          const demoNow = new Date(boot.demoNow);
          const demoToday = new Date(demoNow);
          demoToday.setUTCHours(0, 0, 0, 0);
          const patient = window.__ADHERIUM_PATIENTS__?.find(
            (item) => item.id === id,
          );
          if (patient) {
            const dates = profile.adherence || [];
            for (const record of dates) {
              const projectedDate = projectDemoTimestamp(
                record.date,
                record.synthetic === true,
                boot.demoOffsetDays,
                boot.demoDataEnd,
              );
              const day = new Date(projectedDate || record.date);
              const offset = Math.round(
                (demoToday.getTime() -
                  Date.UTC(
                    day.getUTCFullYear(),
                    day.getUTCMonth(),
                    day.getUTCDate(),
                  )) /
                  86400000,
              );
              if (offset >= 0 && offset < patient.doses.length) {
                patient.doses[patient.doses.length - 1 - offset] = record.taken;
                patient.rescue[patient.rescue.length - 1 - offset] =
                  record.rescueUses;
              }
            }
            if (profile.device) {
              patient.deviceId = profile.device.externalId;
              patient.status = profile.device.connectivity;
              patient.battery = profile.device.battery;
              const lastSyncAt = projectDemoTimestamp(
                profile.device.lastSyncAt,
                profile.patient.synthetic === true,
                boot.demoOffsetDays,
                boot.demoDataEnd,
              );
              patient.lastSync = lastSyncAt
                ? Math.max(
                    0,
                    Math.floor(
                      (demoNow.getTime() - new Date(lastSyncAt).getTime()) /
                        60000,
                    ),
                  )
                : patient.lastSync;
            }
          }
          const alertLabels: Record<string, string> = {
            'rescue-spike': 'Rescue use spike',
            'missed-doses': 'Missed doses',
            'low-adherence': 'Low adherence',
            'device-offline': 'Inhaler offline',
            'low-battery': 'Low battery',
          };
          const profileAlerts = (profile.alerts || []).flatMap((alert) => {
            if (!patient) return [];
            const kind =
              alertLabels[alert.type || ''] ||
              (alert.type || 'Alert')
                .replaceAll('-', ' ')
                .replace(/\b\w/g, (letter) => letter.toUpperCase());
            const createdAt = projectDemoTimestamp(
              alert.createdAt,
              alert.externalId.startsWith('AL-PT-'),
              boot.demoOffsetDays,
              boot.demoDataEnd,
            );
            return [
              {
                id: alert.externalId,
                p: patient,
                kind,
                sev: alert.severity || 'low',
                icon: /rescue/i.test(kind)
                  ? 'lungs'
                  : /dose|adherence/i.test(kind)
                    ? 'pill'
                    : 'inhaler',
                text: alert.detail || 'Alert details are not available.',
                mins: Math.max(
                  0,
                  Math.round(
                    (demoNow.getTime() -
                      new Date(createdAt || demoNow).getTime()) /
                      60000,
                  ),
                ),
                status: alert.status || 'open',
                by: alert.assignedTo || alert.acknowledgedBy || null,
              },
            ];
          });
          const profileNotes = (profile.notes || []).map((note) => ({
            id: note.externalId,
            pt: id,
            role: note.role,
            cat: note.category,
            text: note.text,
            at:
              projectDemoTimestamp(
                note.createdAt,
                ['N-101', 'N-102'].includes(note.externalId),
                boot.demoOffsetDays,
                boot.demoDataEnd,
              ) || note.createdAt,
          }));
          window.__ADHERIUM_PROFILE__ = {
            patientId: id,
            alerts: profileAlerts,
            notes: profileNotes,
            events: timeline.map((event) => ({
              ...event,
              occurredAt:
                projectDemoTimestamp(
                  event.occurredAt,
                  event.synthetic === true,
                  boot.demoOffsetDays,
                  boot.demoDataEnd,
                ) || event.occurredAt,
            })),
          };
          window.__ADHERIUM_BOOT__.patientId = id;
        };
        window.__ADHERIUM_REFRESH_AUDIT__ = () => {
          void api<{
            items: Array<{ action: string; role: string; createdAt: string }>;
            total: number;
          }>('/data/audit?page=1&limit=20')
            .then((response) => {
              boot.db.audit = (response.items || []).map((row) => ({
                msg: row.action,
                role: row.role,
                at: row.createdAt,
              }));
              boot.auditTotal = response.total || 0;
              window.__ADHERIUM_RENDER_AUDIT__?.();
            })
            .catch(notifyError);
        };
        await addScript('/prototype/gsap.min.js');
        await addScript('/prototype/core.js');
        await addScript('/prototype/pages.js');
        window.__ADHERIUM_APP_STARTED__ = true;
        if (route.page === 'patient-profile') {
          await window.__ADHERIUM_LOAD_PROFILE__(route.patientId);
          window.PAGES?.['patient-profile']?.();
        }
        root.style.visibility = 'visible';
        if (route.page === 'dashboard') {
          void window
            .__ADHERIUM_LOAD_OVERVIEW_TRENDS__()
            .catch((error) => notifyError(error));
        }
      })
      .catch(notifyError);
  }, [markup, pathname, router]);

  return <div ref={host} dangerouslySetInnerHTML={{ __html: markup }} />;
}
