import { Injectable, BadRequestException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { UserDoc } from '../users/user.model';
import axios from 'axios';
import * as twilio from 'twilio';
import * as admin from 'firebase-admin';
import * as path from 'path';

// Initialize Firebase Admin
if (!admin.apps.length) {
  try {
    let serviceAccount: any;

    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } else {
      try {
        const serviceAccountPath = path.resolve(__dirname, '..', '..', 'src', 'config', 'firebase-service-account.json');
        serviceAccount = require(serviceAccountPath);
      } catch (e) {
        // Fallback: Embed JSON directly if file/env var missing (useful for first-time Render deploy)
        serviceAccount = {
          "type": "service_account",
          "project_id": "vibeme-bce95",
          "private_key_id": "c5a555c5135eda60c313fe87fe1b9c890e3f4271",
          "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCky6OG2ZmutH6x\ns3IBJ1swP5RvCu6U0ubY9CPPOiuI5z/MJZQySYG7LVJQx2JuxKMW100TsPssyGfK\nCojwNNN6gr6DuuwVtDYl0C35dGSVPKIswq01B+V5/885Ip8k+bPJmUZUjR3jLR09\nTz43EGjcWDv3ME7ThjXbDEFhd6LeTX99vVH+K/bF6ryhcnzvBzLb0wEakeRckMHm\n8/WTc42lMDr2r/BheCj6gzTW55ldL+CNuoiiISmsr/gBxNVX0inFVs9ooKNJgMyd\nijC5Vennssj2sAZpt9Gkq/ea9KJPiGz0lBdvVvgIRu14cifErtkZGJUeR4j8/qN4\nnhn5hwQ5AgMBAAECggEAESNzi4n0W3C+j10N8XRGHcey+HRu2Q/w/aWwVrQiRG/m\nWOUcmzk9UnnVany97i6plm3IQJDCoobqEl9TnAWma8KOrTUCqgQusHKM4XlbH5Ep\nfZW2fUInua8ivjqtSeNlMQVthMwTTGXL+W0VF5VvjmDnxZ6iyAlYbwJAh3IxgERs\nwDu90hyj1BRmp7eEZWxJ7c2tX9Hf/vAFUIh63sMI+f+e0RwjYDVAvqTsDktVkvoN\nwptLvIkxfonUWxHZFiHZ+K+enfkWC99D0rZ9oCKDyXAuZVhOYT011oyVCNp6KJCg\nlSpb+OY1/DDCVUZGzGyJzzf4P3MxtAQsrO0upB8d7QKBgQDZVm+s7VpYyF2SM4BB\nYPGP/1CVewWLXAg8lBndN1x9FwCjzQZvdcOzf+g1n6JHh2cP+ZvN8fsHvvxJ7pUI\nJVSl3LHkgOuxaN7CD4qNTgRVbTMl7y+IqVDorjPOx6vz+x0LTetmf3LHBbLsQyUy\nhvmeGaa4JfKk3nd3q/QjohgN7QKBgQDCHG4RBNHh3ztZ4dc5AzfP36av9sDaqp0w\nKd9KnYrE1UPB/cjF282DY7ADf78+nIdZGnhkGYRXZ8TxW7K65ZahMd+fOjzHsveO\n45YQJqAclEQXchvLK6knVx1KBX3sAt2nA3Gh4AslRFFfTeX5lMJu9kA4Kzyv8L80\nGLDaHPYl/QKBgDo8oBYNT81Ee1ZGuJJMQM5eEqDLYzPxiD97S+bsA7t9I23A7X2G\nZ9c8aeOcj+Zs0OAF+YrY0XRE5+ODq6mQHzuGhKB/LyjNugr0ESNGCYE+jpsWmX0c\nKZL/wuAgvuHUova5fV9svTu5OjV21IvSgSatJvBnMrqc5hRKHlRCBgINAoGAH9G3\nPTT0DrmgKgi6Vg8v+/Rmh5vEW1Pydm22u619jOyEse0fF0gDtVEHDlvHhsTz7uhG\n6enA5u8Mup/UeYyfF4dsZ9aNFhNBP3wRIk6immy3iLxcz/41OUyvcW3bCXAi03je\nDLIEQbSkPiIv26zF/piBSHPV++VUAn81pltvAiUCgYB8R3Q4VclKMtGB3RMrepHG\nXB/InukXSyZuxM+tKzrdu0iyGFJoIUFu5MUdGu8liZcKInLvjaMKCwte/rnaJl0W\nYgRZq6F+7mjzTKSSarbm8wsXpEFW5+p58RUJJDUcGcbHd6NJeP9P7uXTkxf57W5f\n6vyTDIhnzpbP6DQVzfL7kA==\n-----END PRIVATE KEY-----\n",
          "client_email": "firebase-adminsdk-fbsvc@vibeme-bce95.iam.gserviceaccount.com"
        };
      }
    }

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    console.log('✅ Firebase Admin initialized successfully');
  } catch (error) {
    console.error('Failed to load Firebase service account key:', error.message);
  }
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // In-memory OTP store (use Redis in production)
  private otpStore = new Map<string, { otp: string; expiresAt: number; attempts: number }>();

  // Rate-limit OTP sends per phone: max 5 per 10 minutes
  private otpSendLog = new Map<string, number[]>();

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  /**
   * The fallback OTP (shown in the API response and written to the log when no SMS provider works) lets anyone log
   * in as any phone number. It is a development aid only, so it is OFF unless ALLOW_DEV_OTP=true is set explicitly.
   */
  private get devOtpAllowed(): boolean {
    return process.env.ALLOW_DEV_OTP === 'true';
  }

  /**
   * Last step of every login method: bring back paused/deleted accounts, refuse suspended ones, record the
   * activity and issue the app's own JWT.
   */
  private async completeLogin(user: UserDoc, isNewUser: boolean): Promise<{ token: string; user: any; isNewUser: boolean }> {
    if (user.accountStatus === 'deleted' || user.accountStatus === 'paused') {
      const wasDeleted = user.accountStatus === 'deleted';
      user = await this.usersService.update(user._id.toString(), {
        accountStatus: 'active',
        deletedAt: null,
        pausedAt: null,
      } as any);
      if (wasDeleted) {
        isNewUser = true;
      }
    }

    if (user.isBlocked) {
      throw new UnauthorizedException('Your account has been suspended. Contact support.');
    }

    const userId = user._id.toString();
    const payload = {
      userId,
      phoneNumber: user.phoneNumber,
      isAdmin: user.isAdmin,
      isVerified: user.isVerified,
    };

    // Recording "last active" is bookkeeping: it must not make the person wait for a database round trip.
    this.usersService
      .updateLastActive(userId)
      .catch((e) => this.logger.warn(`Could not record last activity for ${userId}: ${e?.message || e}`));

    // The token and the photo gallery do not depend on each other, so they are prepared at the same time.
    const [token, fullUser] = await Promise.all([this.jwtService.signAsync(payload), this.usersService.withPhotos(user)]);

    return { token, user: fullUser, isNewUser };
  }

  // ───── Google sign-in ─────

  /**
   * Sign in / sign up with Google. The app signs in with Google through Firebase Authentication and sends us the
   * Firebase ID token; we verify it with the Admin SDK. Only tokens that really came from Google sign-in with a
   * verified e-mail address are accepted (a phone-auth token, or an e-mail/password account that never proved it owns
   * the address, is refused), because the e-mail address is what identifies the account.
   */
  async verifyGoogleLogin(idToken: string): Promise<{ token: string; user: any; isNewUser: boolean }> {
    let decoded: admin.auth.DecodedIdToken;
    try {
      decoded = await admin.auth().verifyIdToken(idToken);
    } catch (error) {
      this.logger.warn(`Google sign-in rejected: ${error?.code || error?.message}`);
      throw new UnauthorizedException('Google sign-in failed. Please try again.');
    }

    if (decoded.firebase?.sign_in_provider !== 'google.com') {
      throw new UnauthorizedException('Please sign in with Google.');
    }
    const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    if (!email || decoded.email_verified !== true) {
      throw new UnauthorizedException('Your Google account does not have a verified e-mail address.');
    }

    let user = await this.usersService.findByEmail(email);
    let isNewUser = false;
    if (!user) {
      // Pre-fill the name from the Google profile; the user reviews it while setting up the profile.
      const googleName = typeof decoded.name === 'string' ? decoded.name.trim().slice(0, 50) : '';
      user = await this.usersService.create({ email, name: googleName.length >= 2 ? googleName : 'New User' });
      isNewUser = true;
    }
    return this.completeLogin(user, isNewUser);
  }

  // ───── Phone sign-in ─────

  async verifyFirebaseOtp(idToken: string): Promise<{ token: string; user: any; isNewUser: boolean }> {
    try {
      const decodedToken = await admin.auth().verifyIdToken(idToken);
      let phoneNumber = decodedToken.phone_number;

      if (!phoneNumber) {
        throw new UnauthorizedException('Firebase token does not contain a phone number.');
      }

      // Strip +91 since local user database stores it without country code
      if (phoneNumber.startsWith('+91')) {
        phoneNumber = phoneNumber.slice(3);
      }

      // Find or create user
      let user = await this.usersService.findByPhone(phoneNumber);
      let isNewUser = false;

      if (!user) {
        user = await this.usersService.create({ phoneNumber, name: 'New User' });
        isNewUser = true;
      }
      return await this.completeLogin(user, isNewUser);
    } catch (error) {
      console.error('Firebase Verify Error:', error.message);
      throw new UnauthorizedException('Invalid Firebase Token: ' + error.message);
    }
  }

  async sendOtp(phoneNumber: string): Promise<{ message: string; otp?: string }> {
    // Rate-limit check
    this.enforceOtpRateLimit(phoneNumber);

    const twilioSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioAuth = process.env.TWILIO_AUTH_TOKEN;
    const twilioPhone = process.env.TWILIO_PHONE_NUMBER;
    const hasTwilio = !!(twilioSid && twilioAuth && twilioPhone);
    const fast2smsKey = process.env.FAST2SMS_API_KEY;
    const hasFast2sms = !!(fast2smsKey && fast2smsKey !== 'your_fast2sms_api_key_here');

    // No way to deliver an SMS and no explicit development override: refuse, never hand the code to the caller.
    if (!hasTwilio && !hasFast2sms && !this.devOtpAllowed) {
      throw new ServiceUnavailableException('Phone OTP login is not available right now. Please sign in with Google.');
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    this.otpStore.set(phoneNumber, {
      otp,
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
      attempts: 0,
    });

    // Track send time for rate limiting
    const sends = this.otpSendLog.get(phoneNumber) || [];
    sends.push(Date.now());
    this.otpSendLog.set(phoneNumber, sends.filter(t => t > Date.now() - 600_000));

    // Send via Twilio if configured
    if (hasTwilio) {
      try {
        const client = twilio(twilioSid, twilioAuth);
        // Ensure phone number starts with country code, default to India +91 if missing
        const formattedPhone = phoneNumber.startsWith('+') ? phoneNumber : `+91${phoneNumber}`;

        await client.messages.create({
          body: `Your VibeMe Login OTP is: ${otp}. Do not share this with anyone!`,
          from: twilioPhone,
          to: formattedPhone
        });
        console.log(`📱 Real SMS Sent to ${formattedPhone} via Twilio`);
        return { message: 'OTP sent successfully via SMS' };
      } catch (err) {
        console.error('⚠️  Twilio SMS failed:', err.message);
        if (!this.devOtpAllowed) {
          this.otpStore.delete(phoneNumber);
          throw new ServiceUnavailableException('Could not send the OTP SMS right now. Please try again, or sign in with Google.');
        }
        // Development only: hand the OTP back so a developer can still log in.
        console.log(`📱 FALLBACK OTP for ${phoneNumber}: ${otp}`);
        return {
          message: 'SMS unavailable (Twilio error). OTP shown for testing.',
          otp,
        };
      }
    }

    // Send via Fast2SMS if API key is present
    if (hasFast2sms) {
      try {
        await axios.post('https://www.fast2sms.com/dev/bulkV2', null, {
          headers: {
            authorization: fast2smsKey,
          },
          params: {
            variables_values: otp,
            route: 'otp',
            numbers: phoneNumber,
          }
        });
        console.log(`📱 Real SMS Sent to ${phoneNumber} via Fast2SMS`);
        return { message: 'OTP sent successfully via SMS' };
      } catch (err) {
        console.error('Failed to send SMS via Fast2SMS:', err.response?.data || err.message);
        this.otpStore.delete(phoneNumber);
        throw new BadRequestException('Fast2SMS Error: You need to approve an OTP Template in your Fast2SMS Dashboard first.');
      }
    }

    // Development only (ALLOW_DEV_OTP=true and no SMS provider): log the OTP and return it.
    console.log(`📱 DEVELOPMENT OTP for ${phoneNumber}: ${otp}`);
    return {
      message: 'OTP logged to console (development mode)',
      otp,
    };
  }

  async verifyOtp(phoneNumber: string, otp: string): Promise<{ token: string; user: any; isNewUser: boolean }> {
    const stored = this.otpStore.get(phoneNumber);

    if (!stored) {
      throw new UnauthorizedException('No OTP requested for this number. Send OTP first.');
    }

    // Max 5 wrong attempts, then invalidate
    if (stored.attempts >= 5) {
      this.otpStore.delete(phoneNumber);
      throw new UnauthorizedException('Too many wrong attempts. Request a new OTP.');
    }

    if (Date.now() > stored.expiresAt) {
      this.otpStore.delete(phoneNumber);
      throw new UnauthorizedException('OTP expired. Request a new one.');
    }

    if (stored.otp !== otp) {
      stored.attempts++;
      throw new UnauthorizedException(`Invalid OTP. ${5 - stored.attempts} attempts remaining.`);
    }

    // OTP valid — clean up
    this.otpStore.delete(phoneNumber);

    // Find or create user
    let user = await this.usersService.findByPhone(phoneNumber);
    let isNewUser = false;

    if (!user) {
      user = await this.usersService.create({ phoneNumber, name: 'New User' });
      isNewUser = true;
    }
    return this.completeLogin(user, isNewUser);
  }

  private enforceOtpRateLimit(phoneNumber: string): void {
    const sends = this.otpSendLog.get(phoneNumber) || [];
    const recentSends = sends.filter(t => t > Date.now() - 600_000); // last 10 minutes
    if (recentSends.length >= 5) {
      throw new BadRequestException('Too many OTP requests. Try again in 10 minutes.');
    }
  }
}
