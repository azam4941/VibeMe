import { Controller, Post, Body, Ip } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { SendOtpDto, VerifyOtpDto, VerifyFirebaseDto, VerifyGoogleDto } from '../common/dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('send-otp')
  // @Throttle({ default: { ttl: 60000, limit: 3 } })
  async sendOtp(@Body() dto: SendOtpDto, @Ip() ip: string) {
    return this.authService.sendOtp(dto.phoneNumber, ip);
  }

  @Post('verify-otp')
  // @Throttle({ default: { ttl: 60000, limit: 10 } })
  async verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto.phoneNumber, dto.otp);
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
