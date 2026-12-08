import { Status, StatusDto } from "tweeter-shared";

/**
 * Payload published to the PostStatusQueue when an author creates a status.
 */
export interface PostStatusQueueMessage {
  readonly status: StatusDto;
}

/**
 * Payload published to the FeedUpdateQueue for a batch of follower aliases.
 */
export interface FeedUpdateQueueMessage {
  readonly followerAliases: string[];
  readonly status: StatusDto;
}

/**
 * Queue-agnostic interface for asynchronously publishing status fanout messages.
 */
export interface IStatusQueueDao {
  /**
   * Enqueue a newly created status for follower discovery.
   *
   * @param status  The status created by the author
   */
  sendPostStatusMessage(status: Status): Promise<void>;

  /**
   * Enqueue a batch of follower aliases to receive a status in their feeds.
   *
   * @param followerAliases  The follower aliases for this batch
   * @param status           The status to write to each follower's feed
   */
  sendFeedUpdateMessage(
    followerAliases: string[],
    status: Status
  ): Promise<void>;
}
