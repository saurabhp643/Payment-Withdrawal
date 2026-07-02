import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmptyObject,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const SUPPORTED_CURRENCIES = ['INR', 'USD'] as const;
const SUPPORTED_DESTINATION_TYPES = ['bank_account', 'upi'] as const;

/**
 * Explicit whitelist for the destination payload. Only these two fields are
 * ever read — arbitrary extra keys sent by a client are stripped by the
 * global ValidationPipe's whitelist:true option, not merely ignored here.
 */
export class WithdrawalDestinationDto {
  @IsIn(SUPPORTED_DESTINATION_TYPES)
  type: (typeof SUPPORTED_DESTINATION_TYPES)[number];

  @IsString()
  @MaxLength(64)
  accountRef: string;
}

export class CreateWithdrawalDto {
  // amount is expressed in minor units (paise/cents) to keep the API precision-safe end to end.
  @IsInt()
  @IsPositive()
  @Max(100_000_000)
  amountMinorUnits: number;

  @IsIn(SUPPORTED_CURRENCIES)
  currency: (typeof SUPPORTED_CURRENCIES)[number];

  @IsNotEmptyObject()
  @ValidateNested()
  @Type(() => WithdrawalDestinationDto)
  destination: WithdrawalDestinationDto;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}
