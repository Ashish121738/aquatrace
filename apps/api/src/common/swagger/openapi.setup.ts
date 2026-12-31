import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import {
  AddOrganizationMemberSchema,
  AlertSchema,
  ApiErrorResponseSchema,
  ApiInfoResponseSchema,
  AuthSessionResponseSchema,
  CreateAlertBodySchema,
  CreateMonitoringSiteBodySchema,
  CreateOrganizationSchema,
  CreateSensorBodySchema,
  CreateTraceEventBodySchema,
  IngestWaterReadingBodySchema,
  LoginSchema,
  LogoutRequestSchema,
  LogoutResponseDataSchema,
  MonitoringSiteSchema,
  OrganizationMemberSchema,
  OrganizationSchema,
  PaginationMetaSchema,
  PaginationQuerySchema,
  ReadinessResponseSchema,
  RefreshTokenRequestSchema,
  RegisterSchema,
  RemoveMemberResponseDataSchema,
  SensorSchema,
  ServiceHealthSchema,
  TraceEventSchema,
  UpdateAlertStatusBodySchema,
  UpdateMonitoringSiteSchema,
  UpdateOrganizationMemberRoleSchema,
  UpdateOrganizationSchema,
  UpdateSensorBodySchema,
  UserSchema,
  WaterReadingSchema,
} from '@aquatrace/types';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';

const SHARED_ZOD_SCHEMAS: Record<string, ZodTypeAny> = {
  ApiErrorResponse: ApiErrorResponseSchema,
  ApiInfoResponse: ApiInfoResponseSchema,
  ServiceHealth: ServiceHealthSchema,
  ReadinessResponse: ReadinessResponseSchema,
  PaginationQuery: PaginationQuerySchema,
  PaginationMeta: PaginationMetaSchema,
  User: UserSchema,
  AuthSessionResponse: AuthSessionResponseSchema,
  LogoutResponseData: LogoutResponseDataSchema,
  Organization: OrganizationSchema,
  OrganizationMember: OrganizationMemberSchema,
  RemoveMemberResponseData: RemoveMemberResponseDataSchema,
  MonitoringSite: MonitoringSiteSchema,
  Sensor: SensorSchema,
  WaterReading: WaterReadingSchema,
  TraceEvent: TraceEventSchema,
  Alert: AlertSchema,
  RegisterInput: RegisterSchema,
  LoginInput: LoginSchema,
  RefreshTokenRequest: RefreshTokenRequestSchema,
  LogoutRequest: LogoutRequestSchema,
  CreateOrganizationInput: CreateOrganizationSchema,
  UpdateOrganizationInput: UpdateOrganizationSchema,
  AddOrganizationMemberInput: AddOrganizationMemberSchema,
  UpdateOrganizationMemberRoleInput: UpdateOrganizationMemberRoleSchema,
  CreateMonitoringSiteInput: CreateMonitoringSiteBodySchema,
  UpdateMonitoringSiteInput: UpdateMonitoringSiteSchema,
  CreateSensorInput: CreateSensorBodySchema,
  UpdateSensorInput: UpdateSensorBodySchema,
  IngestWaterReadingInput: IngestWaterReadingBodySchema,
  CreateTraceEventInput: CreateTraceEventBodySchema,
  CreateAlertInput: CreateAlertBodySchema,
  UpdateAlertStatusInput: UpdateAlertStatusBodySchema,
};

const OPERATION_REQUEST_SCHEMAS: Record<string, string> = {
  'POST /api/v1/auth/register': 'RegisterInput',
  'POST /api/v1/auth/login': 'LoginInput',
  'POST /api/v1/auth/refresh': 'RefreshTokenRequest',
  'POST /api/v1/auth/logout': 'LogoutRequest',
  'POST /api/v1/organizations': 'CreateOrganizationInput',
  'PATCH /api/v1/organizations/{organizationId}': 'UpdateOrganizationInput',
  'POST /api/v1/organizations/{organizationId}/members': 'AddOrganizationMemberInput',
  'PATCH /api/v1/organizations/{organizationId}/members/{memberId}':
    'UpdateOrganizationMemberRoleInput',
  'POST /api/v1/organizations/{organizationId}/sites': 'CreateMonitoringSiteInput',
  'PATCH /api/v1/organizations/{organizationId}/sites/{siteId}': 'UpdateMonitoringSiteInput',
  'POST /api/v1/organizations/{organizationId}/sites/{siteId}/sensors': 'CreateSensorInput',
  'PATCH /api/v1/organizations/{organizationId}/sensors/{sensorId}': 'UpdateSensorInput',
  'POST /api/v1/organizations/{organizationId}/readings': 'IngestWaterReadingInput',
  'POST /api/v1/organizations/{organizationId}/trace-events': 'CreateTraceEventInput',
  'POST /api/v1/organizations/{organizationId}/alerts': 'CreateAlertInput',
  'PATCH /api/v1/organizations/{organizationId}/alerts/{alertId}/status': 'UpdateAlertStatusInput',
};

