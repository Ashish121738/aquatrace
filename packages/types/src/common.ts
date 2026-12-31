import { z } from 'zod';

export const IsoDateTimeSchema = z.string().datetime({ offset: true });
export const UuidSchema = z.string().uuid();

export const ServiceStatusSchema = z.enum(['ok', 'degraded', 'down']);
export type ServiceStatus = z.infer<typeof ServiceStatusSchema>;

export const AppServiceNameSchema = z.enum(['web', 'api', 'ml-service']);
export type AppServiceName = z.infer<typeof AppServiceNameSchema>;

export const ServiceHealthSchema = z.object({
  service: AppServiceNameSchema,
  status: ServiceStatusSchema,
  version: z.string().min(1),
  timestamp: IsoDateTimeSchema,
});
export type ServiceHealth = z.infer<typeof ServiceHealthSchema>;

export const ApiInfoResponseSchema = z.object({
  name: z.string().min(1),
  environment: z.string().min(1),
  status: ServiceStatusSchema,
  services: z.object({
    api: ServiceHealthSchema,
  }),
});
export type ApiInfoResponse = z.infer<typeof ApiInfoResponseSchema>;

export const ReadinessResponseSchema = z.object({
  status: z.literal('ok'),
  database: z.literal('up'),
  timestamp: IsoDateTimeSchema,
});
export type ReadinessResponseDto = z.infer<typeof ReadinessResponseSchema>;

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const PaginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});
export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
  timestamp: string;
}

export const ApiErrorResponseSchema = z.object({
  success: z.literal(false).optional(),
  statusCode: z.number().int().min(400).max(599),
  code: z.string().min(1),
  message: z.string().min(1),
  requestId: z.string().min(1).optional(),
  timestamp: IsoDateTimeSchema,
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
