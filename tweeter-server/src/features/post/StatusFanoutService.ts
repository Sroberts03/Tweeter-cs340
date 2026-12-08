import { Status } from "tweeter-shared";
import { IDaoFactory } from "../../dal/interface/IDaoFactory";
import { Service } from "../../Service";
import { ISocialDao } from "../social/dal/interface/ISocialDao";
import { IStatusQueueDao } from "./dal/interface/IStatusQueueDao";

/**
 * Orchestrates asynchronous status fanout across SQS worker Lambdas.
 */
export class StatusFanoutService implements Service {
  private static readonly FOLLOWER_PAGE_SIZE = 100;

  private readonly socialDao: ISocialDao;
  private readonly statusQueueDao: IStatusQueueDao;

  public constructor(daoFactory: IDaoFactory) {
    this.socialDao = daoFactory.getSocialDao();
    this.statusQueueDao = daoFactory.getStatusQueueDao();
  }

  /**
   * Paginate all followers of the status author and enqueue each batch
   * onto FeedUpdateQueue for parallel feed writes.
   */
  public async fetchFollowersForStatus(status: Status): Promise<void> {
    if (!status?.user?.alias) {
      throw new Error("[Bad Request] Status with valid author is required");
    }

    const authorAlias = status.user.alias;
    let lastFollowerAlias: string | null = null;
    let hasMore = true;

    while (hasMore) {
      const [followers, more] = await this.socialDao.getPageOfFollowers(
        authorAlias,
        StatusFanoutService.FOLLOWER_PAGE_SIZE,
        lastFollowerAlias
      );

      if (followers.length === 0) {
        break;
      }

      const followerAliases = followers.map((follower) => follower.alias);
      await this.statusQueueDao.sendFeedUpdateMessage(followerAliases, status);

      hasMore = more;
      lastFollowerAlias = followerAliases[followerAliases.length - 1];
    }
  }
}
