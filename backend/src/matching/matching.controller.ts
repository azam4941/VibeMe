import { Controller, Get, Post, Delete, Body, Param, Req, UseGuards } from '@nestjs/common';
import { MatchingService } from './matching.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { SubscriptionGuard } from '../common/subscription.guard';
import { SwipeDto } from '../common/dto';

@Controller('matches')
@UseGuards(JwtAuthGuard, SubscriptionGuard)
export class MatchingController {
  constructor(private readonly matchingService: MatchingService) {}

  /** POST /api/matches/swipe  { userId, action: 'like' | 'pass' } -> { matched, match? } */
  @Post('swipe')
  async swipe(@Req() req, @Body() dto: SwipeDto) {
    return this.matchingService.swipe(req.user.userId, dto.userId, dto.action);
  }

  /** GET /api/matches -> the current user's active matches */
  @Get()
  async getMatches(@Req() req) {
    return this.matchingService.getMatches(req.user.userId);
  }

  /** GET /api/matches/likes -> people who liked the current user and are waiting for an answer: [{ likeId, likedAt, user }] */
  @Get('likes')
  async getLikes(@Req() req) {
    return this.matchingService.getLikes(req.user.userId);
  }

  /** DELETE /api/matches/:id -> unmatch (also closes the chat) */
  @Delete(':id')
  async unmatch(@Req() req, @Param('id') id: string) {
    return this.matchingService.unmatch(req.user.userId, id);
  }
}
