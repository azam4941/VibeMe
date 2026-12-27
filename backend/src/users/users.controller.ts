import { Controller, Get, Put, Post, Delete, Body, Param, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { UpdateProfileDto, BlockUserDto, UpdateLocationDto } from '../common/dto';
import { hasFullAccess } from '../common/subscription.constants';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // ───── Authenticated profile routes ─────

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMyProfile(@Req() req) {
    return this.usersService.withPhotos(await this.usersService.findById(req.user.userId));
  }

  @UseGuards(JwtAuthGuard)
  @Put('me')
  async updateMyProfile(@Req() req, @Body() dto: UpdateProfileDto) {
    return this.usersService.updateProfile(req.user.userId, dto as any);
  }

  /**
   * PUT /api/users/me/location
   * The phone's approximate position, used only to show nearby people first. Stored rounded (about 1 km) and never
   * returned: `updated: false` means the update was ignored because the previous one was very recent.
   */
  @UseGuards(JwtAuthGuard)
  @Put('me/location')
  async updateMyLocation(@Req() req, @Body() dto: UpdateLocationDto) {
    const saved = await this.usersService.setLocation(req.user.userId, dto.latitude, dto.longitude);
    return { success: true, updated: saved };
  }

  /** DELETE /api/users/me/location - stop using my location (the stored position is erased). */
  @UseGuards(JwtAuthGuard)
  @Delete('me/location')
  async clearMyLocation(@Req() req) {
    await this.usersService.clearLocation(req.user.userId);
    return { success: true };
  }

  @UseGuards(JwtAuthGuard)
  @Put('me/verify-request')
  async requestVerification(@Req() req, @Body() dto: { idPhotoUrl: string }) {
    return this.usersService.withPhotos(await this.usersService.requestVerification(req.user.userId, dto.idPhotoUrl));
  }

  /**
   * POST /api/users/me/play-free - called by the Play Store app, which is free. The server cannot prove a request
   * really comes from that app, so this is only as strong as that trust.
   */
  @UseGuards(JwtAuthGuard)
  @Post('me/play-free')
  async claimPlayAccess(@Req() req) {
    return this.usersService.withPhotos(await this.usersService.update(req.user.userId, { freeAccess: true }));
  }

  // ───── User-level block (personal blocklist) ─────

  @UseGuards(JwtAuthGuard)
  @Post('me/block')
  async blockUser(@Req() req, @Body() dto: BlockUserDto) {
    return this.usersService.withPhotos(await this.usersService.blockUserByUser(req.user.userId, dto.userId, dto.reason || ''));
  }

  @UseGuards(JwtAuthGuard)
  @Post('me/unblock')
  async unblockUser(@Req() req, @Body() dto: { userId: string }) {
    return this.usersService.withPhotos(await this.usersService.unblockUserByUser(req.user.userId, dto.userId));
  }

  // ───── Account Pause / Delete ─────

  @UseGuards(JwtAuthGuard)
  @Put('me/pause')
  async pauseAccount(@Req() req) {
    return this.usersService.withPhotos(await this.usersService.pauseAccount(req.user.userId));
  }

  @UseGuards(JwtAuthGuard)
  @Put('me/resume')
  async resumeAccount(@Req() req) {
    return this.usersService.withPhotos(await this.usersService.resumeAccount(req.user.userId));
  }

  @UseGuards(JwtAuthGuard)
  @Delete('me')
  async deleteAccount(@Req() req) {
    return this.usersService.deleteAccount(req.user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Put('me/fcm-token')
  async updateFcmToken(@Req() req, @Body() dto: { token: string }) {
    await this.usersService.updateFcmToken(req.user.userId, dto.token);
    return { success: true };
  }

  // ───── Public profile of another user ─────

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async getUserById(@Param('id') id: string, @Req() req) {
    const user = await this.usersService.findById(id);

    // Hide blocked / unavailable users and anyone the viewer has a block with
    const viewerBlocked = await this.usersService.isBlockedByUser(req.user.userId, id);
    const targetBlocked = await this.usersService.isBlockedByUser(id, req.user.userId);
    if (viewerBlocked || targetBlocked || user.isBlocked || user.accountStatus !== 'active') {
      return { error: 'User not available', _id: id };
    }

    // Without a subscription, other people's profiles are blurred and nameless (a user's own profile is always shown in full).
    if (id !== req.user.userId) {
      const viewer = await this.usersService.findById(req.user.userId);
      if (!hasFullAccess(viewer)) return await this.usersService.getLockedProfile(user);
    }

    return await this.usersService.getPublicProfile(user);
  }
}
