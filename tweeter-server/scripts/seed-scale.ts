import { BatchWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import bcrypt from "bcryptjs";
import { DynamoClient } from "../src/dal/dao/dynamo/DynamoClient";
import {
  DynamoSocialDao,
  FollowTableRecord,
} from "../src/features/social/dal/dao/DynamoSocialDao";
import {
  DynamoUserDao,
  UserTableRecord,
} from "../src/features/user/dal/dao/DynamoUserDao";

const TOTAL_USERS = 10_000;
const BATCH_SIZE = 25;
const TARGET_ALIAS = process.env.TARGET_ALIAS ?? "@allen";
const DEFAULT_PASSWORD = "password123";
const DEFAULT_IMAGE =
  "https://faculty.cs.byu.edu/~jwilkerson/cs340/tweeter/images/donald_duck.png";

/**
 * Batch-write items into a DynamoDB table in 25-item chunks,
 * retrying UnprocessedItems with exponential backoff + jitter.
 */
async function batchWriteAll<T extends Record<string, any>>(
  tableName: string,
  items: T[],
  label: string
): Promise<void> {
  const client = DynamoClient.getDocumentClient();
  const total = items.length;

  for (let i = 0; i < total; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    let requestItems: Record<string, any> = {
      [tableName]: chunk.map((item) => ({ PutRequest: { Item: item } })),
    };

    let attempt = 0;
    while (true) {
      let unprocessed: any[] | undefined;
      try {
        const response = await client.send(
          new BatchWriteCommand({ RequestItems: requestItems })
        );
        unprocessed = response.UnprocessedItems?.[tableName];
      } catch (error: any) {
        if (error?.name === "ProvisionedThroughputExceededException") {
          unprocessed = requestItems[tableName];
        } else {
          throw error;
        }
      }

      if (!unprocessed || unprocessed.length === 0) {
        break;
      }

      if (attempt >= 12) {
        throw new Error(
          `Exceeded max retries writing ${unprocessed.length} items to ${tableName}`
        );
      }

      requestItems = { [tableName]: unprocessed };
      const cap = Math.min(5000, 100 * Math.pow(2, attempt));
      const delay = Math.floor(Math.random() * cap);
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt++;
    }

    const written = Math.min(i + BATCH_SIZE, total);
    if (written % 1000 === 0 || written === total) {
      console.log(`[${label}] ${written} / ${total}`);
    }
  }
}

/**
 * Ensure target user exists and update their followerCount to reflect the seeded followers.
 */
async function ensureTargetUser(
  alias: string,
  passwordHash: string,
  followerCount: number
): Promise<void> {
  const client = DynamoClient.getDocumentClient();
  const existing = await DynamoUserDao.getRecord(alias);

  if (!existing) {
    const targetRecord: UserTableRecord = {
      alias,
      firstName: "Allen",
      lastName: "Anderson",
      passwordHash,
      imageUrl: DEFAULT_IMAGE,
      followerCount,
      followeeCount: 0,
    };
    await batchWriteAll(DynamoUserDao.TABLE_NAME, [targetRecord], "target user");
    return;
  }

  await client.send(
    new UpdateCommand({
      TableName: DynamoUserDao.TABLE_NAME,
      Key: { [DynamoUserDao.PARTITION_KEY]: alias },
      UpdateExpression: "SET followerCount = :count",
      ExpressionAttributeValues: {
        ":count": Math.max(existing.followerCount, followerCount),
      },
    })
  );
}

/**
 * Populates 10,000 test users (@scale1..@scale10000) and 10,000 follow relationships
 * targeting TARGET_ALIAS (default @allen).
 *
 * Usage:
 *   1. Temporarily raise WCU on `user`, `follow`, and `follow_index` (e.g., to 200).
 *   2. Run: AWS_PROFILE=cs340 npm run seed:scale
 *   3. Immediately lower WCU on `user`, `follow`, and `follow_index` back to 1-5.
 */
async function seedScale(): Promise<void> {
  const start = Date.now();
  console.log(
    `Seeding ${TOTAL_USERS} users and followers for ${TARGET_ALIAS}...`
  );

  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const userRecords: UserTableRecord[] = [];
  const followRecords: FollowTableRecord[] = [];

  for (let i = 1; i <= TOTAL_USERS; i++) {
    const alias = `@scale${i}`;
    userRecords.push({
      alias,
      firstName: `Scale`,
      lastName: `User${i}`,
      passwordHash,
      imageUrl: DEFAULT_IMAGE,
      followerCount: 0,
      followeeCount: 1,
    });

    followRecords.push({
      follower_alias: alias,
      followee_alias: TARGET_ALIAS,
    });
  }

  await ensureTargetUser(TARGET_ALIAS, passwordHash, TOTAL_USERS);
  await batchWriteAll(DynamoUserDao.TABLE_NAME, userRecords, "users");
  await batchWriteAll(DynamoSocialDao.TABLE_NAME, followRecords, "follows");

  const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\nCompleted in ${elapsedSec}s.`);
  console.log(
    "REMINDER: Decrease WCU on `user`, `follow`, and `follow_index` back to 1-5!"
  );
}

seedScale().catch((error) => {
  console.error("Scale seeding failed:", error);
  process.exit(1);
});
