import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Wallet, WalletDocument } from '../../database/schemas/wallet.schema';

@Injectable()
export class WalletsRepository {
  constructor(
    @InjectModel(Wallet.name)
    private readonly walletModel: Model<WalletDocument>,
  ) {}

  async createForUser(
    userId: Types.ObjectId,
    initialBalanceMinorUnits = 0,
  ): Promise<WalletDocument> {
    return this.walletModel.create({
      userId,
      balanceMinorUnits: initialBalanceMinorUnits,
    });
  }

  async findByUserId(
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<WalletDocument | null> {
    return this.walletModel
      .findOne({ userId })
      .session(session ?? null)
      .exec();
  }

  /**
   * Atomically debits a wallet iff it currently holds enough balance.
   *
   * The `balanceMinorUnits: { $gte: amount }` filter is evaluated and applied
   * by MongoDB in a single atomic document operation — this is what actually
   * prevents overdraft/lost-update under concurrency, independent of the
   * surrounding multi-document transaction. Two concurrent debits for the
   * same wallet can never both succeed if the balance only covers one of them,
   * because the second `findOneAndUpdate` simply matches zero documents.
   *
   * The `version` bump is a secondary optimistic-concurrency signal, useful
   * for detecting/logging contention; it is not required for correctness here
   * since the $gte filter alone is race-safe.
   */
  async debitIfSufficient(
    userId: Types.ObjectId,
    amountMinorUnits: number,
    session: ClientSession,
  ): Promise<WalletDocument | null> {
    return this.walletModel
      .findOneAndUpdate(
        { userId, balanceMinorUnits: { $gte: amountMinorUnits } },
        { $inc: { balanceMinorUnits: -amountMinorUnits, version: 1 } },
        { new: false, session },
      )
      .exec();
  }

  async creditForReversal(
    userId: Types.ObjectId,
    amountMinorUnits: number,
    session: ClientSession,
  ): Promise<WalletDocument | null> {
    return this.walletModel
      .findOneAndUpdate(
        { userId },
        { $inc: { balanceMinorUnits: amountMinorUnits, version: 1 } },
        { new: true, session },
      )
      .exec();
  }
}
