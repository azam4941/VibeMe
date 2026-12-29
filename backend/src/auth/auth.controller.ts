import { Controller, Post, Body, Ip, Headers, Logger } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  SendOtpDto,
  VerifyOtpDto,
  SendEmailOtpDto,
  VerifyEmailOtpDto,
  VerifyFirebaseDto,
  VerifyGoogleDto,
  PasswordLoginDto,
  SetPasswordDto,
} from '../common/dto';

/**
 * The client's address, only when it really is the client's. Behind a proxy that main.ts was not told to trust, req.ip is
 * the proxy, and a per-address limit would then be shared by everyone: in that case there is no address.
 */
function clientAddress(ip: string, forwardedFor?: string): string | undefined {
  if (Number(process.env.TRUST_PROXY_HOPS) > 0 || !forwardedFor) return ip;
  if (!proxyReported) {
    proxyReported = true;
    // Only the count is logged, never an address. It is what TRUST_PROXY_HOPS has to be set to.
    new Logger('ClientAddress').warn(
      `TRUST_PROXY_HOPS is not set, so per-address limits are off. X-Forwarded-For has ${forwardedFor.split(',').length} entries.`,
    );
  }
  return undefined;
}
let proxyReported = false;

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('send-otp')
  // @Throttle({ default: { ttl: 60000, limit: 3 } })
  async sendOtp(@Body() dto: SendOtpDto, @Ip() ip: string, @Headers('x-forwarded-for') forwardedFor?: string) {
    return this.authService.sendOtp(dto.phoneNumber, clientAddress(ip, forwardedFor));
  }

  @Post('verify-otp')
  // @Throttle({ default: { ttl: 60000, limit: 10 } })
  async verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto.phoneNumber, dto.otp);
  }

  @Post('email-otp/send')
  async sendEmailOtp(@Body() dto: SendEmailOtpDto, @Ip() ip: string, @Headers('x-forwarded-for') forwardedFor?: string) {
    return this.authService.sendEmailOtp(dto.email, clientAddress(ip, forwardedFor));
  }

  @Post('email-otp/verify')
  async verifyEmailOtp(@Body() dto: VerifyEmailOtpDto) {
    return this.authService.verifyEmailOtp(dto.email, dto.otp);
  }

  /** Sign in with a phone number or e-mail address and the password. */
  @Post('login')
  async login(@Body() dto: PasswordLoginDto, @Ip() ip: string, @Headers('x-forwarded-for') forwardedFor?: string) {
    return this.authService.passwordLogin(dto.identifier, dto.password, clientAddress(ip, forwardedFor));
  }

  /** Create or replace the password, right after a sign-in code proved who is asking. */
  @Post('password')
  async setPassword(@Body() dto: SetPasswordDto) {
    return this.authService.setPassword(dto.passwordToken, dto.password, dto.confirmPassword);
  }

  @Post('verify-firebase')
  async verifyFirebase(@Body() dto: VerifyFirebaseDto) {
    return this.authService.verifyFirebaseOtp(dto.idToken);
  }

  /** Sign in (or sign up) with Google. Body: the Firebase ID token the app got after Google sign-in. */
  @Post('verify-google')
  async verifyGoogle(@Body() dto: VerifyGoogleDto) {
    return this.authService.verifyGoogleLogin(dto.idToken);
  }
}
