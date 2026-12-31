import { describe, expect, it } from 'vitest';
import {
  ApiErrorResponseSchema,
  CreateAlertBodySchema,
  CreateAlertSchema,
  CreateMonitoringSiteBodySchema,
  CreateMonitoringSiteSchema,
  CreateOrganizationSchema,
  CreateSensorBodySchema,
  CreateSensorSchema,
  CreateTraceEventBodySchema,
  CreateTraceEventSchema,
  IngestWaterReadingBodySchema,
  IngestWaterReadingSchema,
  ListAlertsQuerySchema,
  ListReadingsQuerySchema,
  ListSensorsQuerySchema,
  ListSitesQuerySchema,
  ListTraceEventsQuerySchema,
  MlAnomalyRequestSchema,
  MlAnomalyResponseSchema,
  MlForecastRequestSchema,
  MlForecastResponseSchema,
  PaginationQuerySchema,
  ServiceHealthSchema,
  UpdateAlertStatusBodySchema,
  UpdateAlertStatusSchema,
  UpdateMonitoringSiteSchema,
  UpdateOrganizationSchema,
  UpdateSensorBodySchema,
  UpdateSensorSchema,
} from '../src';

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const SENSOR_ID = '22222222-2222-4222-8222-222222222222';
const READING_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-31T12:00:00Z';

