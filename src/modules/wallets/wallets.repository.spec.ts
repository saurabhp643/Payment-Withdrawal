import { ClientSession, Model } from 'mongoose';
import { Types } from 'mongoose';
import { WalletsRepository } from './wallets.repository';
import { WalletDocument } from '../../database/schemas/wallet.schema';

describe('WalletsRepository', () => {
  it('debitIfSufficient filters on balanceMinorUnits >= amount so the DB — not app code — enforces no-overdraft', async () => {
    const exec = jest.fn().mockResolvedValue(null);
    const findOneAndUpdate = jest.fn().mockReturnValue({ exec });
    const model = { findOneAndUpdate } as unknown as Model<WalletDocument>;

    const repository = new WalletsRepository(model);
    const userId = new Types.ObjectId();
    const fakeSession = {} as ClientSession;

    await repository.debitIfSufficient(userId, 500, fakeSession);

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { userId, balanceMinorUnits: { $gte: 500 } },
      { $inc: { balanceMinorUnits: -500, version: 1 } },
      { new: false, session: fakeSession },
    );
  });
});
