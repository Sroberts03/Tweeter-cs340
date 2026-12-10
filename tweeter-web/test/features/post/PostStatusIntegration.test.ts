import "isomorphic-fetch";
import { anything, instance, mock, verify, when } from "@typestrong/ts-mockito";
import { AuthService } from "../../../src/features/auth/models.service/AuthService";
import { StatusService } from "../../../src/features/post/models.service/StatusService";
import {
  PostStatusPresenter,
  PostStatusView,
} from "../../../src/features/post/presenters/postStatus/PostStatusPresenters";

describe("PostStatus integration", () => {
  const authService = new AuthService();
  const statusService = new StatusService();
  const testAlias = "@scale1";
  const testPassword = "password123";

  it("logs in, posts a status via PostStatusPresenter, verifies the toast, and retrieves it from the user's story", async () => {
    // 1. Login a user via AuthService -> AuthFacade -> live server
    const [user, authToken] = await authService.login(testAlias, testPassword);
    expect(user.alias).toBe(testAlias);
    expect(authToken.token).toBeTruthy();

    try {
      // 2. Post a status using PostStatusPresenter with a mocked PostStatusView
      const mockView = mock<PostStatusView>();
      when(mockView.displayInfoMessage("Posting status...", 0)).thenReturn(
        "posting-toast-id"
      );

      const presenter = new PostStatusPresenter(instance(mockView));
      const postText = `Integration test status ${Date.now()}`;
      const beforePostMs = Date.now() - 5000;

      await presenter.submitPost(authToken, user, postText);

      // 3. Verify that the success message was displayed to the user
      verify(mockView.displayInfoMessage("Status posted!", 2000)).once();
      verify(mockView.setPost("")).once();
      verify(mockView.deleteMessage("posting-toast-id")).once();
      verify(mockView.displayErrorMessage(anything())).never();

      // 4. Retrieve the user's story from the server and verify all status details
      const [storyItems] = await statusService.loadMoreStoryItems(
        authToken,
        user.alias,
        10,
        null
      );

      expect(storyItems.length).toBeGreaterThan(0);
      const postedStatus = storyItems[0];
      expect(postedStatus.post).toBe(postText);
      expect(postedStatus.user.alias).toBe(user.alias);
      expect(postedStatus.user.firstName).toBe(user.firstName);
      expect(postedStatus.user.lastName).toBe(user.lastName);
      expect(postedStatus.user.imageUrl).toBe(user.imageUrl);
      expect(postedStatus.timestamp).toBeGreaterThanOrEqual(beforePostMs);
    } finally {
      await authService.logout(authToken);
    }
  }, 20000);
});
