import { Module } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminController, ReportController } from './admin.controller';
import { UsersModule } from '../users/users.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';

@Module({
  imports: [UsersModule, SubscriptionsModule],
  controllers: [AdminController, ReportController],
  providers: [AdminService],
})
export class AdminModule {}
