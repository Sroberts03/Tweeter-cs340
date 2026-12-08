import { Status } from "tweeter-shared";
import { DynamoDaoFactory } from "../../../dal/dao/DynamoDaoFactory";
import { PostStatusQueueMessage } from "../dal/interface/IStatusQueueDao";
import { StatusFanoutService } from "../StatusFanoutService";
import { SqsEvent } from "./SqsEvent";

/**
 * SQS-triggered Lambda handler that fetches an author's followers in pages
 * and enqueues follower batches onto FeedUpdateQueue.
 */
export async function handler(event: SqsEvent): Promise<void> {
  const fanoutService = new StatusFanoutService(new DynamoDaoFactory());

  for (const record of event.Records ?? []) {
    const payload = JSON.parse(record.body) as PostStatusQueueMessage;
    const status = Status.fromDto(payload?.status);
    if (!status) {
      throw new Error(
        `[Bad Request] Invalid status payload in SQS message ${record.messageId}`
      );
    }

    await fanoutService.fetchFollowersForStatus(status);
  }
}
