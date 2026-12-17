import { Injectable, NotFoundException } from '@nestjs/common';
import { FieldValue } from 'firebase-admin/firestore';
import { Report } from './report.model';
import { Match } from '../matching/match.model';
import { UsersService } from '../users/users.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { COLLECTIONS, Doc, FirestoreService, FsCollection } from '../firestore/firestore.service';

const pick = (u: any, fields: string[]) => {
  if (!u) return null;
  const out: Record<string, any> = { _id: u._id };
  for (const f of fields) out[f] = u[f];
  return out;
};

@Injectable()
export class AdminService {
  private reports: FsCollection<Report>;
  private matches: FsCollection<Match>;

  constructor(
    private fs: FirestoreService,
    private usersService: UsersService,
    private subscriptionsService: SubscriptionsService,
  ) {
    this.reports = fs.collection<Report>(COLLECTIONS.reports);
    this.matches = fs.collection<Match>(COLLECTIONS.matches);
  }

  // ───── Dashboard ─────

  async getDashboardStats() {
    const [userStats, pendingReports, totalReports, totalMatches, revenue] = await Promise.all([
      this.usersService.getStats(),
      this.reports.count([['status', '==', 'pending']]),
      this.reports.count(),
      this.matches.count([['isActive', '==', true]]),
      this.subscriptionsService.getRevenueStats(),
    ]);

    return {
      ...userStats,
      ...revenue,
      pendingReports,
      totalReports,
      totalMatches,
    };
  }

  // ───── User Management ─────

  async getAllUsers() {
    return this.usersService.findAll();
  }

  async blockUser(userId: string, reason: string = 'Blocked by admin') {
    return this.usersService.adminBlockUser(userId, reason);
  }

  async unblockUser(userId: string) {
    return this.usersService.adminUnblockUser(userId);
  }

  async verifyUser(userId: string) {
    return this.usersService.verifyUser(userId);
  }

  async adminVerifyUser(userId: string, status: 'verified' | 'rejected') {
    return this.usersService.adminVerify(userId, status);
  }

  // ───── Reports ─────

  async createReport(
    reportedBy: string,
    reportedUserId: string,
    reason: string,
    details: string,
  ) {
    // Throws "Invalid user ID" / "User not found" for ids that do not belong to anybody.
    await this.usersService.findById(reportedUserId);

    const report = await this.reports.create({
      reportedBy,
      reportedUser: reportedUserId,
      reason,
      details: details || '',
      status: 'pending',
      adminNote: '',
    });

    // Increment report count on reported user (may trigger auto-block at 5+)
    await this.usersService.incrementReportCount(reportedUserId);

    return report;
  }

  async getReports(status?: string) {
    const reports = await this.reports.findWhere(status ? [['status', '==', status]] : []);
    reports.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    const ids = reports.flatMap((r) => [r.reportedBy, r.reportedUser, r.resolvedBy]).filter((id): id is string => !!id);
    const users = new Map((await this.usersService.findManyByIds(ids)).map((u) => [u._id, u]));

    return reports.map((r) => ({
      ...r,
      reportedBy: pick(users.get(r.reportedBy), ['name', 'phoneNumber', 'email']),
      reportedUser: pick(users.get(r.reportedUser), ['name', 'phoneNumber', 'email', 'isBlocked', 'reportCount']),
      resolvedBy: r.resolvedBy ? pick(users.get(r.resolvedBy), ['name']) : undefined,
    }));
  }

  async updateReport(
    reportId: string,
    status: string,
    adminNote: string,
    adminId: string,
  ): Promise<Doc<Report>> {
    const update: Record<string, any> = { status, adminNote };
    if (['resolved', 'dismissed'].includes(status)) {
      update.resolvedBy = adminId;
      update.resolvedAt = new Date();
    } else {
      // Re-opened: it is no longer resolved.
      update.resolvedBy = FieldValue.delete();
      update.resolvedAt = FieldValue.delete();
    }

    const report = await this.reports.update(reportId, update);
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }
}
