import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type WithdrawalDocument = Document & Withdrawal;

export enum WithdrawalStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCESS = 'success',
  FAILED = 'failed',
}

@Schema({ timestamps: true, collection: 'withdrawals' })
export class Withdrawal {
  _id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: Types.ObjectId;

  @Prop({ required: true, min: 1 })
  amountMinorUnits: number;

  @Prop({ required: true })
  currency: string;

  /** Free-form destination descriptor for the (mocked) payout gateway, e.g. bank/UPI ref. */
  @Prop({ type: Object, required: true })
  destination: Record<string, string>;

  @Prop({
    type: String,
    enum: WithdrawalStatus,
    default: WithdrawalStatus.PENDING,
    index: true,
  })
  status: WithdrawalStatus;

  /**
   * Client-supplied idempotency key, unique per user. Enforced via a compound
   * unique index so retried/duplicate requests never create a second withdrawal.
   */
  @Prop({ required: true })
  idempotencyKey: string;

  @Prop()
  failureReason?: string;

  @Prop({ default: 0 })
  attempts: number;

  @Prop()
  processedAt?: Date;

  @Prop({ required: true, unique: true })
  reference: string;
}

export const WithdrawalSchema = SchemaFactory.createForClass(Withdrawal);

WithdrawalSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
