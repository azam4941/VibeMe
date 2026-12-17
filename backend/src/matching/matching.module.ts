import { Module } from '@nestjs/common';
import { MatchingService } from './matching.service';
import { MatchingController } from './matching.controller';
import { UsersModule } from '../users/users.module';
import { ChatModule } from '../chat/chat.module';
import { NotificationsModule } from '../notifications/notification.module';

@Module({
  imports: [UsersModule, ChatModule, NotificationsModule],
  controllers: [MatchingController],
  providers: [MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
