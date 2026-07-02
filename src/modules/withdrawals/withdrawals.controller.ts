import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ObjectIdPipe } from '../../common/pipes/object-id.pipe';
import { WithdrawalsService } from './withdrawals.service';
import { CreateWithdrawalDto } from './dto/create-withdrawal.dto';

@UseGuards(JwtAuthGuard)
@Controller('withdrawals')
export class WithdrawalsController {
  constructor(private readonly withdrawalsService: WithdrawalsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateWithdrawalDto,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
  ) {
    return this.withdrawalsService.createWithdrawal(userId, {
      ...dto,
      idempotencyKey: idempotencyKeyHeader ?? dto.idempotencyKey,
    });
  }

  @Get(':id')
  async findOne(
    @CurrentUser('userId') userId: string,
    @Param('id', ObjectIdPipe) id: string,
  ) {
    return this.withdrawalsService.getWithdrawal(userId, id);
  }
}
