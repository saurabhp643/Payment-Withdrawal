import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectConnection } from '@nestjs/mongoose';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { Connection } from 'mongoose';
import { WithdrawalsRepository } from '../withdrawals/withdrawals.repository';
import { WalletsRepository } from '../wallets/wallets.repository';
import { TransactionLogsRepository } from '../transaction-logs/transaction-logs.repository';
import {
  TransactionStatus,
  TransactionType,
} from '../../database/schemas/transaction-log.schema';
import { MockPaymentGatewayService } from './mock-payment-gateway.service';
import {
  PROCESS_WITHDRAWAL_JOB,
  ProcessWithdrawalJobData,
  WITHDRAWAL_QUEUE,
} from './queue.constants';

@Processor(WITHDRAWAL_QUEUE, { concurrency: 10 })
export class WithdrawalProcessor extends WorkerHost {
  private readonly logger = new Logger(WithdrawalProcessor.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly withdrawalsRepository: WithdrawalsRepository,
    private readonly walletsRepository: WalletsRepository,
    private readonly transactionLogsRepository: TransactionLogsRepository,
    private readonly gateway: MockPaymentGatewayService,
  ) {
    super();
  }

  async process(job: Job<ProcessWithdrawalJobData>): Promise<void> {
    if (job.name !== PROCESS_WITHDRAWAL_JOB) return;

    const withdrawal = await this.withdrawalsRepository.findById(
      job.data.withdrawalId,
    );
    if (!withdrawal) {
      this.logger.error(
        `Withdrawal ${job.data.withdrawalId} not found; dropping job`,
      );
      return;
    }

    // Atomic claim: only one worker/attempt can move pending -> processing.
    // A retried job that finds the withdrawal already PROCESSING/terminal
    // simply no-ops here, which is what makes redelivery safe.
    const claimed = await this.withdrawalsRepository.claimForProcessing(
      withdrawal._id,
    );
    if (!claimed) {
      this.logger.log(
        `Withdrawal ${withdrawal._id.toString()} already claimed/terminal; skipping`,
      );
      return;
    }

    const destination = claimed.destination as unknown as {
      type: string;
      accountRef: string;
    };
    const result = await this.gateway.payout(
      destination,
      claimed.amountMinorUnits,
    );

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        if (result.success) {
          await this.withdrawalsRepository.markSuccess(claimed._id, session);
          // Funds were already debited at hold-time; this event confirms the
          // gateway payout but does not itself move the balance, so before
          // and after are both the current (post-hold) balance.
          const wallet = await this.walletsRepository.findByUserId(
            claimed.userId,
            session,
          );
          const currentBalance = wallet?.balanceMinorUnits ?? 0;
          await this.transactionLogsRepository.append(
            {
              userId: claimed.userId,
              walletId: claimed.walletId,
              withdrawalId: claimed._id,
              type: TransactionType.WITHDRAWAL_SUCCESS,
              status: TransactionStatus.SUCCESS,
              amountMinorUnits: claimed.amountMinorUnits,
              balanceBeforeMinorUnits: currentBalance,
              balanceAfterMinorUnits: currentBalance,
              currency: claimed.currency,
              referenceId: claimed.reference,
              metadata: { gatewayReference: result.gatewayReference },
            },
            session,
          );
          return;
        }

        // Compensating credit: reverse the earlier hold with an equal and
        // opposite ledger entry rather than mutating the original row.
        const credited = await this.walletsRepository.creditForReversal(
          claimed.userId,
          claimed.amountMinorUnits,
          session,
        );
        await this.withdrawalsRepository.markFailed(
          claimed._id,
          result.failureReason ?? 'unknown',
          session,
        );
        await this.transactionLogsRepository.append(
          {
            userId: claimed.userId,
            walletId: claimed.walletId,
            withdrawalId: claimed._id,
            type: TransactionType.WITHDRAWAL_REVERSAL,
            status: TransactionStatus.SUCCESS,
            amountMinorUnits: claimed.amountMinorUnits,
            balanceBeforeMinorUnits:
              (credited?.balanceMinorUnits ?? 0) - claimed.amountMinorUnits,
            balanceAfterMinorUnits: credited?.balanceMinorUnits ?? 0,
            currency: claimed.currency,
            referenceId: claimed.reference,
            metadata: { failureReason: result.failureReason },
          },
          session,
        );
      });
    } finally {
      await session.endSession();
    }
  }
}
