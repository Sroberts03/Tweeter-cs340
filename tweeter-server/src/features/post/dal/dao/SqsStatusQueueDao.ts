import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Status } from "tweeter-shared";
import {
  FeedUpdateQueueMessage,
  IStatusQueueDao,
  PostStatusQueueMessage,
} from "../interface/IStatusQueueDao";

/**
 * AWS SQS implementation of IStatusQueueDao.
 * Publishes status fanout messages to PostStatusQueue and FeedUpdateQueue.
 */
export class SqsStatusQueueDao implements IStatusQueueDao {
  public static readonly POST_STATUS_QUEUE_URL_ENV =
    "POST_STATUS_QUEUE_URL" as const;
  public static readonly FEED_UPDATE_QUEUE_URL_ENV =
    "FEED_UPDATE_QUEUE_URL" as const;

  private readonly client: SQSClient;

  public constructor(client?: SQSClient) {
    this.client = client ?? new SQSClient({});
  }

  public async sendPostStatusMessage(status: Status): Promise<void> {
    if (!status?.user?.alias) {
      throw new Error("[Bad Request] Status with valid author is required");
    }

    const message: PostStatusQueueMessage = {
      status: status.dto,
    };

    await this.sendJsonMessage(
      SqsStatusQueueDao.POST_STATUS_QUEUE_URL_ENV,
      message
    );
  }

  public async sendFeedUpdateMessage(
    followerAliases: string[],
    status: Status
  ): Promise<void> {
    if (!followerAliases || followerAliases.length === 0) {
      return;
    }
    if (!status?.user?.alias) {
      throw new Error("[Bad Request] Status with valid author is required");
    }

    const message: FeedUpdateQueueMessage = {
      followerAliases,
      status: status.dto,
    };

    await this.sendJsonMessage(
      SqsStatusQueueDao.FEED_UPDATE_QUEUE_URL_ENV,
      message
    );
  }

  private async sendJsonMessage(
    queueUrlEnvVar: string,
    payload: PostStatusQueueMessage | FeedUpdateQueueMessage
  ): Promise<void> {
    const queueUrl = process.env[queueUrlEnvVar];
    if (!queueUrl) {
      throw new Error(
        `[Internal Server Error] Missing environment variable: ${queueUrlEnvVar}`
      );
    }

    const command = new SendMessageCommand({
      QueueUrl: queueUrl,
      MessageBody: JSON.stringify(payload),
    });

    await this.client.send(command);
  }
}
