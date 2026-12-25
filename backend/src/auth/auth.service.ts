import { Injectable, BadRequestException, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { UserDoc } from '../users/user.model';
import { MsGateService, toE164, toStoredPhone } from '../msgate/msgate.service';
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

  // Texts actually sent per phone (timestamps only, never a code): max 5 per 10 minutes. MsGate enforces its own
  // cooldown and per-person limits on top of this.
  private otpSendLog = new Map<string, number[]>();

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private msgate: MsGateService,
  ) {}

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
    const result = await this.completeLogin(user, isNewUser);

    // One e-mail per successful Google login, sent only after the login really succeeded (completeLogin did not throw,
    // so a suspended account gets none): the welcome when the account was just created, otherwise "you have signed in".
    // A deleted account that is brought back is a login, not a sign-up (`isNewUser` in the result is also true then, so
    // the local flag is used here). Google is the only login that has an e-mail address: phone logins get no e-mail.
    // In the background: a MsGate problem must never break or slow down the login.
    const mailUser = { id: user._id.toString(), email, name: user.name !== 'New User' ? user.name : undefined };
    if (isNewUser) this.msgate.welcome(mailUser);
    else this.msgate.loginNotice(mailUser);
    return result;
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

  /**
   * Phone sign-in, step 1: MsGate makes a code and texts it. This server never sees or stores the code.
   * `clientIp` lets MsGate rate-limit per person as well as per phone number.
   */
  async sendOtp(phoneNumber: string, clientIp?: string): Promise<{ message: string }> {
    const phone = toE164(phoneNumber);
    this.enforceOtpRateLimit(phone);

    await this.msgate.sendOtp(phone, clientIp);

    // Count only texts that were really queued, so a MsGate outage does not lock people out.
    const now = Date.now();
    const sends = (this.otpSendLog.get(phone) || []).filter((t) => t > now - 600_000);
    sends.push(now);
    this.otpSendLog.set(phone, sends);

    return { message: 'OTP sent successfully via SMS' };
  }

  /** Phone sign-in, step 2: MsGate checks the code. We log the person in as the number MsGate verified. */
  async verifyOtp(phoneNumber: string, otp: string): Promise<{ token: string; user: any; isNewUser: boolean }> {
    const verifiedPhone = await this.msgate.verifyOtp(toE164(phoneNumber), otp);
    const storedPhone = toStoredPhone(verifiedPhone);

    // Find or create user
    let user = await this.usersService.findByPhone(storedPhone);
    let isNewUser = false;

    if (!user) {
      user = await this.usersService.create({ phoneNumber: storedPhone, name: 'New User' });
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
