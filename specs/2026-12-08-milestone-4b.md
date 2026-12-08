# Project Milestone 4 Part B: Scalable Status Processing

> **AI usage for this milestone is Level 3 — Partner** (see the [AI Usage Level Definitions](https://cs.byu.edu/department/ai-policy)), an exception to the course default of Level 1.

In this milestone you will complete the asynchronous, scalable status-processing pipeline for your server and verify the end-to-end post-status flow with an automated integration test. Building on the DynamoDB DAOs, S3 image uploads, and authentication from Milestone 4A, you will decouple feed fanout from the synchronous `PostStatus` request path using two AWS SQS queues and worker Lambda functions so that posting a status succeeds in under 1 second even for authors with 10,000+ followers.

---

## 1. Official Requirements

### Scalable Status Processing

Design and implement the status-posting pipeline to meet the following performance requirements:

1. **Fast Post Latency**: The perceived latency of the create new status operation (from the perspective of the author) must be **less than 1 second**.
2. **Bounded Fanout Time**: When a new status is created, that status must be visible in the feeds of all followers of the author **within 120 seconds**, for authors with up to **10,000 followers**.
3. **Fast Feed Reads**: Each page of a user's feed must be returned in **less than 1 second**, from the perspective of the user.

To meet these performance requirements:

1. **Write-Time Fanout**: When a new status is posted, the feed of each follower is updated at write-time (pre-computed in the `feed` table) rather than assembled at read-time.
2. **Two-Stage SQS Pipeline**: Use **two AWS SQS queues** (and corresponding worker Lambda functions) to asynchronously process feed updates.
3. **WCU Cap**: The `feed` DynamoDB table must be configured with **no more than 100 WCUs**.

### Database Seeding (10,000+ Followers)

For testing and passing off:
- Create **~10,000 test users** and add follow relationships in the `follow` table so that **at least one user has 10,000 or more followers**.
- Write a batch-load script (e.g. extending or complementing `tweeter-server/scripts/seed-data.ts`) using DynamoDB `BatchWriteCommand` (up to 25 items per batch) to populate the `user` and `follow` tables efficiently.
- Generated users do not need unique profile pictures (reusing a single default image URL is fine).
- Temporarily increase the WCU settings on `user` and `follow` (and `follow_index` GSI) while running the load script (e.g., to 200 WCU), then **decrease them back to 1–5 WCU** immediately after seeding.

### Automated Testing

#### New Automated Integration Test
Using **Jest** and **ts-mockito**, write an automated integration test in `tweeter-web/test/` that verifies a posted status is persisted to the user's story on the live server:

1. **Login a user**: Authenticate via `ServerFacade` or `AuthService` to obtain a valid `AuthToken` and `User`.
2. **Post a status**: Call `PostStatusPresenter.submitPost(...)` with a mocked/spied `PostStatusView`.
3. **Verify UI feedback**: Verify that the success message was displayed to the user via `view.displayInfoMessage(...)`.
   > [!NOTE]
   > The assignment prompt refers to `"Successfully Posted!"`, while `PostStatusPresenter` in `tweeter-web/src/features/post/presenters/postStatus/PostStatusPresenters.ts` currently calls `this.view.displayInfoMessage("Status posted!", 2000)`. Verify the exact string expected/used in `PostStatusPresenter`.
4. **Verify story persistence**: Retrieve the user's story from the server (via `ServerFacade` or `StatusService`) and assert that the new status was appended with matching `post`, `user`, and `timestamp`.

#### Old Automated Tests
Milestone 3 tests that relied on fake/hard-coded backend data (such as `test/net/ServerFacade.test.ts` or `test/features/post/models.service/StatusService.test.ts`) may no longer pass against live DynamoDB data. You may update them, or delete/comment them out for this milestone.

---

## 2. Architecture & Design Blueprint

### Two-Queue Asynchronous Fanout Architecture

Currently in `tweeter-server/src/features/post/PostService.ts`, `postStatus` synchronously writes the story, queries all followers, and batch-writes to `feed`. For 10,000 followers, this synchronous loop exceeds API Gateway's 29-second timeout and the 1-second latency requirement.

In Milestone 4B, `PostService.postStatus` is decoupled into three stages connected by two SQS queues:

```mermaid
flowchart LR
    Client["tweeter-web Client"] -->|"POST /status/create"| API["API Gateway"]
    API --> PostLambda["postStatusFunction"]
    PostLambda -->|"1. PutItem"| StoryDB[("story Table")]
    PostLambda -->|"2. SendMessage"| Q1["SQS: PostStatusQueue"]
    PostLambda -->|"3. Return 200 (< 1s)"| Client

    Q1 -->|"SQS Trigger"| FetcherLambda["followFetcherFunction"]
    FetcherLambda -->|"Query follow_index"| FollowDB[("follow Table")]
    FetcherLambda -->|"Enqueue follower batches"| Q2["SQS: FeedUpdateQueue"]

    Q2 -->|"SQS Trigger (concurrent)"| UpdaterLambda["feedUpdaterFunction"]
    UpdaterLambda -->|"BatchWrite (25 items/batch)"| FeedDB[("feed Table <= 100 WCU")]
```

### Sequence Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant PS as postStatusFunction
    participant ST as story Table
    participant Q1 as PostStatusQueue (SQS)
    participant FF as followFetcherFunction
    participant FT as follow Table (GSI)
    participant Q2 as FeedUpdateQueue (SQS)
    participant FU as feedUpdaterFunction
    participant FD as feed Table

    C->>PS: postStatus(authToken, status)
    PS->>PS: AuthorizationService.validateToken()
    PS->>ST: storyDao.putStory(status)
    PS->>Q1: sqsDao.sendPostStatusMessage(status)
    PS-->>C: 200 OK (< 1 second)

    Q1->>FF: Trigger with { status }
    loop Paginate followers (e.g. 250 per page)
        FF->>FT: socialDao.getPageOfFollowers(...)
        FF->>Q2: sqsDao.sendFeedUpdateMessage(followerAliases, status)
    end

    par Concurrent Lambda Invocations
        Q2->>FU: Trigger with { followerAliases, status }
        FU->>FD: feedDao.batchWriteFeedItems(followerAliases, status)
    end
```

---

## 3. Server & Infrastructure Design (`tweeter-server`)

### A. SQS DAO Abstraction (Following Milestone 4A Pattern)
Keep `PostService` and worker services decoupled from `@aws-sdk/client-sqs`:

- **Interface**: `src/features/post/dal/interface/IStatusQueueDao.ts` (or `ISqsDao.ts`)
  - `sendPostStatusMessage(status: Status): Promise<void>`
  - `sendFeedUpdateMessage(followerAliases: string[], status: Status): Promise<void>`
- **Implementation**: `src/features/post/dal/dao/SqsStatusQueueDao.ts`
  - Uses `SQSClient` and `SendMessageCommand` (or `SendMessageBatchCommand`) from `@aws-sdk/client-sqs`.
  - Reads queue URLs from environment variables (e.g., `POST_STATUS_QUEUE_URL`, `FEED_UPDATE_QUEUE_URL`) configured in `template.yaml`.
- **Factory**: Expose `getStatusQueueDao(): IStatusQueueDao` on `IDaoFactory` (`src/dal/interface/IDaoFactory.ts`) and `DynamoDaoFactory` (`src/dal/dao/DynamoDaoFactory.ts`).

### B. Lambda Handlers & Worker Services

1. **`PostStatus` Handler (`src/features/post/handlers/PostStatus.ts`)**
   - Calls `PostService.postStatus(authToken, status)`:
     1. Validates token & caller alias.
     2. Writes status to `story` table (`storyDao.putStory(newStatus)`).
     3. Enqueues `{ status }` onto `PostStatusQueue` (`statusQueueDao.sendPostStatusMessage(newStatus)`).
     4. Returns immediately (`< 1s`).

2. **`FollowFetcher` Worker (`src/features/post/handlers/FollowFetcher.ts`)**
   - Triggered by `PostStatusQueue` (`SQSEvent`).
   - Parses the `Status` from each SQS record.
   - Paginates through `socialDao.getPageOfFollowers(authorAlias, pageSize, lastFollower)` (e.g. `pageSize = 100` or `250`).
   - Sends each chunk of follower aliases + status to `FeedUpdateQueue` (using `SendMessageCommand` or `SendMessageBatchCommand`).
   - **Batch sizing tip**: Sending ~100–250 aliases per `FeedUpdateQueue` message allows each `feedUpdaterFunction` invocation to run multiple 25-item `BatchWriteCommand` calls without hitting the 256 KB SQS message size limit.

3. **`FeedUpdater` Worker (`src/features/post/handlers/FeedUpdater.ts`)**
   - Triggered by `FeedUpdateQueue` (`SQSEvent`).
   - Parses `{ followerAliases, status }` from each SQS record.
   - Calls `feedDao.batchWriteFeedItems(followerAliases, status)` to write in 25-item chunks.
   - **Throttling & Retries**: Ensure `DynamoFeedDao.batchWriteFeedItems` handles `UnprocessedItems` with exponential backoff + jitter so concurrent worker Lambdas do not drop items or spin aggressively when approaching the 100 WCU ceiling.

### C. SAM `template.yaml` Updates

Uncomment and configure the SQS queues and worker Lambdas in `tweeter-server/template.yaml`:

- **Queues**:
  - `PostStatusQueue` (`AWS::SQS::Queue`) — set `VisibilityTimeout` greater than `followFetcherFunction` timeout (e.g., `VisibilityTimeout: 120`).
  - `FeedUpdateQueue` (`AWS::SQS::Queue`) — set `VisibilityTimeout` greater than `feedUpdaterFunction` timeout (e.g., `VisibilityTimeout: 120`).
- **Worker Functions**:
  - `followFetcherFunction` (`Timeout: 60` or `90`, `Policies: *commonPolicies`, `Events.SQSTrigger` pointing to `!GetAtt PostStatusQueue.Arn`, `BatchSize: 1`).
  - `feedUpdaterFunction` (`Timeout: 60`, `Policies: *commonPolicies`, `Events.SQSTrigger` pointing to `!GetAtt FeedUpdateQueue.Arn`, `BatchSize: 1` or `5`).
- **Environment Variables**: Pass `POST_STATUS_QUEUE_URL: !Ref PostStatusQueue` to `postStatusFunction` and `FEED_UPDATE_QUEUE_URL: !Ref FeedUpdateQueue` to `followFetcherFunction` (or via `Globals.Function.Environment.Variables`).
- **Dependencies**: Install `@aws-sdk/client-sqs` in `tweeter-server/package.json` (and include in `scripts/build-layer.sh` if not relying on the Lambda runtime SDK).

---

## 4. DynamoDB Capacity & Cost Management

### Capacity Math (10,000 Followers in 120 Seconds)
- Each `BatchWriteCommand` writes up to **25 items**.
- Updating 10,000 follower feeds requires $10,000 / 25 = 400$ batch writes.
- Assuming each feed item is $\le 1\text{ KB}$, 10,000 writes consume **10,000 WCUs** total.
- Minimum sustained WCU to finish in 120 seconds:
  $$\frac{10,000\text{ writes}}{120\text{ seconds}} \approx 83.3\text{ WCU}$$
- Configuring `feed` table to **90–100 WCU** (within the **$\le 100$ WCU** rubric limit) provides headroom for retries and finishes comfortably under 120 seconds.

### Minimizing AWS Charges
> [!WARNING]
> Provisioned WCU/RCU is billed hourly even when idle.
> - **During bulk seeding**: Temporarily raise `user`, `follow`, and `follow_index` WCU (e.g., to 200), run the 10,000-user load script, and **immediately lower them back to 1–5 WCU**.
> - **During performance testing & passoff**: Raise `feed` WCU to **90–100** (and `follow_index` RCU as needed, e.g. 25–50 RCU). **Immediately lower them back to 1 WCU** once testing/passoff is complete.

---

## 5. Implementation Phases & Checklist

- [x] **Phase 1: SQS Infrastructure & Dependencies**
  - [x] Install `@aws-sdk/client-sqs` in `tweeter-server/package.json`.
  - [x] Add `PostStatusQueue` and `FeedUpdateQueue` to `tweeter-server/template.yaml`.
  - [x] Add `followFetcherFunction` and `feedUpdaterFunction` with SQS triggers and environment variables in `template.yaml`.
- [ ] **Phase 2: Queue DAO & Service Refactoring**
  - [ ] Create `IStatusQueueDao` interface and `SqsStatusQueueDao` implementation.
  - [ ] Register `getStatusQueueDao()` in `IDaoFactory` and `DynamoDaoFactory`.
  - [ ] Update `PostService.postStatus` to write to `story` and enqueue to `PostStatusQueue` (removing synchronous fanout).
  - [ ] Implement `FollowFetcher` handler/service to paginate `socialDao.getPageOfFollowers` and enqueue batches to `FeedUpdateQueue`.
  - [ ] Implement `FeedUpdater` handler/service to call `feedDao.batchWriteFeedItems`.
  - [ ] Add exponential backoff + jitter on `UnprocessedItems` in `DynamoFeedDao.batchWriteFeedItems`.
- [ ] **Phase 3: 10,000-User Seeding & Performance Verification**
  - [ ] Create/update batch seed script (`tweeter-server/scripts/seed-scale.ts` or similar) using 25-item `BatchWriteCommand` for ~10,000 users and 10,000+ followers on one target user.
  - [ ] Temporarily scale `user` / `follow` / `follow_index` WCUs, run seed script, and scale WCUs back down.
  - [ ] Deploy via SAM (`sam build && sam deploy`), set `feed` WCU $\le 100$, and verify:
    - Post status latency $< 1\text{s}$
    - All 10,000 follower feeds updated within $120\text{s}$
    - Feed page load $< 1\text{s}$
  - [ ] Scale `feed` WCU back down when idle.
- [ ] **Phase 4: Automated Integration Testing (`tweeter-web`)**
  - [ ] Write Jest + `ts-mockito` integration test verifying: login $\rightarrow$ `PostStatusPresenter.submitPost` $\rightarrow$ success message displayed $\rightarrow$ story retrieved from server with matching status details.
  - [ ] Clean up / remove or update obsolete Milestone 3 fake-data tests.
  - [ ] Run `npm test` in `tweeter-web/` and confirm the integration test passes.
- [ ] **Phase 5: Verification & Submission**
  - [ ] Run `npm run typecheck` in `tweeter-server/`.
  - [ ] Update `AttributionLog.md` and submit it to the Milestone 4B Documents assignment on Canvas before passoff.

---

## 6. Grading Rubric Breakdown

| Area | Points | Criteria |
|---|---|---|
| **Scalable Status Processing** | 25 pts | Post status latency $< 1\text{s}$, all 10K follower feeds updated within $120\text{s}$, feed page read $< 1\text{s}$, asynchronous write-time fanout via two SQS queues, `feed` table $\le 100$ WCUs. |
| **Automated Testing** | 15 pts | Jest + `ts-mockito` integration test logging in a user, posting via `PostStatusPresenter`, verifying the success message, and verifying the status in the user's server-side story. |
