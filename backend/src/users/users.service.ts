import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { User, UserDoc, PhotoDoc, USER_DEFAULTS } from './user.model';
import {
  COLLECTIONS,
  FirestoreService,
  FsAlreadyExistsError,
  FsCollection,
  hydrate,
  isValidId,
} from '../firestore/firestore.service';
import {
  calculateAge,
  GENDERS,
  MIN_AGE,
  MAX_AGE,
  MAX_PHOTOS,
  RELATIONSHIP_GOALS,
} from '../common/dating.constants';
import { LOCKED_NAME } from '../common/subscription.constants';
import { blurPhoto } from '../common/photo-blur';
import { roundCoord } from '../common/geo';

/** Shortest gap between two accepted location updates from the same person. */
const LOCATION_MIN_INTERVAL_MS = 5 * 60 * 1000;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

@Injectable()
export class UsersService {
  private users: FsCollection<User>;
  private photos: FsCollection<PhotoDoc>;

  constructor(private fs: FirestoreService) {
    this.users = fs.collection<User>(COLLECTIONS.users);
    this.photos = fs.collection<PhotoDoc>(COLLECTIONS.userPhotos);
  }

  // ───── Validation (what the old Mongoose schema enforced on every write) ─────

  private validate(d: Record<string, any>) {
    const bad = (msg: string) => {
      throw new BadRequestException(msg);
    };
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name.length < 2 || d.name.length > 50)) {
      bad('Name must be between 2 and 50 characters');
    }
    if (d.bio !== undefined && (typeof d.bio !== 'string' || d.bio.length > 500)) bad('Bio must be at most 500 characters');
    if (d.gender !== undefined && d.gender !== '' && !GENDERS.includes(d.gender)) bad('Invalid gender');
    if (d.interestedIn !== undefined && (!Array.isArray(d.interestedIn) || d.interestedIn.some((g) => !GENDERS.includes(g)))) {
      bad('Invalid interestedIn');
    }
    if (d.lookingFor !== undefined && d.lookingFor !== '' && !RELATIONSHIP_GOALS.includes(d.lookingFor)) bad('Invalid relationship goal');
    if (d.interests !== undefined && (!Array.isArray(d.interests) || d.interests.length > 10)) bad('Max 10 interests allowed');
    if (d.photos !== undefined && (!Array.isArray(d.photos) || d.photos.length > MAX_PHOTOS)) bad(`Max ${MAX_PHOTOS} photos allowed`);
    if (d.accountStatus !== undefined && !['active', 'paused', 'deleted'].includes(d.accountStatus)) bad('Invalid account status');
    if (d.currentStatus !== undefined && !['online', 'busy', 'offline'].includes(d.currentStatus)) bad('Invalid status');
    if (d.verificationStatus !== undefined && !['none', 'pending', 'verified', 'rejected'].includes(d.verificationStatus)) {
      bad('Invalid verification status');
    }
  }

  // ───── Core CRUD ─────

  async findByPhone(phoneNumber: string): Promise<UserDoc | null> {
    const [user] = await this.users.findWhere([['phoneNumber', '==', phoneNumber]], { limit: 1 });
    return user || null;
  }

  async findByEmail(email: string): Promise<UserDoc | null> {
    const [user] = await this.users.findWhere([['email', '==', email.trim().toLowerCase()]], { limit: 1 });
    return user || null;
  }

  // ───── Password (only the bcrypt hash is stored, in its own collection) ─────

  async getPasswordHash(userId: string): Promise<string | null> {
    const snap = await this.fs.db.collection(COLLECTIONS.userCredentials).doc(userId).get();
    return (snap.exists && (snap.data()?.passwordHash as string)) || null;
  }

  async setPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.fs.db.collection(COLLECTIONS.userCredentials).doc(userId).set({ passwordHash, updatedAt: new Date() });
  }

  async findById(id: string): Promise<UserDoc> {
    if (!isValidId(id)) throw new BadRequestException('Invalid user ID');
    const user = await this.users.get(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /** Several users in one round trip. Unknown ids are skipped. */
  async findManyByIds(ids: string[]): Promise<UserDoc[]> {
    return this.users.getMany(ids.filter(Boolean));
  }

  /**
   * Create a user. A phone number (or an e-mail address) can only belong to one user: its index document is
   * created in the same transaction as the user, and Firestore refuses to create it twice. If two requests race
   * for the same identity, the loser simply gets the user the winner created.
   */
  async create(data: Partial<User>): Promise<UserDoc> {
    const phone = data.phoneNumber || undefined;
    const email = data.email ? data.email.trim().toLowerCase() : undefined;
    if (!phone && !email) throw new BadRequestException('A phone number or an e-mail address is required');
    this.validate(data);

    const id = this.users.newId();
    const now = new Date();
    const body: Record<string, any> = { ...USER_DEFAULTS, lastActiveAt: now, ...data, createdAt: now, updatedAt: now };
    if (email) body.email = email;
    for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];

    const db = this.fs.db;
    const userRef = this.users.doc(id);
    const indexRefs = [
      phone && db.collection(COLLECTIONS.phoneIndex).doc(sha256(phone)),
      email && db.collection(COLLECTIONS.emailIndex).doc(sha256(email)),
    ].filter(Boolean) as FirebaseFirestore.DocumentReference[];
    try {
      await db.runTransaction(async (tx) => {
        for (const ref of indexRefs) if ((await tx.get(ref)).exists) throw new FsAlreadyExistsError(ref.path);
        for (const ref of indexRefs) tx.create(ref, { userId: id, createdAt: now });
        tx.create(userRef, body);
      });
    } catch (e) {
      if (e instanceof FsAlreadyExistsError) {
        const existing = (phone && (await this.findByPhone(phone))) || (email && (await this.findByEmail(email)));
        if (existing) return existing;
      }
      throw e;
    }
    return { ...body, _id: id } as UserDoc;
  }

  async update(id: string, data: Record<string, any>): Promise<UserDoc> {
    if (!isValidId(id)) throw new BadRequestException('Invalid user ID');
    this.validate(data);
    const user = await this.users.update(id, data);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async updateLastActive(id: string): Promise<void> {
    await this.users.patch(id, { lastActiveAt: new Date() });
  }

  // ───── Location (approximate, only used to put nearby people first) ─────

  /**
   * Saves the phone's approximate position, rounded to about 1 km. An update that follows another one within
   * LOCATION_MIN_INTERVAL_MS is ignored (returns false): it makes probing someone's position by faking many locations slow.
   */
  async setLocation(id: string, latitude: number, longitude: number): Promise<boolean> {
    const user = await this.findById(id);
    const last = user.geoUpdatedAt ? new Date(user.geoUpdatedAt).getTime() : 0;
    if (Date.now() - last < LOCATION_MIN_INTERVAL_MS) return false;
    await this.users.patch(id, { geoLat: roundCoord(latitude), geoLng: roundCoord(longitude), geoUpdatedAt: new Date() });
    return true;
  }

  /** Forgets the stored position, so the person is treated as "location unknown" (and sees profiles in the old order). */
  async clearLocation(id: string): Promise<void> {
    await this.findById(id);
    await this.users.patch(id, { geoLat: null, geoLng: null, geoUpdatedAt: null });
  }

  // ───── Photos ─────

  private photoDocId(userId: string, slot: number | 'id') {
    return `${userId}_${slot}`;
  }

  /** The user's full gallery, in order. */
  async getGallery(user: UserDoc): Promise<string[]> {
    const count = user.photoCount || 0;
    if (count > 0) {
      const docs = await this.photos.getMany(Array.from({ length: count }, (_, i) => this.photoDocId(user._id, i)));
      const ordered = docs.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.data);
      if (ordered.length) return ordered;
    }
    return user.profilePhoto ? [user.profilePhoto] : [];
  }

  /** The user as the client expects to see themselves: with the whole `photos` gallery attached. */
  async withPhotos(user: UserDoc): Promise<UserDoc> {
    return { ...user, photos: await this.getGallery(user) };
  }

  private async writeGallery(userId: string, photos: string[], previousCount: number) {
    const batch = this.fs.db.batch();
    photos.forEach((data, index) => {
      batch.set(this.photos.doc(this.photoDocId(userId, index)), { userId, index, data, updatedAt: new Date() });
    });
    for (let i = photos.length; i < Math.max(previousCount, 0); i++) {
      batch.delete(this.photos.doc(this.photoDocId(userId, i)));
    }
    await batch.commit();
  }

  // ───── Profile ─────

  async updateProfile(id: string, updates: Record<string, any>): Promise<UserDoc> {
    // Only allow safe fields
    const allowed: Record<string, any> = {};
    const safeFields = ['name', 'bio', 'interests', 'location', 'gender', 'interestedIn', 'lookingFor', 'currentStatus'];
    for (const key of safeFields) {
      if (updates[key] !== undefined) allowed[key] = updates[key];
    }

    const existing = await this.findById(id);

    // Gender decides whether the account pays for access, so it is locked once chosen. Otherwise a man
    // whose subscription ran out could simply edit his profile to "woman" and use the app for free.
    if (updates.gender !== undefined) {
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
      if (age < MIN_AGE) throw new BadRequestException(`You must be at least ${MIN_AGE} years old to use Vibloom`);
      if (age > MAX_AGE) throw new BadRequestException('Please enter a valid date of birth');
      allowed.dateOfBirth = dob;
    }

    // The gallery is the source of truth; the primary photo always mirrors its first entry.
    let newPhotos: string[] | undefined;
    if (updates.photos !== undefined) {
      this.validate({ photos: updates.photos });
      newPhotos = updates.photos;
      allowed.profilePhoto = newPhotos[0] || '';
      allowed.photoCount = newPhotos.length;
    }

    this.validate(allowed);
    if (newPhotos) await this.writeGallery(id, newPhotos, existing.photoCount || 0);

    const updated = await this.update(id, allowed);
    return this.withPhotos(updated);
  }

  /**
   * Public-safe card for the discovery deck and match lists. Never exposes phone number or date of birth.
   * Only the primary photo is included to keep list responses small.
   */
  toCard(user: UserDoc): Record<string, any> {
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
      photoCount: user.photoCount || (user.profilePhoto ? 1 : 0),
      isVerified: user.isVerified,
      // Demo profiles are not real people: the app must always say so.
      isSample: user.isDemoProfile === true,
      currentStatus: user.currentStatus,
      lastActiveAt: user.lastActiveAt,
    };
  }

  /** Full public profile (with the whole photo gallery) for the profile-detail screen. */
  async getPublicProfile(user: UserDoc): Promise<Record<string, any>> {
    return {
      ...this.toCard(user),
      photos: await this.getGallery(user),
    };
  }

  /**
   * What someone WITHOUT a subscription gets to see of another person: no name, only the age, and a blurred
   * low-resolution photo made on the server (the real photo is never sent). Everything else (city, bio, interests,
   * goal, verification) is left out on purpose. `locked: true` tells the app to draw it as a locked card.
   */
  async toLockedCard(user: UserDoc): Promise<Record<string, any>> {
    const blurred = await blurPhoto(user.profilePhoto);
    return {
      _id: user._id,
      name: LOCKED_NAME,
      age: calculateAge(user.dateOfBirth),
      profilePhoto: blurred,
      photoCount: blurred ? 1 : 0,
      locked: true,
      isSample: user.isDemoProfile === true,
    };
  }

  /** The profile-detail version of `toLockedCard`: still one blurred photo only, never the gallery. */
  async getLockedProfile(user: UserDoc): Promise<Record<string, any>> {
    const card = await this.toLockedCard(user);
    return { ...card, photos: card.profilePhoto ? [card.profilePhoto] : [] };
  }

  /** One card for a viewer: the normal card with a subscription, the blurred nameless one without. */
  async cardFor(viewerHasAccess: boolean, user: UserDoc): Promise<Record<string, any>> {
    return viewerHasAccess ? this.toCard(user) : this.toLockedCard(user);
  }

  // ───── Safety: Block/Report ─────

  async blockUserByUser(blockerId: string, targetId: string, reason: string): Promise<UserDoc> {
    if (blockerId === targetId) throw new BadRequestException('Cannot block yourself');
    if (!isValidId(targetId)) throw new BadRequestException('Invalid user ID');
    if (!isValidId(blockerId)) throw new BadRequestException('Invalid user ID');
    const ref = this.users.doc(blockerId);

    const updated = await this.fs.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new NotFoundException('User not found');
      const blocker = hydrate<User>(snap);
      if (blocker.blockedUsers.some((b) => b.userId === targetId)) {
        throw new BadRequestException('User already blocked');
      }
      const blockedUsers = [...blocker.blockedUsers, { userId: targetId, reason, blockedAt: new Date() }];
      tx.update(ref, { blockedUsers, updatedAt: new Date() });
      return { ...blocker, blockedUsers } as UserDoc;
    });
    return updated;
  }

  async unblockUserByUser(blockerId: string, targetId: string): Promise<UserDoc> {
    if (!isValidId(blockerId)) throw new BadRequestException('Invalid user ID');
    const ref = this.users.doc(blockerId);
    return this.fs.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new NotFoundException('User not found');
      const blocker = hydrate<User>(snap);
      const blockedUsers = blocker.blockedUsers.filter((b) => b.userId !== targetId);
      tx.update(ref, { blockedUsers, updatedAt: new Date() });
      return { ...blocker, blockedUsers } as UserDoc;
    });
  }

  async isBlockedByUser(userId: string, targetId: string): Promise<boolean> {
    const user = await this.findById(userId);
    return user.blockedUsers.some((b) => b.userId === targetId);
  }

  async incrementReportCount(userId: string): Promise<void> {
    if (!isValidId(userId)) return;
    const ref = this.users.doc(userId);
    await this.fs.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const user = snap.data() as Partial<User>;
      const reportCount = (user.reportCount || 0) + 1;
      const patch: Record<string, any> = { reportCount, updatedAt: new Date() };
      // Auto-block if reported ≥ 5 times
      if (reportCount >= 5 && !user.isBlocked) {
        patch.isBlocked = true;
        patch.blockReason = 'Auto-blocked: received 5+ reports';
      }
      tx.update(ref, patch);
    });
  }

  // ───── Admin ─────

  async adminBlockUser(id: string, reason: string): Promise<UserDoc> {
    return this.update(id, { isBlocked: true, blockReason: reason });
  }

  async adminUnblockUser(id: string): Promise<UserDoc> {
    return this.update(id, { isBlocked: false, blockReason: '', reportCount: 0 });
  }

  async verifyUser(id: string): Promise<UserDoc> {
    return this.update(id, { isVerified: true, verificationStatus: 'verified' });
  }

  async requestVerification(id: string, idPhotoUrl: string): Promise<UserDoc> {
    await this.findById(id);
    await this.photos.doc(this.photoDocId(id, 'id')).set({ userId: id, data: idPhotoUrl || '', updatedAt: new Date() });
    return this.update(id, { verificationStatus: 'pending', hasIdPhoto: !!idPhotoUrl });
  }

  async adminVerify(id: string, status: 'verified' | 'rejected'): Promise<UserDoc> {
    const isVerified = status === 'verified';
    return this.update(id, { isVerified, verificationStatus: status });
  }

  /** Every user, newest first, with the ID photo attached where one was submitted (admin screens). */
  async findAll(): Promise<UserDoc[]> {
    const users = (await this.users.findAll()).sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
    const withId = users.filter((u) => u.hasIdPhoto);
    if (withId.length) {
      const docs = await this.photos.getMany(withId.map((u) => this.photoDocId(u._id, 'id')));
      const byUser = new Map(docs.map((d) => [d.userId, d.data]));
      for (const u of users) if (byUser.has(u._id)) u.idPhotoUrl = byUser.get(u._id);
    }
    // Admins review accounts, they do not need anyone's position.
    return users.map(({ geoLat, geoLng, geoUpdatedAt, ...rest }) => rest as UserDoc);
  }

  async getStats(): Promise<any> {
    const [total, verified, blocked, online, subscribers] = await Promise.all([
      this.users.count(),
      this.users.count([['isVerified', '==', true]]),
      this.users.count([['isBlocked', '==', true]]),
      this.users.count([['currentStatus', '==', 'online']]),
      this.users.count([['subscriptionExpiresAt', '>', new Date()]]),
    ]);
    return { total, verified, blocked, online, subscribers };
  }

  // ───── Account Pause / Delete ─────

  async pauseAccount(userId: string): Promise<UserDoc> {
    await this.findById(userId);
    return this.update(userId, { accountStatus: 'paused', pausedAt: new Date(), currentStatus: 'offline' });
  }

  async resumeAccount(userId: string): Promise<UserDoc> {
    const user = await this.findById(userId);
    if (user.accountStatus !== 'paused') {
      throw new BadRequestException('Account is not paused');
    }
    return this.update(userId, { accountStatus: 'active', pausedAt: FieldValue.delete() });
  }

  async deleteAccount(userId: string): Promise<{ message: string }> {
    const user = await this.findById(userId);

    // Remove the stored photos (gallery + ID photo).
    const photoRefs = Array.from({ length: user.photoCount || 0 }, (_, i) => this.photos.doc(this.photoDocId(userId, i)));
    photoRefs.push(this.photos.doc(this.photoDocId(userId, 'id')));
    await this.fs.batchDelete(photoRefs);
    await this.fs.batchDelete([this.fs.db.collection(COLLECTIONS.userCredentials).doc(userId)]);

    // Free the phone number / e-mail and erase them. A banned account keeps them, so deleting cannot lift a ban.
    if (!user.isBlocked) {
      const db = this.fs.db;
      await this.fs.batchDelete([
        ...(user.phoneNumber ? [db.collection(COLLECTIONS.phoneIndex).doc(sha256(user.phoneNumber))] : []),
        ...(user.email ? [db.collection(COLLECTIONS.emailIndex).doc(sha256(user.email))] : []),
      ]);
    }

    // Soft delete: anonymize personal data but keep the record
    await this.update(userId, {
      accountStatus: 'deleted',
      deletedAt: new Date(),
      name: 'Deleted User',
      bio: '',
      profilePhoto: '',
      photoCount: 0,
      hasIdPhoto: false,
      interests: [],
      location: '',
      gender: '',
      dateOfBirth: FieldValue.delete(),
      interestedIn: [],
      lookingFor: '',
      currentStatus: 'offline',
      fcmToken: '',
      geoLat: FieldValue.delete(),
      geoLng: FieldValue.delete(),
      geoUpdatedAt: FieldValue.delete(),
      ...(!user.isBlocked && { phoneNumber: FieldValue.delete(), email: FieldValue.delete() }),
    });
    return { message: 'Account deleted successfully' };
  }

  async updateFcmToken(userId: string, token: string): Promise<void> {
    await this.users.patch(userId, { fcmToken: token });
  }
}
