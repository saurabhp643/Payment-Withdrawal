export interface AppConfig {
  port: number;
  mongoUri: string;
  redisHost: string;
  redisPort: number;
  jwt: {
    secret: string;
    expiresIn: string;
  };
  throttle: {
    ttlMs: number;
    limit: number;
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  mongoUri:
    process.env.MONGO_URI ??
    'mongodb://localhost:27017/withdrawal_module?replicaSet=rs0',
  redisHost: process.env.REDIS_HOST ?? 'localhost',
  redisPort: parseInt(process.env.REDIS_PORT ?? '6379', 10),
  jwt: {
    secret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
  },
  throttle: {
    ttlMs: parseInt(process.env.THROTTLE_TTL_MS ?? '60000', 10),
    limit: parseInt(process.env.THROTTLE_LIMIT ?? '30', 10),
  },
});
