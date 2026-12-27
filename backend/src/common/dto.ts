import { IsString, IsOptional, IsArray, IsEnum, IsIn, IsDateString, IsNumber, Min, Max, MaxLength, MinLength, ArrayMaxSize, ArrayUnique, Matches, IsEmail } from 'class-validator';
import { GENDERS, RELATIONSHIP_GOALS, MAX_PHOTOS } from './dating.constants';
import { SUBSCRIPTION_PLAN_IDS } from './subscription.constants';

// ───── Auth DTOs ─────

export class SendOtpDto {
  @IsString()
  @MinLength(10)
  @MaxLength(15)
  phoneNumber: string;
}

export class VerifyOtpDto {
  @IsString()
  @MinLength(10)
  @MaxLength(15)
  phoneNumber: string;

  @IsString()
  @MinLength(6)
  @MaxLength(6)
  otp: string;
}

export class SendEmailOtpDto {
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class VerifyEmailOtpDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Matches(/^\d{6}$/)
  otp: string;
}

export class PasswordLoginDto {
  /** A phone number or an e-mail address. */
  @IsString()
  @MinLength(5)
  @MaxLength(254)
  identifier: string;

  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password: string;
}

export class SetPasswordDto {
  /** Given to the app when a sign-in code was checked. */
  @IsString()
  @MaxLength(2048)
  passwordToken: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  @MaxLength(72, { message: 'Password must be at most 72 characters' })
  password: string;

  @IsString()
  @MaxLength(72)
  confirmPassword: string;
}

export class VerifyFirebaseDto {
  @IsString()
  idToken: string;
}

/** Firebase ID token obtained after the user signed in with Google in the app. */
export class VerifyGoogleDto {
  @IsString()
  @MaxLength(8192)
  idToken: string;
}

// ───── User / Profile DTOs ─────

/** Photos may be small data-URLs (uploaded from the device), absolute URLs, or app-relative paths. */
const PHOTO_PATTERN = /^(data:image\/(jpeg|png|webp);base64,|https?:\/\/|\/)/;

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(10)
  interests?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

  @IsOptional()
  @IsString()
  @IsIn(GENDERS as unknown as string[])
  gender?: string;

  /** ISO date, e.g. "1998-04-23". The service enforces 18+. */
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(3)
  @IsIn(GENDERS as unknown as string[], { each: true })
  interestedIn?: string[];

  @IsOptional()
  @IsString()
  @IsIn(['', ...(RELATIONSHIP_GOALS as unknown as string[])])
  lookingFor?: string;

  /** Ordered gallery; photos[0] becomes the primary profile photo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PHOTOS)
  @IsString({ each: true })
  @MaxLength(400000, { each: true })
  @Matches(PHOTO_PATTERN, { each: true, message: 'each photo must be a jpeg/png/webp data URL, an http(s) URL or an app path' })
  photos?: string[];

  @IsOptional()
  @IsString()
  @IsEnum(['online', 'busy', 'offline'])
  currentStatus?: string;
}

// ───── Location ─────

/** The phone's approximate position. The server rounds it (about 1 km) before storing and never echoes it back. */
export class UpdateLocationDto {
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude: number;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude: number;
}

// ───── Discovery DTOs ─────

export class DiscoverQueryDto {
  @IsOptional()
  @IsString()
  interests?: string; // comma-separated

  @IsOptional()
  @IsString()
  minAge?: string;

  @IsOptional()
  @IsString()
  maxAge?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @IsIn(['', ...(RELATIONSHIP_GOALS as unknown as string[])])
  lookingFor?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}

// ───── Matching DTOs ─────

export class SwipeDto {
  @IsString()
  userId: string;

  @IsString()
  @IsIn(['like', 'pass'])
  action: 'like' | 'pass';
}

// ───── Chat DTOs ─────

export class CreateRoomDto {
  @IsString()
  userId: string;
}

export class SendMessageDto {
  @IsString()
  roomId: string;

  @IsString()
  receiverId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content: string;
}

// ───── Subscription DTOs ─────

export class CreateSubscriptionOrderDto {
  @IsString()
  @IsIn(SUBSCRIPTION_PLAN_IDS)
  planId: string;
}

export class VerifySubscriptionPaymentDto {
  @IsString()
  @MaxLength(100)
  razorpayOrderId: string;

  @IsString()
  @MaxLength(100)
  razorpayPaymentId: string;

  @IsString()
  @MaxLength(200)
  razorpaySignature: string;
}

// ───── Report / Safety DTOs ─────

export class ReportUserDto {
  @IsString()
  reportedUserId: string;

  @IsString()
  @IsEnum(['harassment', 'spam', 'fake_profile', 'inappropriate_content', 'scam', 'underage', 'other'])
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}

export class BlockUserDto {
  @IsString()
  userId: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class AdminUpdateReportDto {
  @IsString()
  @IsEnum(['pending', 'reviewed', 'resolved', 'dismissed'])
  status: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  adminNote?: string;
}
