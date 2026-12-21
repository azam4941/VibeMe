import { Controller, Get, Post, Delete, Body, Param, Req, UseGuards } from '@nestjs/common';
import { MatchingService } from './matching.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { SubscriptionGuard } from '../common/subscription.guard';
import { SwipeDto } from '../common/dto';

@Controller('matches')
@UseGuards(JwtAuthGuard)
export class MatchingController {
  constructor(private readonly matchingService: MatchingService) {}

  /** POST /api/matches/swipe  { userId, action: 'like' | 'pass' } -> { matched, match? }. Needs a subscription (else 402). */
  @Post('swipe')
  @UseGuards(SubscriptionGuard)
  async swipe(@Req() req, @Body() dto: SwipeDto) {
    return this.matchingService.swipe(req.user.userId, dto.userId, dto.action);
  }

  /**
   * GET /api/matches -> the current user's active matches.
   * Open to everyone, but without a subscription each person is blurred and nameless (`user.locked`) and has no room id.
   */
  @Get()
  async getMatches(@Req() req) {
    return this.matchingService.getMatches(req.user.userId);
  }

  /**
   * GET /api/matches/likes -> people who liked the current user and are waiting for an answer: [{ likeId, likedAt, user }].
   * Open to everyone, but without a subscription each `user` is blurred and nameless (`user.locked`), so the app can
   * show how many people like them without saying who.
   */
  @Get('likes')
  async getLikes(@Req() req) {
    return this.matchingService.getLikes(req.user.userId);
  }

  /** DELETE /api/matches/:id -> unmatch (also closes the chat). Needs a subscription (else 402). */
  @Delete(':id')
  @UseGuards(SubscriptionGuard)
  async unmatch(@Req() req, @Param('id') id: string) {
    return this.matchingService.unmatch(req.user.userId, id);
  }
}