interface SuccessResponseSpec {
  statuses: string[];
  dataSchema?: string;
  isArray?: boolean;
  directSchema?: string;
}

const OPERATION_SUCCESS_RESPONSES: Record<string, SuccessResponseSpec> = {
  'GET /': { statuses: ['200'], directSchema: 'ApiInfoResponse' },
  'GET /health': { statuses: ['200'], directSchema: 'ServiceHealth' },
  'GET /ready': { statuses: ['200'], directSchema: 'ReadinessResponse' },
  'POST /api/v1/auth/register': { statuses: ['201'], dataSchema: 'AuthSessionResponse' },
  'POST /api/v1/auth/login': { statuses: ['200'], dataSchema: 'AuthSessionResponse' },
  'POST /api/v1/auth/refresh': { statuses: ['200'], dataSchema: 'AuthSessionResponse' },
  'POST /api/v1/auth/logout': { statuses: ['200'], dataSchema: 'LogoutResponseData' },
  'GET /api/v1/auth/me': { statuses: ['200'], dataSchema: 'User' },
  'POST /api/v1/organizations': { statuses: ['201'], dataSchema: 'Organization' },
  'GET /api/v1/organizations': { statuses: ['200'], dataSchema: 'Organization', isArray: true },
  'GET /api/v1/organizations/{organizationId}': { statuses: ['200'], dataSchema: 'Organization' },
  'PATCH /api/v1/organizations/{organizationId}': { statuses: ['200'], dataSchema: 'Organization' },
  'GET /api/v1/organizations/{organizationId}/members': {
    statuses: ['200'],
    dataSchema: 'OrganizationMember',
    isArray: true,
  },
  'POST /api/v1/organizations/{organizationId}/members': {
    statuses: ['201'],
    dataSchema: 'OrganizationMember',
  },
  'PATCH /api/v1/organizations/{organizationId}/members/{memberId}': {
    statuses: ['200'],
    dataSchema: 'OrganizationMember',
  },
  'DELETE /api/v1/organizations/{organizationId}/members/{memberId}': {
    statuses: ['200'],
    dataSchema: 'RemoveMemberResponseData',
  },
  'POST /api/v1/organizations/{organizationId}/sites': {
    statuses: ['201'],
    dataSchema: 'MonitoringSite',
  },
  'GET /api/v1/organizations/{organizationId}/sites': {
    statuses: ['200'],
    dataSchema: 'MonitoringSite',
    isArray: true,
  },
  'GET /api/v1/organizations/{organizationId}/sites/{siteId}': {
    statuses: ['200'],
    dataSchema: 'MonitoringSite',
  },
  'PATCH /api/v1/organizations/{organizationId}/sites/{siteId}': {
    statuses: ['200'],
    dataSchema: 'MonitoringSite',
  },
  'POST /api/v1/organizations/{organizationId}/sites/{siteId}/archive': {
    statuses: ['200'],
    dataSchema: 'MonitoringSite',
  },
  'POST /api/v1/organizations/{organizationId}/sites/{siteId}/sensors': {
    statuses: ['201'],
    dataSchema: 'Sensor',
  },
  'GET /api/v1/organizations/{organizationId}/sensors': {
    statuses: ['200'],
    dataSchema: 'Sensor',
    isArray: true,
  },
  'GET /api/v1/organizations/{organizationId}/sensors/{sensorId}': {
    statuses: ['200'],
    dataSchema: 'Sensor',
  },
  'PATCH /api/v1/organizations/{organizationId}/sensors/{sensorId}': {
    statuses: ['200'],
    dataSchema: 'Sensor',
  },
  'POST /api/v1/organizations/{organizationId}/sensors/{sensorId}/archive': {
    statuses: ['200'],
    dataSchema: 'Sensor',
  },
  'POST /api/v1/organizations/{organizationId}/readings': {
    statuses: ['200', '201'],
    dataSchema: 'WaterReading',
  },
  'GET /api/v1/organizations/{organizationId}/readings': {
    statuses: ['200'],
    dataSchema: 'WaterReading',
    isArray: true,
  },
  'GET /api/v1/organizations/{organizationId}/readings/{readingId}': {
    statuses: ['200'],
    dataSchema: 'WaterReading',
  },
  'POST /api/v1/organizations/{organizationId}/trace-events': {
    statuses: ['201'],
    dataSchema: 'TraceEvent',
  },
  'GET /api/v1/organizations/{organizationId}/trace-events': {
    statuses: ['200'],
    dataSchema: 'TraceEvent',
    isArray: true,
  },
  'GET /api/v1/organizations/{organizationId}/trace-events/{eventId}': {
    statuses: ['200'],
    dataSchema: 'TraceEvent',
  },
  'POST /api/v1/organizations/{organizationId}/alerts': {
    statuses: ['201'],
    dataSchema: 'Alert',
  },
  'GET /api/v1/organizations/{organizationId}/alerts': {
    statuses: ['200'],
    dataSchema: 'Alert',
    isArray: true,
  },
  'GET /api/v1/organizations/{organizationId}/alerts/{alertId}': {
    statuses: ['200'],
    dataSchema: 'Alert',
  },
  'PATCH /api/v1/organizations/{organizationId}/alerts/{alertId}/status': {
    statuses: ['200'],
    dataSchema: 'Alert',
  },
};

