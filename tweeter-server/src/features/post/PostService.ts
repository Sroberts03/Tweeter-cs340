import { AuthToken, Status } from "tweeter-shared";
import { IDaoFactory } from "../../dal/interface/IDaoFactory";
import { Service } from "../../Service";
import { AuthorizationService } from "../auth/AuthorizationService";
import { IFeedDao } from "./dal/interface/IFeedDao";
import { IStatusQueueDao } from "./dal/interface/IStatusQueueDao";
import { IStoryDao } from "./dal/interface/IStoryDao";

type StatusPageType = "story" | "feed";

export class PostService implements Service {
  private readonly storyDao: IStoryDao;
  private readonly feedDao: IFeedDao;
  private readonly statusQueueDao: IStatusQueueDao;
  private readonly authService: AuthorizationService;

  public constructor(daoFactory: IDaoFactory) {
    this.storyDao = daoFactory.getStoryDao();
    this.feedDao = daoFactory.getFeedDao();
    this.statusQueueDao = daoFactory.getStatusQueueDao();
    this.authService = new AuthorizationService(daoFactory);
  }

  public async loadMoreStoryItems(
    authToken: AuthToken,
    userAlias: string,
    pageSize: number,
    lastItem: Status | null
  ): Promise<[Status[], boolean]> {
    return this.fetchStatusPage("story", authToken, userAlias, pageSize, lastItem);
  }

  public async loadMoreFeedItems(
    authToken: AuthToken,
    userAlias: string,
    pageSize: number,
    lastItem: Status | null
  ): Promise<[Status[], boolean]> {
    return this.fetchStatusPage("feed", authToken, userAlias, pageSize, lastItem);
  }

  private async fetchStatusPage(
    type: StatusPageType,
    token: AuthToken,
    alias: string,
    limit: number,
    cursor: Status | null
  ): Promise<[Status[], boolean]> {
    if (!alias?.trim()) {
      throw new Error("[Bad Request] User alias is required");
    }

    await this.authService.validateToken(token);
    const lastTimestamp = cursor ? cursor.timestamp : null;

    return type === "story"
      ? this.storyDao.getPageOfStoryItems(alias, limit, lastTimestamp)
      : this.feedDao.getPageOfFeedItems(alias, limit, lastTimestamp);
  }

  public async postStatus(
    authToken: AuthToken,
    newStatus: Status
  ): Promise<void> {
    if (!newStatus?.user?.alias || !newStatus?.post?.trim()) {
      throw new Error("[Bad Request] Status and author are required");
    }

    // Authenticate caller session against DynamoDB
    const callerAlias = await this.authService.validateToken(authToken);

    // Ensure status author matches authenticated caller
    if (newStatus.user.alias !== callerAlias) {
      throw new Error("[Unauthorized] You can only post statuses as yourself");
    }

    // 1. Save status to author's story
    await this.storyDao.putStory(newStatus);

    // 2. Enqueue status for asynchronous follower fanout via SQS
    await this.statusQueueDao.sendPostStatusMessage(newStatus);
  }
}
