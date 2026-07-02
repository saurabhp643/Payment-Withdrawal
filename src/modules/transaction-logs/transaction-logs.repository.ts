import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import {
  TransactionLog,
  TransactionLogDocument,
  TransactionStatus,
  TransactionType,
} from '../../database/schemas/transaction-log.schema';
import { Types } from 'mongoose';

export interface AppendLogInput {
  userId: Types.ObjectId;
  walletId: Types.ObjectId;
  withdrawalId?: Types.ObjectId;
  type: TransactionType;
  status: TransactionStatus;
  amountMinorUnits: number;
  balanceBeforeMinorUnits: number;
  balanceAfterMinorUnits: number;
  currency: string;
  referenceId: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class TransactionLogsRepository {
  constructor(
    @InjectModel(TransactionLog.name)
    private readonly logModel: Model<TransactionLogDocument>,
  ) {}

  /** Appends one immutable ledger row. Never call update/delete on this collection. */
  async append(
    entry: AppendLogInput,
    session: ClientSession,
  ): Promise<TransactionLogDocument> {
    const [doc] = await this.logModel.create([entry], { session });
    return doc;
  }
}
