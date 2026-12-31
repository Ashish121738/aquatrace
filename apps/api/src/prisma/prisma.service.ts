import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaClient } from '@aquatrace/db';
import { APP_ENV } from '../config/env.module';
import type { AppEnv } from '../config/env.schema';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private inFlightHealthCheck?: Promise<boolean>;
  private disconnectPromise?: Promise<void>;

  constructor(
    @Optional() @Inject(APP_ENV) private readonly env?: Pick<AppEnv, 'DB_READINESS_TIMEOUT_MS'>,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.disconnectPromise) {
      this.disconnectPromise = this.$disconnect().catch(() => undefined);
    }
    await this.disconnectPromise;
  }

  async isHealthy(): Promise<boolean> {
    if (this.inFlightHealthCheck) {
      return this.inFlightHealthCheck;
    }

    const rawTimeout = this.env?.DB_READINESS_TIMEOUT_MS ?? 2000;
    const timeoutMs = Math.max(100, Math.min(10000, Math.trunc(rawTimeout)));

    const runCheck = async (): Promise<boolean> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Database readiness check timed out'));
          }, timeoutMs);
        });

        const dbProbe = this.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeoutMs}`);
            await tx.$queryRaw`SELECT 1`;
          },
          { maxWait: timeoutMs, timeout: timeoutMs },
        );

        await Promise.race([dbProbe, timeoutPromise]);
        return true;
      } catch {
        return false;
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        this.inFlightHealthCheck = undefined;
      }
    };

    this.inFlightHealthCheck = runCheck();
    return this.inFlightHealthCheck;
  }
}
