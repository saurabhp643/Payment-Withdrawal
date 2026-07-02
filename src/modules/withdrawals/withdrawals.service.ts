import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Connection, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { WithdrawalsRepository } from './withdrawals.repository';
import { WalletsRepository } from '../wallets/wallets.repository';
import { TransactionLogsRepository } from '../transaction-logs/transaction-logs.repository';
import {
  TransactionStatus,
  TransactionType,
} from '../../database/schemas/transaction-log.schema';
import { CreateWithdrawalDto } from './dto/create-withdrawal.dto';
import { WithdrawalStatus } from '../../database/schemas/withdrawal.schema';
import {
  PROCESS_WITHDRAWAL_JOB,
  WITHDRAWAL_QUEUE,
} from '../queue/queue.constants';

@Injectable()
export class WithdrawalsService {
  private readonly logger = new Logger(WithdrawalsService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectQueue(WITHDRAWAL_QUEUE) private readonly withdrawalQueue: Queue,
    private readonly withdrawalsRepository: WithdrawalsRepository,
    private readonly walletsRepository: WalletsRepository,
    private readonly transactionLogsRepository: TransactionLogsRepository,
  ) {}

  /**
   * Creates a withdrawal request and reserves (debits) the funds in one
   * multi-document transaction, then enqueues async gateway processing.
   *
   * Why debit up-front at "pending" rather than at "success": the funds must
   * be unavailable to any other concurrent withdrawal the instant we accept
   * the request, otherwise two pending requests could both pass a balance
   * check before either debits. Debiting inside the same transaction that
   * creates the withdrawal + ledger row means the hold is atomic: either all
   * three writes land, or none do. If the (mocked) gateway later fails, we
   * reverse the debit with a compensating credit + ledger entry — the
   * balance is never simply "restored" by mutation, it is corrected by an
   * equal-and-opposite transaction, preserving the audit trail.
   */
  async createWithdrawal(userId: string, dto: CreateWithdrawalDto) {
    const userObjectId = new Types.ObjectId(userId);
    const idempotencyKey = dto.idempotencyKey ?? randomUUID();

    const existing =
      await this.withdrawalsRepository.findByUserAndIdempotencyKey(
        userObjectId,
        idempotencyKey,
      );
    if (existing) {
      this.logger.log(
        `Idempotent replay for key=${idempotencyKey}, returning existing withdrawal`,
      );
      return this.toResponse(existing);
    }

    const wallet = await this.walletsRepository.findByUserId(userObjectId);
    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }
    if (wallet.currency !== dto.currency) {
      throw new BadRequestException(
        `Wallet currency mismatch: wallet is ${wallet.currency}`,
      );
    }

    const reference = `WD-${randomUUID()}`;
    const session = await this.connection.startSession();

    try {
      const withdrawal = await session.withTransaction(async () => {
        const withdrawalDoc = await this.withdrawalsRepository.createPending(
          {
            userId: userObjectId,
            walletId: wallet._id,
            amountMinorUnits: dto.amountMinorUnits,
            currency: dto.currency,
            destination: {
              type: dto.destination.type,
              accountRef: dto.destination.accountRef,
            },
            idempotencyKey,
            reference,
          },
          session,
        );

        const debited = await this.walletsRepository.debitIfSufficient(
          userObjectId,
          dto.amountMinorUnits,
          session,
        );

        if (!debited) {
          // Insufficient funds — abort the transaction, nothing is persisted.
          throw new ConflictException('Insufficient wallet balance');
        }

        await this.transactionLogsRepository.append(
          {
            userId: userObjectId,
            walletId: wallet._id,
            withdrawalId: withdrawalDoc._id,
            type: TransactionType.WITHDRAWAL_HOLD,
            status: TransactionStatus.SUCCESS,
            amountMinorUnits: dto.amountMinorUnits,
            balanceBeforeMinorUnits:
              debited.balanceMinorUnits + dto.amountMinorUnits,
            balanceAfterMinorUnits: debited.balanceMinorUnits,
            currency: dto.currency,
            referenceId: reference,
          },
          session,
        );

        return withdrawalDoc;
      });

      await this.withdrawalQueue.add(
        PROCESS_WITHDRAWAL_JOB,
        { withdrawalId: withdrawal._id.toString() },
        {
          jobId: withdrawal._id.toString(),
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: true,
          removeOnFail: false,
        },
      );

      return this.toResponse(withdrawal);
    } finally {
      await session.endSession();
    }
  }

  async getWithdrawal(userId: string, withdrawalId: string) {
    const withdrawal = await this.withdrawalsRepository.findById(withdrawalId);
    if (!withdrawal || withdrawal.userId.toString() !== userId) {
      throw new NotFoundException('Withdrawal not found');
    }
    return this.toResponse(withdrawal);
  }

  private toResponse(withdrawal: {
    _id: Types.ObjectId;
    status: WithdrawalStatus;
    amountMinorUnits: number;
    currency: string;
    reference: string;
    failureReason?: string;
    createdAt?: Date;
  }) {
    return {
      id: withdrawal._id.toString(),
      status: withdrawal.status,
      amountMinorUnits: withdrawal.amountMinorUnits,
      currency: withdrawal.currency,
      reference: withdrawal.reference,
      failureReason: withdrawal.failureReason,
    };
  }
}
