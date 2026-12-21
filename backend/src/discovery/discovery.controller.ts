import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { DiscoveryService } from './discovery.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { DiscoverQueryDto } from '../common/dto';
import { INTEREST_OPTIONS, GENDERS, RELATIONSHIP_GOALS } from '../common/dating.constants';

@Controller('discover')
@UseGuards(JwtAuthGuard)
export class DiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  /**
   * GET /api/discover
   * Next batch of profiles to swipe on, filtered by the viewer's preferences (and optional age/city/goal).
   * Open to everyone: an account without a subscription gets blurred, nameless cards (`locked: true`) and cannot
   * swipe on them (POST /matches/swipe answers 402).
   */
  @Get()
  async discover(@Query() query: DiscoverQueryDto, @Req() req) {
    const num = (v?: string) => (v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : undefined);
    return this.discoveryService.getDeck(req.user.userId, {
      minAge: num(query.minAge),
      maxAge: num(query.maxAge),
      city: query.city,
      lookingFor: query.lookingFor || undefined,
      interests: query.interests ? query.interests.split(',').map(i => i.trim()).filter(Boolean) : undefined,
      limit: num(query.limit),
    });
  }

  /** GET /api/discover/interests - interest options for profile setup and filters */
  @Get('interests')
  async getInterests() {
    return INTEREST_OPTIONS;
  }

  /** GET /api/discover/options - option lists used by the profile forms */
  @Get('options')
  async getOptions() {
    return { genders: GENDERS, lookingFor: RELATIONSHIP_GOALS, interests: INTEREST_OPTIONS };
  }
}
