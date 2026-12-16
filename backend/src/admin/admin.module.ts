import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminService } from './admin.service';
import { AdminController, ReportController } from './admin.controller';
import { Report, ReportSchema } from './report.schema';
import { UsersModule } from '../users/users.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { Match, MatchSchema } from '../matching/match.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Report.name, schema: ReportSchema },
      { name: Match.name, schema: MatchSchema },
    ]),
    UsersModule,
    SubscriptionsModule,
  ],
  controllers: [AdminController, ReportController],
  providers: [AdminService],
})
export class AdminModule {}
