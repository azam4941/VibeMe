import { Injectable, ForbiddenException, Logger } from '@nestjs/common';
import { User, UserDoc } from '../users/user.model';
import { UsersService } from '../users/users.service';
import { Swipe } from '../matching/match.model';
import { isProfileComplete, MIN_AGE, MAX_AGE } from '../common/dating.constants';
import { hasFullAccess } from '../common/subscription.constants';
import { hasGeo, ringBetween, ringLabel, UNKNOWN_RING } from '../common/geo';
import { COLLECTIONS, Doc, FirestoreService, FsCollection } from '../firestore/firestore.service';

export interface DeckFilters {
  minAge?: number;
  maxAge?: number;
  city?: string;
  lookingFor?: string;
  interests?: string[];
  limit?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Only the small fields needed to decide who may appear in someone's deck. The (large) base64 photos are left out,
 * so scanning a few thousand profiles costs kilobytes, not hundreds of megabytes.
 */
const POOL_FIELDS = [
  'name', 'gender', 'interestedIn', 'dateOfBirth', 'location', 'interests', 'lookingFor',
  'accountStatus', 'isBlocked', 'blockedUsers', 'photoCount', 'lastActiveAt', 'geoLat', 'geoLng',
];

/** How long a scanned pool of profiles is reused. Short enough that new sign-ups show up within a minute. */
const POOL_TTL_MS = 45_000;
/** Safety cap per gender, to bound memory and reads. */
const POOL_LIMIT = 3000;

type PoolEntry = { at: number; users: Promise<Doc<User>[]> };

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);
  private users: FsCollection<User>;
  private swipes: FsCollection<Swipe>;
  private pools = new Map<string, PoolEntry>();

  constructor(
    private fs: FirestoreService,
    private usersService: UsersService,
  ) {
    this.users = fs.collection<User>(COLLECTIONS.users);
    this.swipes = fs.collection<Swipe>(COLLECTIONS.swipes);
  }

  /** Everyone of one gender, without photos. Shared between concurrent requests and reused for POOL_TTL_MS. */
  private getPool(gender: string): Promise<Doc<User>[]> {
    const cached = this.pools.get(gender);
    if (cached && Date.now() - cached.at < POOL_TTL_MS) return cached.users;

    const users = this.users
      .findWhere([['gender', '==', gender]], { select: POOL_FIELDS, limit: POOL_LIMIT })
      .then((docs) => {
        if (docs.length >= POOL_LIMIT) this.logger.warn(`Discovery pool for "${gender}" hit the ${POOL_LIMIT} profile cap`);
        return docs;
      });
    const entry: PoolEntry = { at: Date.now(), users };
    this.pools.set(gender, entry);
    // A failed scan must not be cached.
    users.catch(() => {
      if (this.pools.get(gender) === entry) this.pools.delete(gender);
    });
    return users;
  }

  private matchesFilters(
    u: Doc<User>,
    viewer: UserDoc,
    opts: { excluded: Set<string>; earliestDob: Date; latestDob: Date; filters: DeckFilters },
  ): boolean {
    if (u._id === viewer._id || opts.excluded.has(u._id)) return false;
    if (u.accountStatus !== 'active' || u.isBlocked) return false;
    if (!(u.photoCount > 0)) return false;
    if (!Array.isArray(u.interestedIn) || !u.interestedIn.includes(viewer.gender)) return false;
    if (!u.dateOfBirth || u.dateOfBirth < opts.earliestDob || u.dateOfBirth > opts.latestDob) return false;
    if ((u.blockedUsers || []).some((b) => b.userId === viewer._id)) return false;

    const { city, lookingFor, interests } = opts.filters;
    if (city?.trim() && !(u.location || '').toLowerCase().includes(city.trim().toLowerCase())) return false;
    if (lookingFor && u.lookingFor !== lookingFor) return false;
    if (interests?.length && !(u.interests || []).some((i) => interests.includes(i))) return false;
    return true;
  }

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

    const [swiped, pools] = await Promise.all([
      this.swipes.findWhere([['from', '==', viewer._id]], { select: ['to'] }),
      Promise.all([...new Set(viewer.interestedIn)].map((g) => this.getPool(g))),
    ]);
    const excluded = new Set<string>([viewer._id, ...swiped.map((s) => s.to), ...viewer.blockedUsers.map((b) => b.userId)]);

    const minAge = clamp(filters.minAge ?? MIN_AGE, MIN_AGE, MAX_AGE);
    const maxAge = clamp(filters.maxAge ?? MAX_AGE, minAge, MAX_AGE);
    const now = new Date();
    // age >= minAge  <=>  born on/before this date;  age <= maxAge  <=>  born on/after this date
    const latestDob = new Date(now.getFullYear() - minAge, now.getMonth(), now.getDate());
    const earliestDob = new Date(now.getFullYear() - maxAge - 1, now.getMonth(), now.getDate() + 1);

    const limit = clamp(filters.limit || 15, 1, 50);
    const opts = { excluded, earliestDob, latestDob, filters };

    // Nearest first: people are grouped in distance rings (within 5 km, 10 km, 25 km ...) and, inside a ring, the most
    // recently active come first. As the nearby people are swiped away the deck reaches further out by itself. Anyone
    // whose position is unknown, and everyone when the viewer has not shared theirs, goes by recent activity alone.
    // The filters above have already narrowed the list, so a chosen age/city/goal always applies.
    const rings = new Map<string, number>();
    const picked = pools
      .flat()
      .filter((u) => this.matchesFilters(u, viewer, opts))
      .map((u) => {
        rings.set(u._id, ringBetween(viewer, u));
        return u;
      })
      .sort(
        (a, b) =>
          rings.get(a._id)! - rings.get(b._id)! ||
          (b.lastActiveAt?.getTime() || 0) - (a.lastActiveAt?.getTime() || 0) ||
          (a._id < b._id ? -1 : 1),
      )
      .slice(0, limit);

    // Load the full documents (with the primary photo) for just the cards being returned, and re-check them
    // against the fresh data in case the cached pool was slightly out of date.
    const full = await this.usersService.findManyByIds(picked.map((u) => u._id));
    const byId = new Map(full.map((u) => [u._id, u]));
    const people = picked
      .map((p) => byId.get(p._id))
      .filter((u): u is UserDoc => !!u && this.matchesFilters(u, viewer, opts) && !!u.profilePhoto);

    // Without a subscription the cards are blurred and nameless; the real photo and name never leave the server.
    const hasAccess = hasFullAccess(viewer);
    const cards = await Promise.all(
      people.map(async (u) => {
        const card = await this.usersService.cardFor(hasAccess, u);
        // Only a coarse ring ("Within 10 km") is ever shown, never coordinates; locked cards stay as bare as before.
        const label = hasAccess ? ringLabel(rings.get(u._id) ?? UNKNOWN_RING) : null;
        return label ? { ...card, distanceLabel: label } : card;
      }),
    );

    // `nearby` = the deck is ordered by distance; false tells the app to offer "use my location".
    return { users: cards, locked: !hasAccess, nearby: hasGeo(viewer) };
  }
}