describe('Common contracts', () => {
  it('validates ServiceHealthSchema with strict ISO offset timestamp', () => {
    const parsed = ServiceHealthSchema.parse({
      service: 'api',
      status: 'ok',
      version: '0.1.0',
      timestamp: NOW,
    });
    expect(parsed.service).toBe('api');

    expect(() =>
      ServiceHealthSchema.parse({
        service: 'api',
        status: 'ok',
        version: '0.1.0',
        timestamp: '2026-12-31T12:00:00',
      }),
    ).toThrow();
  });

  it('applies pagination defaults and enforces bounds', () => {
    expect(PaginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(PaginationQuerySchema.parse({ page: '2', limit: '50' })).toEqual({
      page: 2,
      limit: 50,
    });
    expect(() => PaginationQuerySchema.parse({ page: 0 })).toThrow();
    expect(() => PaginationQuerySchema.parse({ limit: 101 })).toThrow();
  });

  it('validates ApiErrorResponseSchema status code bounds and ISO offset timestamp', () => {
    expect(
      ApiErrorResponseSchema.parse({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Invalid payload',
        timestamp: NOW,
      }).statusCode,
    ).toBe(400);
    expect(() =>
      ApiErrorResponseSchema.parse({
        statusCode: 200,
        code: 'OK',
        message: 'Not an error',
        timestamp: NOW,
      }),
    ).toThrow();
    expect(() =>
      ApiErrorResponseSchema.parse({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Missing offset',
        timestamp: '2026-12-31T12:00:00',
      }),
    ).toThrow();
  });
});

describe('Organization contracts', () => {
  it('validates CreateOrganizationSchema and UpdateOrganizationSchema', () => {
    const org = CreateOrganizationSchema.parse({
      slug: 'acme-water',
      name: 'Acme Water Utility',
    });
    expect(org.status).toBe('ACTIVE');

    expect(UpdateOrganizationSchema.parse({ name: 'Acme Municipal Water' }).name).toBe(
      'Acme Municipal Water',
    );
  });

  it('rejects invalid organization slug', () => {
    expect(() =>
      CreateOrganizationSchema.parse({
        slug: 'Invalid Slug!',
        name: 'Bad Org',
      }),
    ).toThrow();
  });
});

describe('AquaTrace domain schemas', () => {
  it('validates CreateMonitoringSiteSchema and UpdateMonitoringSiteSchema', () => {
    const site = CreateMonitoringSiteSchema.parse({
      organizationId: ORG_ID,
      code: 'RES-01',
      name: 'North Basin Reservoir',
      siteType: 'RESERVOIR',
      region: 'North Zone',
      latitude: 28.6139,
      longitude: 77.209,
    });
    expect(site.status).toBe('ACTIVE');
    expect(UpdateMonitoringSiteSchema.parse({ status: 'MAINTENANCE' }).status).toBe('MAINTENANCE');
  });

  it('rejects out-of-range coordinates for monitoring sites', () => {
    expect(() =>
      CreateMonitoringSiteSchema.parse({
        organizationId: ORG_ID,
        code: 'RES-02',
        name: 'Invalid Coords Site',
        siteType: 'WELL',
        region: 'South Zone',
        latitude: 95,
        longitude: 10,
      }),
    ).toThrow();
  });

  it('validates CreateSensorSchema, UpdateSensorSchema, and parameter-unit matching', () => {
    const sensor = CreateSensorSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      serialNumber: 'SN-PH-001',
      parameter: 'PH',
      unit: 'pH',
      installedAt: NOW,
    });
    expect(sensor.status).toBe('ONLINE');

    expect(() =>
      CreateSensorSchema.parse({
        organizationId: ORG_ID,
        siteId: SITE_ID,
        serialNumber: 'SN-PH-002',
        parameter: 'PH',
        unit: 'NTU',
        installedAt: NOW,
      }),
    ).toThrow();

    expect(UpdateSensorSchema.parse({ status: 'CALIBRATING' }).status).toBe('CALIBRATING');
    expect(() => UpdateSensorSchema.parse({ parameter: 'TURBIDITY', unit: 'pH' })).toThrow();

    const bodySite = CreateMonitoringSiteBodySchema.parse({
      code: 'RES-BODY',
      name: 'Body Site',
      siteType: 'RESERVOIR',
      region: 'East',
      latitude: 10,
      longitude: 20,
    });
    expect(bodySite.status).toBe('ACTIVE');

    const bodySensor = CreateSensorBodySchema.parse({
      serialNumber: 'SN-BODY-1',
      parameter: 'CHLORINE',
      unit: 'ppm',
      installedAt: NOW,
    });
    expect(bodySensor.status).toBe('ONLINE');

    expect(UpdateSensorBodySchema.parse({ status: 'FAULT' }).status).toBe('FAULT');
    expect(ListSitesQuerySchema.parse({ includeArchived: 'false' }).includeArchived).toBe(false);
    expect(ListSensorsQuerySchema.parse({ includeArchived: 'true' }).includeArchived).toBe(true);
  });

  it('validates IngestWaterReadingSchema with idempotencyKey and unit checks', () => {
    const reading = IngestWaterReadingSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      sensorId: SENSOR_ID,
      parameter: 'TURBIDITY',
      value: 1.42,
      unit: 'NTU',
      idempotencyKey: 'sensor-222-2026-12-31T12:00:00Z',
      recordedAt: NOW,
    });
    expect(reading.qualityFlag).toBe('VALID');
    expect(reading.source).toBe('SENSOR');
    expect(reading.idempotencyKey).toBe('sensor-222-2026-12-31T12:00:00Z');

    expect(() =>
      IngestWaterReadingSchema.parse({
        organizationId: ORG_ID,
        siteId: SITE_ID,
        parameter: 'PH',
        value: Number.POSITIVE_INFINITY,
        unit: 'pH',
        recordedAt: NOW,
      }),
    ).toThrow();
  });

  it('validates CreateTraceEventSchema and rejects negative volume', () => {
    const event = CreateTraceEventSchema.parse({
      organizationId: ORG_ID,
      batchCode: 'BATCH-2026-001',
      siteId: SITE_ID,
      eventType: 'TREATMENT',
      volumeLiters: 12500,
      occurredAt: NOW,
    });
    expect(event.notes).toBeNull();

    expect(() =>
      CreateTraceEventSchema.parse({
        organizationId: ORG_ID,
        batchCode: 'BATCH-2026-001',
        siteId: SITE_ID,
        eventType: 'TREATMENT',
        volumeLiters: -5,
        occurredAt: NOW,
      }),
    ).toThrow();
  });

  it('validates CreateAlertSchema and UpdateAlertStatusSchema', () => {
    const alert = CreateAlertSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      readingId: READING_ID,
      severity: 'HIGH',
      source: 'ML_SERVICE',
      title: 'Turbidity spike detected',
      description: 'Turbidity exceeded baseline threshold at North Basin Reservoir.',
      detectedAt: NOW,
    });
    expect(alert.severity).toBe('HIGH');

    expect(
      UpdateAlertStatusSchema.parse({
        status: 'ACKNOWLEDGED',
        acknowledgedAt: NOW,
      }).status,
    ).toBe('ACKNOWLEDGED');

    expect(() =>
      UpdateAlertStatusSchema.parse({
        status: 'RESOLVED',
      }),
    ).toThrow();
  });
});

