import { z } from 'zod';
import { IsoDateTimeSchema, PaginationQuerySchema, UuidSchema } from './common';

// --- Enums ---

export const OrganizationStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']);
export type OrganizationStatus = z.infer<typeof OrganizationStatusSchema>;

export const SiteTypeSchema = z.enum([
  'RESERVOIR',
  'TREATMENT_PLANT',
  'DISTRIBUTION_NODE',
  'RIVER_STATION',
  'WELL',
]);
export type SiteType = z.infer<typeof SiteTypeSchema>;

export const SiteStatusSchema = z.enum(['ACTIVE', 'INACTIVE', 'MAINTENANCE']);
export type SiteStatus = z.infer<typeof SiteStatusSchema>;

export const WaterParameterSchema = z.enum([
  'PH',
  'TURBIDITY',
  'DISSOLVED_OXYGEN',
  'TEMPERATURE',
  'CONDUCTIVITY',
  'CHLORINE',
  'TDS',
]);
export type WaterParameter = z.infer<typeof WaterParameterSchema>;

export const WATER_PARAMETER_UNITS: Record<WaterParameter, readonly string[]> = {
  PH: ['pH'],
  TURBIDITY: ['NTU', 'FNU'],
  DISSOLVED_OXYGEN: ['mg/L', '%'],
  TEMPERATURE: ['C', 'F'],
  CONDUCTIVITY: ['uS/cm', 'mS/cm'],
  CHLORINE: ['mg/L', 'ppm'],
  TDS: ['mg/L', 'ppm'],
};

export function isValidUnitForParameter(parameter: WaterParameter, unit: string): boolean {
  return WATER_PARAMETER_UNITS[parameter].includes(unit);
}

export const SensorStatusSchema = z.enum(['ONLINE', 'OFFLINE', 'CALIBRATING', 'FAULT']);
export type SensorStatus = z.infer<typeof SensorStatusSchema>;

export const QualityFlagSchema = z.enum(['VALID', 'SUSPECT', 'INVALID']);
export type QualityFlag = z.infer<typeof QualityFlagSchema>;

export const ReadingSourceSchema = z.enum(['SENSOR', 'MANUAL_LAB', 'IMPORT']);
export type ReadingSource = z.infer<typeof ReadingSourceSchema>;

export const TraceEventTypeSchema = z.enum([
  'INTAKE',
  'TREATMENT',
  'STORAGE',
  'DISTRIBUTION',
  'SAMPLE_COLLECTED',
]);
export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;

export const AlertSeveritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;

export const AlertStatusSchema = z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']);
export type AlertStatus = z.infer<typeof AlertStatusSchema>;

export const AlertSourceSchema = z.enum(['THRESHOLD_RULE', 'ML_SERVICE']);
export type AlertSource = z.infer<typeof AlertSourceSchema>;

// --- Organization ---

