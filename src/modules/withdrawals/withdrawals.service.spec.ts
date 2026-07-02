import { ConflictException, NotFoundException } from '@nestjs/common';
import { Connection, Types } from 'mongoose';
import { Queue } from 'bullmq';
import { WithdrawalsService } from './withdrawals.service';
import { WithdrawalStatus } from '../../database/schemas/withdrawal.schema';
import { WithdrawalsRepository } from './withdrawals.repository';
import { WalletsRepository } from '../wallets/wallets.repository';
import { TransactionLogsRepository } from '../transaction-logs/transaction-logs.repository';

type MockOf<T> = { [K in keyof T]: jest.Mock };

describe('WithdrawalsService', () => {
  let service: WithdrawalsService;
  let connection: { startSession: jest.Mock };
  let queue: { add: jest.Mock };
  let withdrawalsRepository: MockOf<
    Pick<WithdrawalsRepository, 'findByUserAndIdempotencyKey' | 'createPending'>
  >;
  let walletsRepository: MockOf<
    Pick<WalletsRepository, 'findByUserId' | 'debitIfSufficient'>
  >;
  let transactionLogsRepository: MockOf<
    Pick<TransactionLogsRepository, 'append'>
  >;

  const userId = new Types.ObjectId().toString();
  const wallet = {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(userId),
    currency: 'INR',
    balanceMinorUnits: 10_000,
  };

  beforeEach(() => {
    const session = {
      withTransaction: jest.fn((fn: () => Promise<unknown>) => fn()),
      endSession: jest.fn(),
    };
    connection = { startSession: jest.fn().mockResolvedValue(session) };
    queue = { add: jest.fn().mockResolvedValue(undefined) };
    withdrawalsRepository = {
      findByUserAndIdempotencyKey: jest.fn(),
      createPending: jest.fn(),
    };
    walletsRepository = {
      findByUserId: jest.fn().mockResolvedValue(wallet),
      debitIfSufficient: jest.fn(),
    };
    transactionLogsRepository = { append: jest.fn() };

    service = new WithdrawalsService(
      connection as unknown as Connection,
      queue as unknown as Queue,
      withdrawalsRepository as unknown as WithdrawalsRepository,
      walletsRepository as unknown as WalletsRepository,
      transactionLogsRepository as unknown as TransactionLogsRepository,
    );
  });

  it('returns the existing withdrawal when the idempotency key was already used', async () => {
    const existing = {
      _id: new Types.ObjectId(),
      status: WithdrawalStatus.SUCCESS,
      amountMinorUnits: 500,
      currency: 'INR',
      reference: 'WD-existing',
    };
    withdrawalsRepository.findByUserAndIdempotencyKey.mockResolvedValue(
      existing,
    );

    const result = await service.createWithdrawal(userId, {
      amountMinorUnits: 500,
      currency: 'INR',
      destination: { type: 'upi', accountRef: 'x' },
      idempotencyKey: 'key-1',
    });

    expect(result.id).toBe(existing._id.toString());
    expect(walletsRepository.debitIfSufficient).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when the wallet does not exist', async () => {
    withdrawalsRepository.findByUserAndIdempotencyKey.mockResolvedValue(null);
    walletsRepository.findByUserId.mockResolvedValue(null);

    await expect(
      service.createWithdrawal(userId, {
        amountMinorUnits: 500,
        currency: 'INR',
        destination: { type: 'upi', accountRef: 'x' },
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('aborts the transaction with ConflictException when the atomic debit finds insufficient balance', async () => {
    withdrawalsRepository.findByUserAndIdempotencyKey.mockResolvedValue(null);
    withdrawalsRepository.createPending.mockResolvedValue({
      _id: new Types.ObjectId(),
      userId: wallet.userId,
      walletId: wallet._id,
    });
    walletsRepository.debitIfSufficient.mockResolvedValue(null); // simulates the $gte filter matching nothing

    await expect(
      service.createWithdrawal(userId, {
        amountMinorUnits: 999_999,
        currency: 'INR',
        destination: { type: 'upi', accountRef: 'x' },
      }),
    ).rejects.toThrow(ConflictException);

    expect(transactionLogsRepository.append).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('enqueues processing and logs the hold once the debit succeeds', async () => {
    const withdrawalDoc = {
      _id: new Types.ObjectId(),
      userId: wallet.userId,
      walletId: wallet._id,
      status: WithdrawalStatus.PENDING,
      amountMinorUnits: 500,
      currency: 'INR',
      reference: 'WD-1',
    };
    withdrawalsRepository.findByUserAndIdempotencyKey.mockResolvedValue(null);
    withdrawalsRepository.createPending.mockResolvedValue(withdrawalDoc);
    walletsRepository.debitIfSufficient.mockResolvedValue({
      balanceMinorUnits: 9_500,
    });

    const result = await service.createWithdrawal(userId, {
      amountMinorUnits: 500,
      currency: 'INR',
      destination: { type: 'upi', accountRef: 'x' },
      idempotencyKey: 'key-2',
    });

    expect(result.status).toBe(WithdrawalStatus.PENDING);
    expect(transactionLogsRepository.append).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      expect.any(String),
      { withdrawalId: withdrawalDoc._id.toString() },
      expect.objectContaining({ jobId: withdrawalDoc._id.toString() }),
    );
  });
});
