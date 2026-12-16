import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MatchingService } from './matching.service';
import { MatchingController } from './matching.controller';
import { Swipe, SwipeSchema, Match, MatchSchema } from './match.schema';
import { UsersModule } from '../users/users.module';
import { ChatModule } from '../chat/chat.module';
import { NotificationsModule } from '../notifications/notification.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Swipe.name, schema: SwipeSchema },
      { name: Match.name, schema: MatchSchema },
    ]),
    UsersModule,
    ChatModule,
    NotificationsModule,
  ],
  controllers: [MatchingController],
  providers: [MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
