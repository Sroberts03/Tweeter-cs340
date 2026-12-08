import { FeedUpdateQueueMessage } from "../dal/interface/IStatusQueueDao";
import { processSqsStatusRecords, SqsEvent } from "./SqsEvent";

/**
 * SQS-triggered Lambda handler that writes a status into the feeds
 * of a batch of follower aliases.
 */
export async function handler(event: SqsEvent): Promise<void> {
  await processSqsStatusRecords<FeedUpdateQueueMessage>(
    event,
    (fanoutService, payload, status) =>
      fanoutService.updateFeeds(payload?.followerAliases ?? [], status)
  );
}
