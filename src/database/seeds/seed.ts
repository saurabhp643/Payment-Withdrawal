import mongoose from 'mongoose';
import * as bcrypt from 'bcrypt';
import { UserSchema } from '../schemas/user.schema';
import { WalletSchema } from '../schemas/wallet.schema';

/**
 * Idempotent local dev seed: creates two demo users with funded wallets.
 * Run with: npm run seed
 */
async function seed() {
  const uri =
    process.env.MONGO_URI ??
    'mongodb://localhost:27017/withdrawal_module?replicaSet=rs0';
  await mongoose.connect(uri);

  const UserModel = mongoose.model('User', UserSchema);
  const WalletModel = mongoose.model('Wallet', WalletSchema);

  const demoUsers = [
    {
      email: 'alice@example.com',
      password: 'Password123',
      fullName: 'Alice Demo',
      balanceMinorUnits: 10_000_00,
    },
    {
      email: 'bob@example.com',
      password: 'Password123',
      fullName: 'Bob Demo',
      balanceMinorUnits: 500_00,
    },
  ];

  for (const demo of demoUsers) {
    const existing = await UserModel.findOne({ email: demo.email });
    if (existing) {
      console.log(`Skipping ${demo.email}, already exists`);
      continue;
    }

    const passwordHash = await bcrypt.hash(demo.password, 12);
    const user = await UserModel.create({
      email: demo.email,
      passwordHash,
      fullName: demo.fullName,
    });
    await WalletModel.create({
      userId: user._id,
      balanceMinorUnits: demo.balanceMinorUnits,
      currency: 'INR',
    });
    console.log(
      `Seeded ${demo.email} with balance ${demo.balanceMinorUnits} minor units (password: ${demo.password})`,
    );
  }

  await mongoose.disconnect();
}

seed()
  .then(() => {
    console.log('Seeding complete');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Seeding failed', err);
    process.exit(1);
  });