export const OrganizationSchema = z.object({
  id: UuidSchema,
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens'),
  name: z.string().trim().min(2).max(120),
  status: OrganizationStatusSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const CreateOrganizationSchema = OrganizationSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: OrganizationStatusSchema.default('ACTIVE'),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const UpdateOrganizationSchema = CreateOrganizationSchema.partial();
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

// --- Monitoring Site ---

export const MonitoringSiteSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(120),
  siteType: SiteTypeSchema,
  status: SiteStatusSchema,
  region: z.string().trim().min(2).max(80),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  archivedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type MonitoringSite = z.infer<typeof MonitoringSiteSchema>;

export const CreateMonitoringSiteSchema = MonitoringSiteSchema.omit({
  id: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: SiteStatusSchema.default('ACTIVE'),
});
export type CreateMonitoringSiteInput = z.infer<typeof CreateMonitoringSiteSchema>;

export const CreateMonitoringSiteBodySchema = CreateMonitoringSiteSchema.omit({
  organizationId: true,
});
export type CreateMonitoringSiteBodyInput = z.infer<typeof CreateMonitoringSiteBodySchema>;

export const UpdateMonitoringSiteSchema = CreateMonitoringSiteBodySchema.partial();
export type UpdateMonitoringSiteInput = z.infer<typeof UpdateMonitoringSiteSchema>;

export const ListSitesQuerySchema = PaginationQuerySchema.extend({
  status: SiteStatusSchema.optional(),
  siteType: SiteTypeSchema.optional(),
  region: z.string().trim().min(1).max(80).optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListSitesQuery = z.infer<typeof ListSitesQuerySchema>;

// --- Sensor ---

export const SensorSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  siteId: UuidSchema,
  serialNumber: z.string().trim().min(3).max(64),
  parameter: WaterParameterSchema,
  unit: z.string().trim().min(1).max(16),
  status: SensorStatusSchema,
  installedAt: IsoDateTimeSchema,
  lastSeenAt: IsoDateTimeSchema.nullable(),
  archivedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Sensor = z.infer<typeof SensorSchema>;

export const CreateSensorSchema = SensorSchema.omit({
  id: true,
  lastSeenAt: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
})
  .extend({
    status: SensorStatusSchema.default('ONLINE'),
  })
  .refine((data) => isValidUnitForParameter(data.parameter, data.unit), {
    message: 'Unit is not valid for the selected water parameter',
    path: ['unit'],
  });
export type CreateSensorInput = z.infer<typeof CreateSensorSchema>;

export const CreateSensorBodySchema = SensorSchema.omit({
  id: true,
  organizationId: true,
  siteId: true,
  lastSeenAt: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
})
  .extend({
    status: SensorStatusSchema.default('ONLINE'),
  })
  .refine((data) => isValidUnitForParameter(data.parameter, data.unit), {
    message: 'Unit is not valid for the selected water parameter',
    path: ['unit'],
  });
export type CreateSensorBodyInput = z.infer<typeof CreateSensorBodySchema>;

export const UpdateSensorBodySchema = z
  .object({
    parameter: WaterParameterSchema.optional(),
    unit: z.string().trim().min(1).max(16).optional(),
    status: SensorStatusSchema.optional(),
  })
  .refine(
    (data) => {
      if (data.parameter && data.unit) {
        return isValidUnitForParameter(data.parameter, data.unit);
      }
      return true;
    },
    {
      message: 'Unit is not valid for the selected water parameter',
      path: ['unit'],
    },
  );
export type UpdateSensorBodyInput = z.infer<typeof UpdateSensorBodySchema>;

export const ListSensorsQuerySchema = PaginationQuerySchema.extend({
  siteId: UuidSchema.optional(),
  parameter: WaterParameterSchema.optional(),
  status: SensorStatusSchema.optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListSensorsQuery = z.infer<typeof ListSensorsQuerySchema>;

export const UpdateSensorSchema = z
  .object({
    siteId: UuidSchema.optional(),
    parameter: WaterParameterSchema.optional(),
    unit: z.string().trim().min(1).max(16).optional(),
    status: SensorStatusSchema.optional(),
    lastSeenAt: IsoDateTimeSchema.nullable().optional(),
  })
  .refine(
    (data) => {
      if (data.parameter && data.unit) {
        return isValidUnitForParameter(data.parameter, data.unit);
      }
      return true;
    },
    {
      message: 'Unit is not valid for the selected water parameter',
      path: ['unit'],
    },
  );
export type UpdateSensorInput = z.infer<typeof UpdateSensorSchema>;

// --- Water Reading ---

export const WaterReadingSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  siteId: UuidSchema,
  sensorId: UuidSchema.nullable(),
  parameter: WaterParameterSchema,
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(16),
  qualityFlag: QualityFlagSchema,
  source: ReadingSourceSchema,
  idempotencyKey: z.string().trim().min(1).max(128).nullable(),
  recordedAt: IsoDateTimeSchema,
  ingestedAt: IsoDateTimeSchema,
  archivedAt: IsoDateTimeSchema.nullable(),
});
export type WaterReading = z.infer<typeof WaterReadingSchema>;

export const IngestWaterReadingBodySchema = WaterReadingSchema.omit({
  id: true,
  organizationId: true,
  ingestedAt: true,
  archivedAt: true,
})
  .extend({
    sensorId: UuidSchema.nullable().default(null),
    qualityFlag: QualityFlagSchema.default('VALID'),
    source: ReadingSourceSchema.default('SENSOR'),
    idempotencyKey: z.string().trim().min(1).max(128).nullable().default(null),
  })
  .superRefine((data, ctx) => {
    if (!isValidUnitForParameter(data.parameter, data.unit)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Unit is not valid for the selected water parameter',
        path: ['unit'],
      });
    }
    if (data.source === 'SENSOR' && data.sensorId === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sensorId is required when source is SENSOR',
        path: ['sensorId'],
      });
    }
    if (data.source === 'MANUAL_LAB' && data.sensorId !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sensorId must be null when source is MANUAL_LAB',
        path: ['sensorId'],
      });
    }
  });
export type IngestWaterReadingBodyInput = z.infer<typeof IngestWaterReadingBodySchema>;

export const ListReadingsQuerySchema = PaginationQuerySchema.extend({
  siteId: UuidSchema.optional(),
  sensorId: UuidSchema.optional(),
  parameter: WaterParameterSchema.optional(),
  qualityFlag: QualityFlagSchema.optional(),
  source: ReadingSourceSchema.optional(),
  from: IsoDateTimeSchema.optional(),
  to: IsoDateTimeSchema.optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
}).refine((q) => !q.from || !q.to || new Date(q.from) <= new Date(q.to), {
  message: 'from must be earlier than or equal to to',
  path: ['from'],
});
export type ListReadingsQuery = z.infer<typeof ListReadingsQuerySchema>;

