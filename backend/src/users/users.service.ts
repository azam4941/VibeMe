import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from './user.schema';
import { calculateAge, MIN_AGE, MAX_AGE } from '../common/dating.constants';

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private userModel: Model<UserDocument>) {}

  // ───── Core CRUD ─────

  async findByPhone(phoneNumber: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ phoneNumber });
  }

  async findById(id: string): Promise<UserDocument> {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid user ID');
    const user = await this.userModel.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async create(data: Partial<User>): Promise<UserDocument> {
    return this.userModel.create(data);
  }

  async update(id: string, data: Partial<User>): Promise<UserDocument> {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid user ID');
    const user = await this.userModel.findByIdAndUpdate(id, data, { new: true, runValidators: true });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async updateLastActive(id: string): Promise<void> {
    await this.userModel.findByIdAndUpdate(id, { lastActiveAt: new Date() });
  }

  // ───── Profile ─────

  async updateProfile(id: string, updates: Record<string, any>): Promise<UserDocument> {
    // Only allow safe fields
    const allowed: Record<string, any> = {};
    const safeFields = ['name', 'bio', 'interests', 'location', 'gender', 'interestedIn', 'lookingFor', 'currentStatus'];
    for (const key of safeFields) {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    }

    // Gender decides whether the account pays for access, so it is locked once chosen. Otherwise a man
    // whose subscription ran out could simply edit his profile to "woman" and use the app for free.
    if (updates.gender !== undefined) {
      const existing = await this.findById(id);
      if (existing.gender && existing.gender !== updates.gender) {
        throw new BadRequestException('Gender cannot be changed once it has been set. Contact support if it was a mistake.');
      }
    }

    // Age gate: this is an 18+ app, so a date of birth must make the user an adult.
    if (updates.dateOfBirth !== undefined) {
      const dob = new Date(updates.dateOfBirth);
      const age = calculateAge(dob);
      if (age === null || dob.getTime() > Date.now()) {
        throw new BadRequestException('Please enter a valid date of birth');
      }
      if (age < MIN_AGE) throw new BadRequestException(`You must be at least ${MIN_AGE} years old to use VibeMe`);
      if (age > MAX_AGE) throw new BadRequestException('Please enter a valid date of birth');
      allowed.dateOfBirth = dob;
    }

    // The gallery is the source of truth; the primary photo always mirrors its first entry.
    if (updates.photos !== undefined) {
      allowed.photos = updates.photos;
      allowed.profilePhoto = updates.photos[0] || '';
    }

    return this.update(id, allowed);
  }

  /**
   * Public-safe card for the discovery deck and match lists. Never exposes phone number or date of birth.
   * Only the primary photo is included to keep list responses small.
   */
  toCard(user: UserDocument): Record<string, any> {
    return {
      _id: user._id,
      name: user.name,
      age: calculateAge(user.dateOfBirth),
      gender: user.gender,
      location: user.location,
      bio: user.bio,
      interests: user.interests,
      lookingFor: user.lookingFor,
      profilePhoto: user.profilePhoto,
      photoCount: user.photos?.length || (user.profilePhoto ? 1 : 0),
      isVerified: user.isVerified,
      currentStatus: user.currentStatus,
      lastActiveAt: user.lastActiveAt,
    };
  }

  /** Full public profile (with the whole photo gallery) for the profile-detail screen. */
  getPublicProfile(user: UserDocument): Record<string, any> {
    return {
      ...this.toCard(user),
      photos: user.photos?.length ? user.photos : (user.profilePhoto ? [user.profilePhoto] : []),
    };
  }

  // ───── Safety: Block/Report ─────

  async blockUserByUser(blockerId: string, targetId: string, reason: string): Promise<UserDocument> {
    if (blockerId === targetId) throw new BadRequestException('Cannot block yourself');
    const blocker = await this.findById(blockerId);

    const alreadyBlocked = blocker.blockedUsers.some(
      b => b.userId.toString() === targetId,
    );
    if (alreadyBlocked) throw new BadRequestException('User already blocked');

    blocker.blockedUsers.push({
      userId: new Types.ObjectId(targetId),
      reason,
      blockedAt: new Date(),
    });
    return blocker.save();
  }

  async unblockUserByUser(blockerId: string, targetId: string): Promise<UserDocument> {
    const blocker = await this.findById(blockerId);
    blocker.blockedUsers = blocker.blockedUsers.filter(
      b => b.userId.toString() !== targetId,
    );
    return blocker.save();
  }

  async isBlockedByUser(userId: string, targetId: string): Promise<boolean> {
    const user = await this.findById(userId);
    return user.blockedUsers.some(b => b.userId.toString() === targetId);
  }

  async incrementReportCount(userId: string): Promise<void> {
    const user = await this.userModel.findByIdAndUpdate(
      userId,
      { $inc: { reportCount: 1 } },
      { new: true },
    );
    // Auto-block if reported ≥ 5 times
    if (user && user.reportCount >= 5 && !user.isBlocked) {
      user.isBlocked = true;
      user.blockReason = 'Auto-blocked: received 5+ reports';
      await user.save();
    }
  }

  // ───── Admin ─────

  async adminBlockUser(id: string, reason: string): Promise<UserDocument> {
    return this.update(id, { isBlocked: true, blockReason: reason } as any);
  }

  async adminUnblockUser(id: string): Promise<UserDocument> {
    return this.update(id, { isBlocked: false, blockReason: '', reportCount: 0 } as any);
  }

  async verifyUser(id: string): Promise<UserDocument> {
    return this.update(id, { isVerified: true, verificationStatus: 'verified' } as any);
  }

  async requestVerification(id: string, idPhotoUrl: string): Promise<UserDocument> {
    return this.update(id, { verificationStatus: 'pending', idPhotoUrl } as any);
  }

  async adminVerify(id: string, status: 'verified' | 'rejected'): Promise<UserDocument> {
    const isVerified = status === 'verified';
    return this.update(id, { isVerified, verificationStatus: status } as any);
  }

  async findAll(query: any = {}): Promise<UserDocument[]> {
    return this.userModel.find(query).sort({ createdAt: -1 }).exec();
  }

  async getStats(): Promise<any> {
    const [total, verified, blocked, online, subscribers] = await Promise.all([
      this.userModel.countDocuments(),
      this.userModel.countDocuments({ isVerified: true }),
      this.userModel.countDocuments({ isBlocked: true }),
      this.userModel.countDocuments({ currentStatus: 'online' }),
      this.userModel.countDocuments({ subscriptionExpiresAt: { $gt: new Date() } }),
    ]);
    return { total, verified, blocked, online, subscribers };
  }

  // ───── Account Pause / Delete ─────

  async pauseAccount(userId: string): Promise<UserDocument> {
    const user = await this.findById(userId);
    user.accountStatus = 'paused';
    user.pausedAt = new Date();
    user.currentStatus = 'offline';
    return user.save();
  }

  async resumeAccount(userId: string): Promise<UserDocument> {
    const user = await this.findById(userId);
    if (user.accountStatus !== 'paused') {
      throw new BadRequestException('Account is not paused');
    }
    user.accountStatus = 'active';
    user.pausedAt = undefined;
    return user.save();
  }

  async deleteAccount(userId: string): Promise<{ message: string }> {
    const user = await this.findById(userId);
    // Soft delete: anonymize personal data but keep the record
    user.accountStatus = 'deleted';
    user.deletedAt = new Date();
    user.name = 'Deleted User';
    user.bio = '';
    user.profilePhoto = '';
    user.photos = [];
    user.interests = [];
    user.location = '';
    user.gender = '';
    user.dateOfBirth = undefined;
    user.interestedIn = [];
    user.lookingFor = '';
    user.currentStatus = 'offline';
    await user.save();
    return { message: 'Account deleted successfully' };
  }

  async updateFcmToken(userId: string, token: string): Promise<void> {
    await this.userModel.findByIdAndUpdate(userId, { fcmToken: token });
  }
}
