import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type WalletDocument = Document & Wallet;

@Schema({ timestamps: true, collection: 'wallets' })
export class Wallet {
  _id: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
    index: true,
  })
  userId: Types.ObjectId;

  /**
   * Balance stored as an integer in the currency's smallest unit (e.g. paise/cents)
   * to avoid floating point rounding errors. Never store as a float.
   */
  @Prop({ required: true, default: 0, min: 0 })
  balanceMinorUnits: number;

  @Prop({ required: true, default: 'INR' })
  currency: string;

  /** Optimistic-concurrency guard, incremented on every balance mutation. */
  @Prop({ required: true, default: 0 })
  version: number;
}

export const WalletSchema = SchemaFactory.createForClass(Wallet);
