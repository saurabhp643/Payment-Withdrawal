import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type TransactionLogDocument = Document & TransactionLog;

export enum TransactionType {
  WITHDRAWAL_HOLD = 'withdrawal_hold',
  WITHDRAWAL_SUCCESS = 'withdrawal_success',
  WITHDRAWAL_REVERSAL = 'withdrawal_reversal',
  DEPOSIT = 'deposit',
}

export enum TransactionStatus {
  SUCCESS = 'success',
  FAILED = 'failed',
}

/**
 * Insert-only, immutable ledger. No update/delete paths exist anywhere in the
 * app for this collection — every balance mutation appends exactly one row.
 * A pre-hook additionally blocks updateOne/deleteOne at the schema level as
 * defense-in-depth against a future accidental mutation.
 */
@Schema({ timestamps: true, collection: 'transaction_logs' })
export class TransactionLog {
  _id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true, index: true })
  walletId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Withdrawal', index: true })
  withdrawalId?: Types.ObjectId;

  @Prop({ type: String, enum: TransactionType, required: true })
  type: TransactionType;

  @Prop({ type: String, enum: TransactionStatus, required: true })
  status: TransactionStatus;

  @Prop({ required: true })
  amountMinorUnits: number;

  @Prop({ required: true })
  balanceBeforeMinorUnits: number;

  @Prop({ required: true })
  balanceAfterMinorUnits: number;

  @Prop({ required: true })
  currency: string;

  /** Unique reference correlating this ledger row back to the withdrawal/request that caused it. */
  @Prop({ required: true, index: true })
  referenceId: string;

  @Prop({ type: Object })
  metadata?: Record<string, unknown>;
}

export const TransactionLogSchema =
  SchemaFactory.createForClass(TransactionLog);

const blockMutation = function () {
  throw new Error(
    'transaction_logs is insert-only: updates and deletes are forbidden',
  );
};
TransactionLogSchema.pre('updateOne', blockMutation);
TransactionLogSchema.pre('updateMany', blockMutation);
TransactionLogSchema.pre('findOneAndUpdate', blockMutation);
TransactionLogSchema.pre('deleteOne', blockMutation);
TransactionLogSchema.pre('deleteMany', blockMutation);
TransactionLogSchema.pre('findOneAndDelete', blockMutation);
