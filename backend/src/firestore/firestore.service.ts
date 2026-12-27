import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as admin from 'firebase-admin';
import {
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  Timestamp,
  WhereFilterOp,
} from 'firebase-admin/firestore';

/** Every Firestore collection the app uses, in one place. */
export const COLLECTIONS = {
  users: 'users',
  /** Gallery photos and ID photos, one small document each, so a user document never nears Firestore's 1 MiB cap. */
  userPhotos: 'userPhotos',
  /** One document per phone number (hashed). Creating it is what makes a phone number unique. */
  phoneIndex: 'phoneIndex',
  /** Same idea for e-mail addresses (Google sign-in): one document per lower-cased address, hashed. */
  emailIndex: 'emailIndex',
  /** Password hashes, one per user id. Kept off the user document so a hash can never travel with a profile. */
  userCredentials: 'userCredentials',
  swipes: 'swipes',
  matches: 'matches',
  chatRooms: 'chatRooms',
  notifications: 'notifications',
  reports: 'reports',
  payments: 'payments',
} as const;

/** A stored document plus its id. Kept as `_id` so API responses look exactly like they did on MongoDB. */
export type Doc<T> = T & { _id: string };

export type Filter = [field: string, op: WhereFilterOp, value: unknown];

export class FsAlreadyExistsError extends Error {
  constructor(public readonly path: string) {
    super(`Document already exists: ${path}`);
    this.name = 'FsAlreadyExistsError';
  }
}

/** Firestore ids cannot contain "/", so anything from a URL is checked before it is used as an id. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const isValidId = (id: unknown): id is string => typeof id === 'string' && ID_PATTERN.test(id);

/** Firestore returns Timestamp objects; the rest of the app (and the JSON API) works with plain Dates. */
function hydrateValue(v: any): any {
  if (v instanceof Timestamp) return v.toDate();
  if (Array.isArray(v)) return v.map(hydrateValue);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, any> = {};
    for (const k of Object.keys(v)) out[k] = hydrateValue(v[k]);
    return out;
  }
  return v;
}

export function hydrate<T>(snap: DocumentSnapshot): Doc<T> {
  return { ...hydrateValue(snap.data() || {}), _id: snap.id } as Doc<T>;
}

