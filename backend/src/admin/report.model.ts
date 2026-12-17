export const REPORT_REASONS = ['harassment', 'spam', 'fake_profile', 'inappropriate_content', 'scam', 'underage', 'other'] as const;
export const REPORT_STATUSES = ['pending', 'reviewed', 'resolved', 'dismissed'] as const;

export interface Report {
  reportedBy: string;
  reportedUser: string;
  reason: string;
  details: string;
  status: string;
  adminNote: string;
  resolvedBy?: string;
  resolvedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
