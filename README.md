# Secure & Scalable Payment Withdrawal Module

A concurrency-safe wallet withdrawal system built with NestJS, MongoDB (Mongoose), and BullMQ —
designed to survive thousands of simultaneous withdrawal requests against the same wallet without
ever allowing the balance to go negative, without losing or double-applying an update, and without
leaving a partial write behind if something fails midway.

## Table of contents

- [Why NestJS](#why-nestjs)
- [Architecture](#architecture)
- [Data model](#data-model)
- [The withdrawal lifecycle](#the-withdrawal-lifecycle)
- [Concurrency & race-condition handling](#concurrency--race-condition-handling)
- [Idempotency](#idempotency)
- [Security](#security)
- [Scalability & reliability](#scalability--reliability)
- [Running the project](#running-the-project)
- [Manually exercising the API](#manually-exercising-the-api)
- [Assumptions & scope](#assumptions--scope)
- [What I'd do differently for a real production rollout](#what-id-do-differently-for-a-real-production-rollout)

## Why NestJS

The task explicitly asks for "proper separation of concerns (Controller, Service, Repository,
etc.)". NestJS's module/DI system enforces that shape rather than relying on convention, and its
guards/pipes/interceptors map directly onto the security requirements (auth guards, validation
pipes, global exception filters). It's still plain Node.js + Mongoose underneath — Nest is the
wiring, not a departure from the mandated stack.

## Architecture

```
src/
  common/            cross-cutting: middleware, pipes, filters, decorators
  config/            typed env configuration
  database/
    schemas/         Mongoose schemas (users, wallets, withdrawals, transaction_logs)
    seeds/           local dev seed script
  modules/
    auth/            register/login, JWT issuance & validation
    users/           user lookup (repository only, no public CRUD surface)
    wallets/         balance read, atomic debit/credit repository methods
    withdrawals/     withdrawal creation (controller/service/repository)
    transaction-logs/  append-only ledger writer
    queue/           BullMQ queue registration + worker (consumer) + mocked gateway
```

Each domain module exposes a `*.repository.ts` (the only place that touches Mongoose models) and a
`*.service.ts` (business rules, transactions, orchestration). Controllers are thin — validation and
auth happen in guards/pipes before the controller method body runs.

**Producer/consumer split.** `WithdrawalsModule` (HTTP-facing, enqueues jobs) and
`WithdrawalProcessorModule` (BullMQ worker, dequeues and settles jobs) both depend on a shared,
dependency-free `QueueModule` that only registers the BullMQ connection and queue. This avoids a
circular import between the module that creates withdrawals and the module that processes them —
each can be deployed and scaled as a separate process later (see
[Scalability](#scalability--reliability)).

## Data model

All monetary amounts are stored as **integers in the currency's minor unit** (paise/cents), never
as floats — this eliminates an entire class of floating-point rounding bugs in a financial system.

**`users`**
- `email` (unique, indexed), `passwordHash` (bcrypt, 12 rounds, `select: false` by default), `status`

**`wallets`**
- `userId` (unique, indexed — one wallet per user in this scope)
- `balanceMinorUnits` (integer, `min: 0` at the schema level as a last-line-of-defense constraint)
- `version` (incremented on every mutation — a secondary optimistic-concurrency signal, see below)

**`withdrawals`**
- `userId`, `walletId`, `amountMinorUnits`, `currency`, `destination` (whitelisted shape)
- `status`: `pending → processing → success | failed`
- `idempotencyKey` — unique **compound index** on `(userId, idempotencyKey)`
- `reference` — globally unique external-facing reference, independent of Mongo's `_id`
- `attempts`, `failureReason`, `processedAt`

**`transaction_logs`** (the audit ledger — see below)
- `userId`, `walletId`, `withdrawalId`, `type`, `status`
- `amountMinorUnits`, `balanceBeforeMinorUnits`, `balanceAfterMinorUnits`, `currency`
- `referenceId` (correlates back to the withdrawal `reference`), `metadata`

### Why a separate `transaction_logs` collection instead of an embedded history array

An embedded array on the wallet document would grow unboundedly and would contend with the very
document every concurrent withdrawal is trying to lock/update — the opposite of what you want under
load. A separate, insert-only collection means the hot path (`wallets.findOneAndUpdate`) touches the
smallest possible document, while the audit trail scales independently and can be moved to
cold storage or a separate replica for reporting without touching the transactional path.

**Immutability is enforced, not just assumed.** No service in the codebase ever calls
`updateOne`/`deleteOne`/etc. on `transaction_logs` — and as defense-in-depth,
[`transaction-log.schema.ts`](src/database/schemas/transaction-log.schema.ts) registers Mongoose
`pre` hooks on every mutating query method that unconditionally throw. If a future change
accidentally tries to edit a ledger row, it fails loudly instead of silently corrupting the audit
trail.

## The withdrawal lifecycle

```
POST /withdrawals
   │
   ├─ idempotency check (userId + idempotencyKey) ─── already exists? → return existing record, no-op
   │
   ├─ [Mongo transaction: create withdrawal (pending) + atomic conditional debit + ledger "hold" entry]
   │        └─ if the conditional debit matches zero documents → abort transaction → 409 Conflict
   │
   ├─ enqueue BullMQ job { withdrawalId }
   │
   └─ 202 Accepted { id, status: "pending", reference }

BullMQ worker (WithdrawalProcessor)
   │
   ├─ atomically claim: pending → processing (no-op if already claimed/terminal)
   ├─ call mocked payment gateway
   │
   ├─ success → [transaction: mark success + ledger "success" entry]
   │
   └─ failure → [transaction: compensating credit back to wallet
                              + mark failed + ledger "reversal" entry]
```

Funds are **debited at request time** (the "hold"), not at eventual gateway success. This is a
deliberate choice: the money must be unavailable to any other concurrent request the instant the
withdrawal is accepted, otherwise two concurrent requests could both read a sufficient balance
before either one debits it (the classic lost-update race). If the (mocked) gateway later fails,
the hold is reversed with an equal-and-opposite **compensating transaction** — the ledger records
both the original hold and the reversal, so the audit trail shows exactly what happened and when,
rather than silently rewriting the balance back.

## Concurrency & race-condition handling

This is the most important part of the assessment, so here is the actual mechanism, not just the
name of a MongoDB feature.

### The real guard: an atomic conditional update

```ts
// wallets.repository.ts
async debitIfSufficient(userId, amountMinorUnits, session) {
  return this.walletModel.findOneAndUpdate(
    { userId, balanceMinorUnits: { $gte: amountMinorUnits } },
    { $inc: { balanceMinorUnits: -amountMinorUnits, version: 1 } },
    { new: false, session },
  ).exec();
}
```

MongoDB evaluates the filter (`balanceMinorUnits: { $gte: amount }`) and applies the `$inc` in a
single atomic document operation at the storage layer. If two requests race for the same wallet,
the second `findOneAndUpdate` simply **matches zero documents** once the first has already brought
the balance below the requested amount — it does not overwrite the first update, and it cannot read
a stale balance, because there is no separate read-then-write from application code at all. This is
what actually prevents overdraft and lost updates; it is true even without a transaction and even on
a single unsharded replica set.

I verified this empirically, not just by reasoning about it: firing 200 concurrent withdrawal
requests for a single wallet with a balance that can only cover 10 of them resulted in **exactly 10**
successes and 190 clean `409 Conflict` rejections, with the final balance matching to the last
minor unit — see [Manually exercising the API](#manually-exercising-the-api) for the reproduction
approach.

### The transaction: atomicity across documents, not the race guard itself

Each withdrawal touches three collections (`withdrawals`, `wallets`, `transaction_logs`). A MongoDB
multi-document ACID transaction (`session.withTransaction`) wraps all three writes so that either
all of them commit or none do — there is no window where a withdrawal row exists without a
corresponding debit, or a debit happened without a ledger entry. The transaction is what gives
**all-or-nothing durability**; the `$gte` filter above is what gives **race safety**. Conflating the
two is a common mistake: a transaction alone does not stop two concurrent transactions from both
reading balance=100, both deciding they can debit 80, and both committing — you'd need `serializable`
isolation (not available in MongoDB) or an explicit conditional write, which is exactly what
`debitIfSufficient` provides.

### The `version` field: a secondary signal, not the load-bearing mechanism

`wallets.version` increments on every mutation. It isn't required for correctness here (the `$gte`
filter is sufficient on its own), but it's cheap to keep and useful for observability — a spike in
`version` deltas per unit time is a direct signal of contention on a specific wallet, and it leaves a
door open to classic optimistic-locking (`findOneAndUpdate({ _id, version: v }, ...)`) if a future
change needs to condition an update on more than just the balance.

### Idempotent job processing

BullMQ has **at-least-once** delivery semantics — a worker crash after processing but before
acknowledging can cause the same job to be redelivered. `WithdrawalsRepository.claimForProcessing`
guards against this the same way the wallet debit does: `findOneAndUpdate({ _id, status: PENDING },
{ $set: { status: PROCESSING } })`. A redelivered job for a withdrawal that's already
`processing`/`success`/`failed` matches nothing and the worker simply returns — no double gateway
call, no double ledger entry.

### Why not pessimistic row locks?

MongoDB has no native row-lock primitive comparable to `SELECT ... FOR UPDATE`. Emulating one (e.g.
a `locked: true` flag + polling) would serialize all withdrawals for a wallet through a
lock/unlock cycle and add latency and a whole new failure mode (stuck locks after a crash) for no
correctness benefit over the atomic conditional update — which achieves the same single-writer
guarantee at the storage layer, for free, on every write.

## Idempotency

Clients may supply an `Idempotency-Key` header (or `idempotencyKey` body field as a fallback) with
a withdrawal request. It is stored with a **unique compound index** on `(userId, idempotencyKey)`.
If the same key is replayed — a retried request after a timeout, a double-tap on a client, an
at-least-once redelivery upstream of this API — the service looks the record up before doing any
wallet mutation and returns the original withdrawal's current state instead of creating a second
one. This is checked and enforced by the database (unique index), not just by an application-level
`if` — a duplicate insert attempt would throw a Mongo duplicate-key error even under a race between
two identical concurrent requests, which the service also handles gracefully.

## Security

| Threat | Mitigation |
|---|---|
| SQL/NoSQL injection | Mongoose only ever builds queries from typed, validated DTO fields — request bodies are never spread into a query object. `SanitizeMongoMiddleware` additionally strips any `$`-prefixed or dotted key from `body`/`query` on every request as defense-in-depth against operator injection (e.g. `{"email": {"$gt": ""}}`). `class-validator`'s `@IsEmail`/`@IsString`/etc. also reject non-string payloads outright, which alone defeats most NoSQL operator-injection payloads (they arrive as objects, not strings). |
| Mass assignment | Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` — any field not declared on the DTO is rejected with `400 Bad Request`, not silently dropped. `userId` is **never** accepted from the request body anywhere in the API; it is always read from the verified JWT (`@CurrentUser('userId')`). |
| Data tampering (amount/user_id) | Amount is strictly typed (`@IsInt`, `@IsPositive`, `@Max`) and expressed in minor units to avoid float coercion tricks. `userId` tampering is structurally impossible since it's derived from the signed JWT, never from client input. |
| Replay / duplicate requests | Idempotency key + unique index (see above). Rate limiting (`@nestjs/throttler`, 10 withdrawal requests/min/IP) bounds brute-force replay attempts. |
| Auth | JWT (HS256, 1h expiry) issued on login; passwords hashed with bcrypt (12 rounds). `JwtStrategy` re-checks the user's `status` on every request — a suspended/blocked user's existing token stops working immediately, not just at next login. |
| Transport/headers | `helmet()` sets standard security headers (HSTS, no-sniff, frame-deny, etc.). CORS is closed by default (`CORS_ORIGIN` env-gated allowlist). |
| Error leakage | A global exception filter returns a fixed `{statusCode, message}` shape for unhandled exceptions and logs the real stack server-side only — no stack traces, driver error messages, or internal paths ever reach the client. |
| Invalid/forged IDs | `ObjectIdPipe` rejects any `:id` route param that isn't a syntactically valid ObjectId before it reaches a query, rather than letting Mongoose throw a raw cast error. |

### A note on the `multer`/`@nestjs/platform-express` advisory

`npm audit` flags a high-severity DoS advisory in `multer`, pulled in transitively by
`@nestjs/platform-express`. This API has no file-upload endpoints and never mounts multer, so the
advisory's attack surface (malformed multipart bodies) doesn't apply here — it's a transitive
dependency of the HTTP adapter, not something this code exercises. Documenting it here rather than
silently ignoring `npm audit` output.

## Scalability & reliability

- **Horizontal scalability**: the API is stateless (JWT auth, no server-side sessions) — any number
  of instances can sit behind a load balancer. The BullMQ worker is a separate consumer
  (`WithdrawalProcessorModule`) that can run in-process (as wired here) or be extracted into its own
  deployable that scales independently of the HTTP tier by pointing it at the same Redis instance.
- **Background processing**: withdrawal settlement runs asynchronously via BullMQ so the HTTP
  request only pays for the fast, transactional "accept and hold funds" step (`202 Accepted`) — not
  for gateway latency.
- **Safe retries**: BullMQ jobs are configured with `attempts: 5` and exponential backoff. Because
  `claimForProcessing` is itself an atomic conditional update, a retried/redelivered job for an
  already-settled withdrawal is a safe no-op (see [Idempotent job processing](#idempotent-job-processing)).
- **Extendable to a real gateway**: `MockPaymentGatewayService` is the single seam a real
  integration (bank transfer API, UPI, card network) would replace — it returns a
  `{success, gatewayReference, failureReason}` shape that the processor already handles for both
  outcomes, including the compensating-reversal path on failure.
- **Indexing**: `users.email` (unique), `wallets.userId` (unique), `withdrawals.userId`,
  `withdrawals.status`, `withdrawals.(userId, idempotencyKey)` (unique compound),
  `withdrawals.reference` (unique), `transaction_logs.userId`, `.walletId`, `.withdrawalId`,
  `.referenceId` — every field this app actually queries or enforces uniqueness on is indexed.

## Running the project

Requires Docker (for MongoDB as a single-node replica set + Redis) and Node.js 22.

```bash
cp .env.example .env
docker compose up -d        # starts Mongo (replica set rs0) and Redis, waits for health checks
npm install
npm run seed                 # creates alice@example.com / bob@example.com, password: Password123
npm run build
npm run start:prod           # or: npm run start:dev
```

The API listens on `http://localhost:3000` (override with `PORT`). All routes are versioned under
`/v1`.

Run the test suite:

```bash
npm test
```

### Why a replica set for a local single-node MongoDB

MongoDB multi-document transactions (`session.withTransaction`) require a replica set — even a
single-node one — because they're implemented on top of the oplog. `docker-compose.yml` starts
`mongod --replSet rs0` and its healthcheck calls `rs.initiate()` on first boot, so no manual setup
step is needed.

## Manually exercising the API

```bash
# Login with a seeded user
curl -X POST localhost:3000/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"Password123"}'
# -> { "accessToken": "...", "tokenType": "Bearer" }

TOKEN=<paste accessToken>

curl localhost:3000/v1/wallets/me -H "Authorization: Bearer $TOKEN"

curl -X POST localhost:3000/v1/withdrawals -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: my-unique-key-1' \
  -d '{"amountMinorUnits":10000,"currency":"INR","destination":{"type":"upi","accountRef":"alice@upi"}}'
# -> 202 { "id": "...", "status": "pending", "reference": "WD-..." }

curl localhost:3000/v1/withdrawals/<id> -H "Authorization: Bearer $TOKEN"
# poll until status is "success" or "failed" (the mock gateway settles in ~200-500ms)
```

To reproduce the concurrency guarantee under load: fire N concurrent `POST /withdrawals` requests
for one user with an amount that only some of them can afford, and confirm (a) the number of
`202`s never exceeds `floor(startingBalance / amount)`, and (b) the final balance is never negative.
This is exactly what was used to validate the atomic-debit guard during development — 200
concurrent requests against a wallet that could only afford 10 produced exactly 10 successes, 190
`409 Conflict`s, and a final balance that reconciled to the last minor unit. (Note: the withdrawal
endpoint is rate-limited to 10 requests/minute/IP in normal operation — raise `@Throttle(...)` on
`WithdrawalsController.create` temporarily if reproducing this with a single-IP burst test.)

## Assumptions & scope

- **One wallet per user, single currency per wallet.** Multi-currency wallets or multiple wallets
  per user (e.g. separate "main" and "savings") would need a `walletId` in the request instead of
  deriving it from `userId`, but the same atomic-debit pattern applies unchanged per wallet.
  Cross-wallet/cross-currency transfers are out of scope.
  Note: `withdrawals.walletId` and `transaction_logs.walletId` are already present in the schema for
  this reason — the fields exist so a future multi-wallet change doesn't require a migration, even
  though today they're always derived from `userId`.
- **The payment gateway is fully mocked** (`MockPaymentGatewayService`), per the assessment's
  explicit instruction. It simulates latency (200-500ms) and a ~10% failure rate so the
  success/failure and reversal code paths are both exercised in normal use, not just in tests.
- **No admin/reconciliation UI or endpoints.** The `transaction_logs` collection is designed to
  support reconciliation (before/after balance, reference IDs, immutability), but building the
  reporting/export tooling on top of it was treated as out of scope for a backend module task.
- **JWT secret and other env values in `.env.example` are development placeholders**, not intended
  for any real deployment.
- **Deposits/top-ups aren't a first-class feature** — the seed script credits wallets directly for
  local testing, and `WalletsRepository.creditForReversal` exists solely to reverse a failed
  withdrawal's hold. A real deposit flow would be a symmetrical addition, not a redesign.
- **Rate limiting is per-IP**, not per-user, since it's provided by `@nestjs/throttler`'s default
  IP-based tracker. Behind a NAT/shared egress IP this under-counts distinct users; a per-`userId`
  throttle key would be a small follow-up change.

## What I'd do differently for a real production rollout

- Move the BullMQ worker into its own deployable process/container so the API tier and the
  settlement tier scale independently (the module split already makes this a config change, not a
  rewrite).
- Add a dead-letter queue / alerting path for withdrawals that exhaust all 5 BullMQ retry attempts
  still `processing` — right now they'd sit there for manual investigation, which is acceptable for
  an assessment but not for real money.
- Add structured/correlated logging (request ID propagated through to the worker) and metrics
  (withdrawal success rate, gateway latency, contention rate via `wallet.version` deltas) — the
  `Logger` calls throughout are deliberately placed at the decision points this would hook into.
- Consider Decimal128 or a fixed-point library instead of a plain JS integer for
  `balanceMinorUnits` if amounts ever need to exceed `Number.MAX_SAFE_INTEGER` minor units, or
  denominations with more than 2-3 fractional digits.
- Shard `wallets` by `userId` (already the natural shard key) if a single replica set's write
  throughput ever becomes the bottleneck — the atomic-debit pattern is shard-compatible unchanged,
  since every write filters and updates by `userId`.
