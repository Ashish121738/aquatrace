import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';
import { AlertSeveritySchema, WaterParameterSchema } from './domain';

export const MlReadingSampleSchema = z.object({
  readingId: UuidSchema.optional(),
  parameter: WaterParameterSchema,
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(16),
  recordedAt: IsoDateTimeSchema,
});
export type MlReadingSample = z.infer<typeof MlReadingSampleSchema>;

export const MlAnomalyRequestSchema = z.object({
  organizationId: UuidSchema,
  siteId: UuidSchema,
  parameter: WaterParameterSchema,
  readings: z.array(MlReadingSampleSchema).min(1).max(1000),
  sensitivity: z.number().min(0.1).max(1.0).default(0.5),
});
export type MlAnomalyRequest = z.infer<typeof MlAnomalyRequestSchema>;

export const MlAnomalyFindingSchema = z.object({
  readingId: UuidSchema.nullable().default(null),
  recordedAt: IsoDateTimeSchema,
  anomalyScore: z.number().min(0).max(1),
  isAnomaly: z.boolean(),
  suggestedSeverity: AlertSeveritySchema.nullable(),
  reason: z.string().trim().min(1).max(500),
});
export type MlAnomalyFinding = z.infer<typeof MlAnomalyFindingSchema>;

export const MlAnomalyResponseSchema = z.object({
  organizationId: UuidSchema,
  siteId: UuidSchema,
  parameter: WaterParameterSchema,
  modelVersion: z.string().trim().min(1),
  analyzedCount: z.number().int().nonnegative(),
  findings: z.array(MlAnomalyFindingSchema),
  processedAt: IsoDateTimeSchema,
});
export type MlAnomalyResponse = z.infer<typeof MlAnomalyResponseSchema>;

export const MlForecastRequestSchema = z.object({
  organizationId: UuidSchema,
  siteId: UuidSchema,
  parameter: WaterParameterSchema,
  horizonHours: z.number().int().min(1).max(168).default(24),
  history: z.array(MlReadingSampleSchema).min(2).max(2000),
});
export type MlForecastRequest = z.infer<typeof MlForecastRequestSchema>;

export const MlForecastPointSchema = z.object({
  timestamp: IsoDateTimeSchema,
  predictedValue: z.number().finite(),
  lowerBound: z.number().finite(),
  upperBound: z.number().finite(),
});
export type MlForecastPoint = z.infer<typeof MlForecastPointSchema>;

export const MlForecastResponseSchema = z.object({
  organizationId: UuidSchema,
  siteId: UuidSchema,
  parameter: WaterParameterSchema,
  unit: z.string().trim().min(1).max(16),
  modelVersion: z.string().trim().min(1),
  points: z.array(MlForecastPointSchema),
  processedAt: IsoDateTimeSchema,
});
export type MlForecastResponse = z.infer<typeof MlForecastResponseSchema>;