describe('ML inference contracts', () => {
  it('validates anomaly detection request and response', () => {
    const req = MlAnomalyRequestSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      parameter: 'TURBIDITY',
      readings: [
        {
          readingId: READING_ID,
          parameter: 'TURBIDITY',
          value: 4.8,
          unit: 'NTU',
          recordedAt: NOW,
        },
      ],
    });
    expect(req.sensitivity).toBe(0.5);

    const res = MlAnomalyResponseSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      parameter: 'TURBIDITY',
      modelVersion: '0.1.0',
      analyzedCount: 1,
      findings: [
        {
          readingId: READING_ID,
          recordedAt: NOW,
          anomalyScore: 0.91,
          isAnomaly: true,
          suggestedSeverity: 'HIGH',
          reason: 'Spike above rolling baseline',
        },
      ],
      processedAt: NOW,
    });
    expect(res.findings[0]?.isAnomaly).toBe(true);
  });

  it('validates forecast request and response', () => {
    const req = MlForecastRequestSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      parameter: 'PH',
      history: [
        { parameter: 'PH', value: 7.1, unit: 'pH', recordedAt: '2026-12-31T10:00:00Z' },
        { parameter: 'PH', value: 7.2, unit: 'pH', recordedAt: '2026-12-31T11:00:00Z' },
      ],
    });
    expect(req.horizonHours).toBe(24);

    const res = MlForecastResponseSchema.parse({
      organizationId: ORG_ID,
      siteId: SITE_ID,
      parameter: 'PH',
      unit: 'pH',
      modelVersion: '0.1.0',
      points: [
        {
          timestamp: NOW,
          predictedValue: 7.25,
          lowerBound: 7.05,
          upperBound: 7.45,
        },
      ],
      processedAt: NOW,
    });
    expect(res.points).toHaveLength(1);
  });
});

describe('Milestone 5 body and query schemas', () => {
  it('enforces source/sensorId rules on IngestWaterReadingBodySchema', () => {
    expect(
      IngestWaterReadingBodySchema.parse({
        siteId: SITE_ID,
        sensorId: SENSOR_ID,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: NOW,
      }).sensorId,
    ).toBe(SENSOR_ID);

    expect(() =>
      IngestWaterReadingBodySchema.parse({
        siteId: SITE_ID,
        sensorId: null,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'SENSOR',
        recordedAt: NOW,
      }),
    ).toThrow();

    expect(() =>
      IngestWaterReadingBodySchema.parse({
        siteId: SITE_ID,
        sensorId: SENSOR_ID,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'MANUAL_LAB',
        recordedAt: NOW,
      }),
    ).toThrow();

    expect(
      IngestWaterReadingBodySchema.parse({
        siteId: SITE_ID,
        sensorId: null,
        parameter: 'PH',
        value: 7.2,
        unit: 'pH',
        source: 'IMPORT',
        recordedAt: NOW,
      }).source,
    ).toBe('IMPORT');
  });

  it('validates from/to range ordering on list query schemas', () => {
    expect(() =>
      ListReadingsQuerySchema.parse({
        from: '2026-12-31T12:00:00Z',
        to: '2026-12-31T10:00:00Z',
      }),
    ).toThrow();

    expect(() =>
      ListAlertsQuerySchema.parse({
        from: '2026-12-31T12:00:00Z',
        to: '2026-12-31T10:00:00Z',
      }),
    ).toThrow();

    expect(() =>
      ListTraceEventsQuerySchema.parse({
        from: '2026-12-31T12:00:00Z',
        to: '2026-12-31T10:00:00Z',
      }),
    ).toThrow();

    expect(
      ListReadingsQuerySchema.parse({
        from: '2026-12-31T10:00:00Z',
        to: '2026-12-31T12:00:00Z',
      }).page,
    ).toBe(1);
  });

  it('validates CreateAlertBodySchema, UpdateAlertStatusBodySchema, and CreateTraceEventBodySchema', () => {
    expect(
      CreateAlertBodySchema.parse({
        siteId: SITE_ID,
        severity: 'MEDIUM',
        source: 'THRESHOLD_RULE',
        title: 'High chlorine',
        description: 'Chlorine exceeded threshold.',
        detectedAt: NOW,
      }).readingId,
    ).toBeNull();

    expect(UpdateAlertStatusBodySchema.parse({ status: 'ACKNOWLEDGED' }).status).toBe(
      'ACKNOWLEDGED',
    );
    expect(() => UpdateAlertStatusBodySchema.parse({ status: 'OPEN' })).toThrow();

    expect(
      CreateTraceEventBodySchema.parse({
        batchCode: 'BATCH-1',
        siteId: SITE_ID,
        eventType: 'INTAKE',
        volumeLiters: 100,
        occurredAt: NOW,
      }).notes,
    ).toBeNull();
  });
});
