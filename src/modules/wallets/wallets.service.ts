import { Injectable, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { WalletsRepository } from './wallets.repository';

@Injectable()
export class WalletsService {
  constructor(private readonly walletsRepository: WalletsRepository) {}

  async getBalance(userId: string) {
    const wallet = await this.walletsRepository.findByUserId(
      new Types.ObjectId(userId),
    );
    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }
    return {
      balanceMinorUnits: wallet.balanceMinorUnits,
      currency: wallet.currency,
    };
  }
}
