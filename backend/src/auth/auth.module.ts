import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UsersModule } from '../users/users.module';
import { MsGateService } from '../msgate/msgate.service';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [AuthService, MsGateService],
})
export class AuthModule {}
