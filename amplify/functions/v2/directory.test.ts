import { expect, test, vi, beforeEach } from "vitest";
import { directory } from "./directory";
import type { Context } from "./http";
const { send, commit } = vi.hoisted(() => ({ send: vi.fn(), commit: vi.fn() }));
vi.mock("@aws-sdk/client-cognito-identity-provider", async (original) => ({
  ...(await original<
    typeof import("@aws-sdk/client-cognito-identity-provider")
  >()),
  CognitoIdentityProviderClient: class {
    send = send;
  },
}));
vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()),
  commit,
  get: vi.fn(),
  staff: async () => ({ login: "x", version: 1, status: "ACTIVE", sub: "s" }),
}));
beforeEach(() => {
  send.mockReset();
  commit.mockReset();
});
const user = { Username: "s", UserAttributes: [{ Name: "sub", Value: "s" }] };
const body = {
  displayName: "Alex",
  workEmail: "a@example.org",
  employeeCode: "E1",
  manual: true,
};
const missing = Object.assign(new Error(), { name: "UserNotFoundException" });
test.each(["reset", "removeStaff", "editStaff", "createStaff"])(
  "protects Admin on %s",
  async (action) => {
    send
      .mockResolvedValueOnce(user)
      .mockResolvedValueOnce({ Groups: [{ GroupName: "Admin" }] });
    await expect(
      directory({
        action,
        params: { sub: "s" },
        body: action === "createStaff" ? body : { version: 1 },
      } as unknown as Context),
    ).rejects.toMatchObject({ status: 403 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(commit).not.toHaveBeenCalled();
  },
);
test("manual invite returns a password only outside persisted results", async () => {
  send
    .mockRejectedValueOnce(missing)
    .mockRejectedValueOnce(missing)
    .mockResolvedValueOnce({})
    .mockImplementationOnce(() => ({
      ...user,
      UserAttributes: [
        ...user.UserAttributes,
        {
          Name: "profile",
          Value: commit.mock.calls[0][0][0].Put.Item.data.marker,
        },
      ],
    }))
    .mockResolvedValue({});
  const result = await directory({
    action: "createStaff",
    body,
  } as unknown as Context);
  const password = send.mock.calls[2][0].input.TemporaryPassword;
  expect(send.mock.calls[2][0].input.MessageAction).toBe("SUPPRESS");
  expect(result.once).toEqual({ temporaryPassword: password });
  expect(
    JSON.stringify([result.data, result.writes, commit.mock.calls]),
  ).not.toContain(password);
  expect(send.mock.calls.at(-1)?.[0].input.GroupName).toBe("Staff");
});
test("a failed invitation cannot adopt an unrelated account on retry", async () => {
  const { get } = await import("./store");
  vi.mocked(get).mockResolvedValueOnce({
    state: "FAILED",
    code: "E1",
    manual: true,
    marker: "expected",
    version: 2,
  });
  send.mockResolvedValueOnce(user).mockResolvedValueOnce({});
  await expect(
    directory({ action: "createStaff", body } as unknown as Context),
  ).rejects.toMatchObject({ status: 409 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(commit.mock.calls[0][0][0].Put.Item.data.state).toBe("FAILED");
});
test("resumes a pending invitation without sending another message or revealing credentials", async () => {
  const { get } = await import("./store");
  vi.mocked(get).mockResolvedValueOnce({
    state: "FAILED",
    code: "E1",
    manual: true,
    marker: "expected",
    version: 2,
  });
  send
    .mockResolvedValueOnce({
      ...user,
      UserAttributes: [
        ...user.UserAttributes,
        { Name: "profile", Value: "expected" },
      ],
    })
    .mockResolvedValueOnce({ Groups: [{ GroupName: "Staff" }] });
  const result = await directory({
    action: "createStaff",
    body,
  } as unknown as Context);
  expect(result.once).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(2);
  expect(result.writes?.[0].Put?.Item?.data.status).toBe("ACTIVE");
});
test("disable blocks the old token before global sign-out and remains blocked on a partial failure", async () => {
  send
    .mockResolvedValueOnce(user)
    .mockResolvedValueOnce({ Groups: [{ GroupName: "Staff" }] })
    .mockRejectedValueOnce(Error("external failure"));
  await expect(
    directory({
      action: "editStaff",
      params: { sub: "s" },
      body: { version: 1, status: "DISABLED" },
    } as unknown as Context),
  ).rejects.toMatchObject({ status: 409 });
  expect(commit.mock.calls[0][0][0].Put.Item.data.status).toBe("DISABLED");
  expect(commit.mock.invocationCallOrder[0]).toBeLessThan(
    send.mock.invocationCallOrder[2],
  );
  expect(commit).toHaveBeenCalledTimes(1);
});
