import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../users/user.schema';
import { UsersService } from '../users/users.service';
import { Swipe, SwipeDocument } from '../matching/match.schema';
import { isProfileComplete, MIN_AGE, MAX_AGE } from '../common/dating.constants';

export interface DeckFilters {
  minAge?: number;
  maxAge?: number;
  city?: string;
  lookingFor?: string;
  interests?: string[];
  limit?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class DiscoveryService {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Swipe.name) private swipeModel: Model<SwipeDocument>,
    private usersService: UsersService,
  ) {}

  /**
   * The next batch of people for `viewerId` to swipe on.
   * Everyone returned is: an active, unblocked adult with a complete profile; of a gender the viewer is
   * interested in, who is in turn interested in the viewer's gender; not previously liked/passed; and
   * not blocked in either direction.
   */
  async getDeck(viewerId: string, filters: DeckFilters) {
    const viewer = await this.usersService.findById(viewerId);
    if (!isProfileComplete(viewer)) {
      throw new ForbiddenException('Complete your profile to start discovering people');
    }

    const swipedIds = await this.swipeModel.find({ from: viewer._id }).distinct('to');
    const blockedByViewer = viewer.blockedUsers.map(b => b.userId);

    const minAge = clamp(filters.minAge ?? MIN_AGE, MIN_AGE, MAX_AGE);
    const maxAge = clamp(filters.maxAge ?? MAX_AGE, minAge, MAX_AGE);
    const now = new Date();
    // age >= minAge  <=>  born on/before this date;  age <= maxAge  <=>  born on/after this date
    const latestDob = new Date(now.getFullYear() - minAge, now.getMonth(), now.getDate());
    const earliestDob = new Date(now.getFullYear() - maxAge - 1, now.getMonth(), now.getDate() + 1);

    const query: any = {
      _id: { $nin: [viewer._id, ...swipedIds, ...blockedByViewer] },
      accountStatus: 'active',
      isBlocked: { $ne: true },
      gender: { $in: viewer.interestedIn },
      interestedIn: viewer.gender,
      dateOfBirth: { $gte: earliestDob, $lte: latestDob },
      profilePhoto: { $exists: true, $ne: '' },
      'blockedUsers.userId': { $ne: viewer._id },
    };

    if (filters.city?.trim()) {
      query.location = { $regex: escapeRegex(filters.city.trim()), $options: 'i' };
    }
    if (filters.lookingFor) query.lookingFor = filters.lookingFor;
    if (filters.interests?.length) query.interests = { $in: filters.interests };

    const limit = clamp(filters.limit || 15, 1, 50);
    const users = await this.userModel
      .find(query)
      .sort({ lastActiveAt: -1, _id: 1 })
      .limit(limit)
      .exec();

    return { users: users.map(u => this.usersService.toCard(u)) };
  }
}
