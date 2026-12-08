import { PostStatusQueueMessage } from "../dal/interface/IStatusQueueDao";
import { processSqsStatusRecords, SqsEvent } from "./SqsEvent";

/**
 * SQS-triggered Lambda handler that fetches an author's followers in pages
 * and enqueues follower batches onto FeedUpdateQueue.
 */
export async function handler(event: SqsEvent): Promise<void> {
  await processSqsStatusRecords<PostStatusQueueMessage>(
    event,
    (fanoutService, _payload, status) =>
      fanoutService.fetchFollowersForStatus(status)
  );
}
