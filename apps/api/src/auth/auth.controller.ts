import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  type ApiSuccessResponse,
  type AuthSessionResponse,
  type LoginInput,
  LoginSchema,
  type LogoutRequest,
  LogoutRequestSchema,
  type RefreshTokenRequest,
  RefreshTokenRequestSchema,
  type RegisterInput,
  RegisterSchema,
  type User,
} from '@aquatrace/types';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../common/types/auth-request';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('register')
  @Header('Cache-Control', 'no-store')
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) body: RegisterInput,
  ): Promise<ApiSuccessResponse<AuthSessionResponse>> {
    const data = await this.authService.register(body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: LoginInput,
  ): Promise<ApiSuccessResponse<AuthSessionResponse>> {
    const data = await this.authService.login(body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Body(new ZodValidationPipe(RefreshTokenRequestSchema)) body: RefreshTokenRequest,
  ): Promise<ApiSuccessResponse<AuthSessionResponse>> {
    const data = await this.authService.refresh(body.refreshToken);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async logout(
    @Body(new ZodValidationPipe(LogoutRequestSchema)) body: LogoutRequest,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ApiSuccessResponse<{ loggedOut: true }>> {
    const data = await this.authService.logout(body.refreshToken, user.userId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('me')
  async me(@CurrentUser() user: AuthenticatedUser): Promise<ApiSuccessResponse<User>> {
    const data = await this.authService.getMe(user.userId);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }
}
