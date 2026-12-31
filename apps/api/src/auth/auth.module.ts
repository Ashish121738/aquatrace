import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RefreshTokenCleanupService } from './refresh-token-cleanup.service';

@Module({
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenCleanupService],
  exports: [AuthService, RefreshTokenCleanupService],
})
export class AuthModule {}