/** Drop `_id` (it lives in the document path) and any undefined values before writing. */
export function toData(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '_id' || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

const BATCH_LIMIT = 400; // Firestore allows 500 writes per batch; stay clear of it

/**
 * Thin typed wrapper around one collection. Queries are deliberately simple (equality / array-contains on
 * ONE field, sorted in memory) so they run on Firestore's automatic indexes and never need a hand-made
 * composite index.
 */
export class FsCollection<T extends object> {
  constructor(private readonly fs: FirestoreService, readonly name: string) {}

  get ref() {
    return this.fs.db.collection(this.name);
  }

  newId(): string {
    return this.ref.doc().id;
  }

  doc(id: string): DocumentReference {
    return this.ref.doc(id);
  }

  async get(id: string): Promise<Doc<T> | null> {
    if (!isValidId(id)) return null;
    const snap = await this.ref.doc(id).get();
    return snap.exists ? hydrate<T>(snap) : null;
  }

  /** Several documents at once (one round trip). Missing ones are skipped; order is not guaranteed. */
  async getMany(ids: string[]): Promise<Doc<T>[]> {
    const unique = [...new Set(ids.filter(isValidId))];
    if (!unique.length) return [];
    const snaps = await this.fs.db.getAll(...unique.map((id) => this.ref.doc(id)));
    return snaps.filter((s) => s.exists).map((s) => hydrate<T>(s));
  }

  /**
   * Create a document. With an explicit `id` this fails with FsAlreadyExistsError if it is taken, which is how
   * uniqueness (one match per pair, one payment per order) is guaranteed atomically.
   */
  async create(data: Partial<T>, id?: string): Promise<Doc<T>> {
    const now = new Date();
    const docRef = id ? this.ref.doc(id) : this.ref.doc();
    const body = toData({ ...data, createdAt: now, updatedAt: now });
    try {
      await docRef.create(body);
    } catch (e: any) {
      if (e?.code === 6) throw new FsAlreadyExistsError(docRef.path); // gRPC ALREADY_EXISTS
      throw e;
    }
    return { ...hydrateValue(body), _id: docRef.id } as Doc<T>;
  }

  /** Change fields of an existing document. Returns the updated document, or null if it does not exist. */
  async update(id: string, patch: Record<string, any>): Promise<Doc<T> | null> {
    if (!isValidId(id)) return null;
    const ok = await this.patch(id, patch);
    return ok ? this.get(id) : null;
  }

  /** Like update() but without re-reading the document. Returns false if it does not exist. */
  async patch(id: string, patch: Record<string, any>): Promise<boolean> {
    if (!isValidId(id)) return false;
    try {
      await this.ref.doc(id).update(toData({ ...patch, updatedAt: new Date() }));
      return true;
    } catch (e: any) {
      if (e?.code === 5) return false; // gRPC NOT_FOUND
      throw e;
    }
  }

  /**
   * Create the document, or overwrite the given fields if it already exists.
   * Returns the document as it was BEFORE this write (null if it did not exist), read in the same transaction.
   */
  async upsert(id: string, data: Record<string, any>): Promise<Doc<T> | null> {
    const ref = this.ref.doc(id);
    return this.fs.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const now = new Date();
      const previous = snap.exists ? hydrate<T>(snap) : null;
      if (snap.exists) tx.update(ref, toData({ ...data, updatedAt: now }));
      else tx.create(ref, toData({ ...data, createdAt: now, updatedAt: now }));
      return previous;
    });
  }

  async delete(id: string): Promise<void> {
    if (!isValidId(id)) return;
    await this.ref.doc(id).delete();
  }

  /** Every document matching ALL the filters. Use equality filters only (see class note). */
  async findWhere(filters: Filter[], opts: { limit?: number; select?: string[] } = {}): Promise<Doc<T>[]> {
    let q: FirebaseFirestore.Query = this.ref;
    for (const [field, op, value] of filters) q = q.where(field, op, value as any);
    if (opts.select?.length) q = q.select(...opts.select);
    if (opts.limit) q = q.limit(opts.limit);
    const snap = await q.get();
    return snap.docs.map((d) => hydrate<T>(d));
  }

  async findAll(): Promise<Doc<T>[]> {
    const snap = await this.ref.get();
    return snap.docs.map((d) => hydrate<T>(d));
  }

  /** Server-side count (cheap: Firestore bills it as a fraction of a read per 1000 matches). */
  async count(filters: Filter[] = []): Promise<number> {
    let q: FirebaseFirestore.Query = this.ref;
    for (const [field, op, value] of filters) q = q.where(field, op, value as any);
    const snap = await q.count().get();
    return snap.data().count;
  }

  /** Apply the same patch to every document matching the filters, in batches. Returns how many changed. */
  async patchWhere(filters: Filter[], patch: Record<string, any>, keep?: (d: Doc<T>) => boolean): Promise<number> {
    let docs = await this.findWhere(filters);
    if (keep) docs = docs.filter(keep);
    return this.fs.batchPatch(docs.map((d) => this.ref.doc(d._id)), patch);
  }
}

@Injectable()
export class FirestoreService implements OnModuleInit {
  private readonly logger = new Logger(FirestoreService.name);
  private _db?: Firestore;

  /**
   * The Firebase Admin app is created by the auth code at import time (with the service account). If it was not
   * (for example in tests that talk to the local emulator) a bare app is created here.
   */
  get db(): Firestore {
    if (!this._db) {
      if (!admin.apps.length) {
        admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-vibeme' });
      }
      const db = admin.firestore();
      try {
        db.settings({ ignoreUndefinedProperties: true });
      } catch {
        /* settings were already applied */
      }
      this._db = db;
    }
    return this._db;
  }

  collection<T extends object>(name: string): FsCollection<T> {
    return new FsCollection<T>(this, name);
  }

  /** Startup probe: say clearly in the log if Firestore is not reachable or not enabled, but never crash the API. */
  async onModuleInit() {
    try {
      await this.db.collection(COLLECTIONS.users).limit(1).get();
      this.logger.log(
        process.env.FIRESTORE_EMULATOR_HOST
          ? `Firestore connected (emulator ${process.env.FIRESTORE_EMULATOR_HOST})`
          : 'Firestore connected',
      );
    } catch (e: any) {
      this.logger.error(
        `Firestore is NOT reachable: ${String(e?.message || e).split('\n')[0]}. ` +
          'Enable Cloud Firestore for the Firebase project (Firebase console > Build > Firestore Database).',
      );
    }
  }

  /** Apply one patch to many documents, in batches of 400 writes. */
  async batchPatch(refs: DocumentReference[], patch: Record<string, any>): Promise<number> {
    const data = toData({ ...patch, updatedAt: new Date() });
    for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
      const batch = this.db.batch();
      for (const ref of refs.slice(i, i + BATCH_LIMIT)) batch.update(ref, data);
      await batch.commit();
    }
    return refs.length;
  }

  async batchDelete(refs: DocumentReference[]): Promise<void> {
    for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
      const batch = this.db.batch();
      for (const ref of refs.slice(i, i + BATCH_LIMIT)) batch.delete(ref);
      await batch.commit();
    }
  }
}
