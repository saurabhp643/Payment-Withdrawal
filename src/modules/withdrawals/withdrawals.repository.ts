import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  Withdrawal,
  WithdrawalDocument,
  WithdrawalStatus,
} from '../../database/schemas/withdrawal.schema';

@Injectable()
export class WithdrawalsRepository {
  constructor(
    @InjectModel(Withdrawal.name)
    private readonly withdrawalModel: Model<WithdrawalDocument>,
  ) {}

  async createPending(
    data: {
      userId: Types.ObjectId;
      walletId: Types.ObjectId;
      amountMinorUnits: number;
      currency: string;
      destination: Record<string, string>;
      idempotencyKey: string;
      reference: string;
    },
    session: ClientSession,
  ): Promise<WithdrawalDocument> {
    const [doc] = await this.withdrawalModel.create(
      [{ ...data, status: WithdrawalStatus.PENDING }],
      { session },
    );
    return doc;
  }

  async findByUserAndIdempotencyKey(
    userId: Types.ObjectId,
    idempotencyKey: string,
  ): Promise<WithdrawalDocument | null> {
    return this.withdrawalModel.findOne({ userId, idempotencyKey }).exec();
  }

  async findById(
    id: string | Types.ObjectId,
  ): Promise<WithdrawalDocument | null> {
    return this.withdrawalModel.findById(id).exec();
  }

  /**
   * Atomically claims a PENDING withdrawal for processing by flipping it to
   * PROCESSING only if it is still PENDING. This is the guard that makes the
   * worker safe against BullMQ at-least-once delivery / duplicate job pickup:
   * if two workers race on the same job, only one findOneAndUpdate matches.
   */
  async claimForProcessing(
    id: Types.ObjectId,
  ): Promise<WithdrawalDocument | null> {
    return this.withdrawalModel
      .findOneAndUpdate(
        { _id: id, status: WithdrawalStatus.PENDING },
        {
          $set: { status: WithdrawalStatus.PROCESSING },
          $inc: { attempts: 1 },
        },
        { new: true },
      )
      .exec();
  }

  async markSuccess(
    id: Types.ObjectId,
    session: ClientSession,
  ): Promise<WithdrawalDocument | null> {
    return this.withdrawalModel
      .findOneAndUpdate(
        { _id: id, status: WithdrawalStatus.PROCESSING },
        { $set: { status: WithdrawalStatus.SUCCESS, processedAt: new Date() } },
        { new: true, session },
      )
      .exec();
  }

  async markFailed(
    id: Types.ObjectId,
    reason: string,
    session: ClientSession,
  ): Promise<WithdrawalDocument | null> {
    return this.withdrawalModel
      .findOneAndUpdate(
        { _id: id, status: WithdrawalStatus.PROCESSING },
        {
          $set: {
            status: WithdrawalStatus.FAILED,
            failureReason: reason,
            processedAt: new Date(),
          },
        },
        { new: true, session },
      )
      .exec();
  }
}