const PUBLIC_API_OPS = new Set([
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
]);

const PROBE_PATHS = new Set(['/', '/health', '/ready']);

function buildSuccessResponseSchema(spec: SuccessResponseSpec): Record<string, unknown> {
  if (spec.directSchema) {
    return { $ref: `#/components/schemas/${spec.directSchema}` };
  }

  const dataProp = spec.isArray
    ? { type: 'array', items: { $ref: `#/components/schemas/${spec.dataSchema}` } }
    : { $ref: `#/components/schemas/${spec.dataSchema}` };

  const properties: Record<string, unknown> = {
    success: { type: 'boolean', enum: [true] },
    data: dataProp,
    timestamp: { type: 'string', format: 'date-time' },
  };

  if (spec.isArray) {
    properties.meta = { $ref: '#/components/schemas/PaginationMeta' };
  }

  return {
    type: 'object',
    required: spec.isArray
      ? ['success', 'data', 'meta', 'timestamp']
      : ['success', 'data', 'timestamp'],
    properties,
  };
}

function getApplicableErrorStatuses(opKey: string, pathKey: string, method: string): string[] {
  if (PROBE_PATHS.has(pathKey)) {
    return pathKey === '/ready' ? ['500', '503'] : ['500'];
  }

  const statuses = new Set<string>(['429', '500']);
  const isPublic = PUBLIC_API_OPS.has(opKey);
  if (!isPublic) {
    statuses.add('401');
  }
  if (pathKey.includes('{organizationId}')) {
    statuses.add('403');
  }
  if (pathKey.includes('{') || method === 'patch' || method === 'delete') {
    statuses.add('404');
  }
  if (OPERATION_REQUEST_SCHEMAS[opKey]) {
    statuses.add('400');
    statuses.add('413');
  }
  if (method === 'post' || method === 'patch' || method === 'delete') {
    if (
      opKey !== 'POST /api/v1/auth/login' &&
      opKey !== 'POST /api/v1/auth/refresh' &&
      opKey !== 'POST /api/v1/auth/logout'
    ) {
      statuses.add('409');
    }
  }
  return Array.from(statuses).sort();
}

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('AquaTrace API')
    .setDescription(
      'Multi-tenant water quality monitoring, trace events, alerting, and telemetry ingestion API. ' +
        'All list endpoints support `page` (>= 1) and `limit` (1..100) pagination.',
    )
    .setVersion('0.1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Provide a valid JWT access token obtained from /api/v1/auth/login.',
      },
      'bearer',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  document.components = document.components ?? {};
  document.components.schemas = document.components.schemas ?? {};

  for (const [name, schema] of Object.entries(SHARED_ZOD_SCHEMAS)) {
    const jsonSchema = zodToJsonSchema(schema, {
      target: 'openApi3',
      $refStrategy: 'none',
    }) as Record<string, unknown>;
    delete jsonSchema.$schema;
    document.components.schemas[name] = jsonSchema as NonNullable<
      OpenAPIObject['components']
    >['schemas'] extends Record<string, infer V>
      ? V
      : never;
  }

  for (const [pathKey, pathItem] of Object.entries(document.paths ?? {})) {
    const record = pathItem as Record<string, Record<string, unknown> | undefined>;
    for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
      const operation = record[method];
      if (!operation) {
        continue;
      }

      const opKey = `${method.toUpperCase()} ${pathKey}`;
      const schemaName = OPERATION_REQUEST_SCHEMAS[opKey];
      if (schemaName) {
        operation.requestBody = {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: `#/components/schemas/${schemaName}` },
            },
          },
        };
      }

      const responses = (operation.responses ?? {}) as Record<
        string,
        { description?: string; content?: unknown } | undefined
      >;

      const successSpec = OPERATION_SUCCESS_RESPONSES[opKey];
      if (successSpec) {
        const successSchema = buildSuccessResponseSchema(successSpec);
        for (const successCode of successSpec.statuses) {
          const existingSuccess = responses[successCode];
          responses[successCode] = {
            description:
              existingSuccess?.description ||
              (successCode === '200' &&
              opKey === 'POST /api/v1/organizations/{organizationId}/readings'
                ? 'Idempotent replay of existing reading'
                : 'Successful response'),
            content: {
              'application/json': {
                schema: successSchema,
              },
            },
          };
        }
      }

      for (const status of getApplicableErrorStatuses(opKey, pathKey, method)) {
        const existing = responses[status];
        if (!existing || !existing.content) {
          responses[status] = {
            description: existing?.description ?? `HTTP ${status} error response`,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorResponse' },
              },
            },
          };
        }
      }
      operation.responses = responses;
    }
  }

  return document;
}

export function setupOpenApi(app: INestApplication): void {
  const document = createOpenApiDocument(app);
  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: 'docs-json',
    swaggerOptions: {
      persistAuthorization: false,
    },
  });
}