export const IngestWaterReadingSchema = WaterReadingSchema.omit({
  id: true,
  ingestedAt: true,
  archivedAt: true,
})
  .extend({
    sensorId: UuidSchema.nullable().default(null),
    qualityFlag: QualityFlagSchema.default('VALID'),
    source: ReadingSourceSchema.default('SENSOR'),
    idempotencyKey: z.string().trim().min(1).max(128).nullable().default(null),
  })
  .refine((data) => isValidUnitForParameter(data.parameter, data.unit), {
    message: 'Unit is not valid for the selected water parameter',
    path: ['unit'],
  });
export type IngestWaterReadingInput = z.infer<typeof IngestWaterReadingSchema>;

// --- Trace Event ---

export const TraceEventSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  batchCode: z.string().trim().min(3).max(64),
  siteId: UuidSchema,
  eventType: TraceEventTypeSchema,
  volumeLiters: z.number().nonnegative().finite(),
  notes: z.string().trim().max(500).nullable(),
  occurredAt: IsoDateTimeSchema,
  archivedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const CreateTraceEventBodySchema = TraceEventSchema.omit({
  id: true,
  organizationId: true,
  archivedAt: true,
  createdAt: true,
}).extend({
  notes: z.string().trim().max(500).nullable().default(null),
});
export type CreateTraceEventBodyInput = z.infer<typeof CreateTraceEventBodySchema>;

export const ListTraceEventsQuerySchema = PaginationQuerySchema.extend({
  siteId: UuidSchema.optional(),
  batchCode: z.string().trim().min(1).max(64).optional(),
  eventType: TraceEventTypeSchema.optional(),
  from: IsoDateTimeSchema.optional(),
  to: IsoDateTimeSchema.optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
}).refine((q) => !q.from || !q.to || new Date(q.from) <= new Date(q.to), {
  message: 'from must be earlier than or equal to to',
  path: ['from'],
});
export type ListTraceEventsQuery = z.infer<typeof ListTraceEventsQuerySchema>;

export const CreateTraceEventSchema = TraceEventSchema.omit({
  id: true,
  archivedAt: true,
  createdAt: true,
}).extend({
  notes: z.string().trim().max(500).nullable().default(null),
});
export type CreateTraceEventInput = z.infer<typeof CreateTraceEventSchema>;

// --- Alert ---

export const AlertSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  siteId: UuidSchema,
  readingId: UuidSchema.nullable(),
  severity: AlertSeveritySchema,
  status: AlertStatusSchema,
  source: AlertSourceSchema,
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(3).max(1000),
  detectedAt: IsoDateTimeSchema,
  acknowledgedAt: IsoDateTimeSchema.nullable(),
  resolvedAt: IsoDateTimeSchema.nullable(),
  archivedAt: IsoDateTimeSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type Alert = z.infer<typeof AlertSchema>;

export const CreateAlertBodySchema = AlertSchema.omit({
  id: true,
  organizationId: true,
  status: true,
  acknowledgedAt: true,
  resolvedAt: true,
  archivedAt: true,
  updatedAt: true,
}).extend({
  readingId: UuidSchema.nullable().default(null),
});
export type CreateAlertBodyInput = z.infer<typeof CreateAlertBodySchema>;

export const UpdateAlertStatusBodySchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'RESOLVED']),
});
export type UpdateAlertStatusBodyInput = z.infer<typeof UpdateAlertStatusBodySchema>;

export const ListAlertsQuerySchema = PaginationQuerySchema.extend({
  siteId: UuidSchema.optional(),
  status: AlertStatusSchema.optional(),
  severity: AlertSeveritySchema.optional(),
  source: AlertSourceSchema.optional(),
  from: IsoDateTimeSchema.optional(),
  to: IsoDateTimeSchema.optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
}).refine((q) => !q.from || !q.to || new Date(q.from) <= new Date(q.to), {
  message: 'from must be earlier than or equal to to',
  path: ['from'],
});
export type ListAlertsQuery = z.infer<typeof ListAlertsQuerySchema>;

export const CreateAlertSchema = AlertSchema.omit({
  id: true,
  status: true,
  acknowledgedAt: true,
  resolvedAt: true,
  archivedAt: true,
  updatedAt: true,
}).extend({
  readingId: UuidSchema.nullable().default(null),
});
export type CreateAlertInput = z.infer<typeof CreateAlertSchema>;

export const UpdateAlertStatusSchema = z
  .object({
    status: AlertStatusSchema,
    acknowledgedAt: IsoDateTimeSchema.nullable().optional(),
    resolvedAt: IsoDateTimeSchema.nullable().optional(),
  })
  .refine(
    (data) => {
      if (data.status === 'RESOLVED' && !data.resolvedAt) {
        return false;
      }
      return true;
    },
    {
      message: 'resolvedAt is required when setting alert status to RESOLVED',
      path: ['resolvedAt'],
    },
  );
export type UpdateAlertStatusInput = z.infer<typeof UpdateAlertStatusSchema>;
