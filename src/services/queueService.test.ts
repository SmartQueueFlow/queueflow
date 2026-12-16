import { fetchAuthSession } from "aws-amplify/auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiRequestError, apiRequest, getQueues } from "./queueService";

const custom = vi.hoisted(() => ({ apiUrl: "" }));
vi.mock("../../amplify_outputs.json", () => ({ default: { custom } }));
vi.mock("aws-amplify/auth", () => ({ fetchAuthSession: vi.fn() }));

const session = vi.mocked(fetchAuthSession);
const request = vi.fn<typeof fetch>();
const stage = "https://example.test/api/dev";

function signedIn(id: string) {
  return {
    tokens: {
      accessToken: { payload: {}, toString: () => "mock-access" },
      idToken: { payload: {}, toString: () => id },
    },
  };
}

beforeEach(() => {
  custom.apiUrl = stage;
  session.mockReset().mockResolvedValue(signedIn("mock-id"));
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("rejects a missing session before sending a request", async () => {
  session.mockResolvedValue({});
  await expect(getQueues()).rejects.toMatchObject({
    status: 401,
    code: "UNAUTHENTICATED",
  });
  expect(request).not.toHaveBeenCalled();
});

test("does not substitute the access token for a missing ID token", async () => {
  session.mockResolvedValue({ tokens: { accessToken: { payload: {} } } });
  await expect(getQueues()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  expect(request).not.toHaveBeenCalled();
});

test.each([stage, stage + "/"])(
  "keeps the stage and joins %s with one slash",
  async (base) => {
    custom.apiUrl = base;
    const result = {
      message: "Connected",
      queues: [{ id: "q1", name: "Reception", status: "OPEN" }],
    };
    request.mockResolvedValue(Response.json(result));

    await expect(getQueues()).resolves.toEqual(result);
    const [url, options] = request.mock.calls[0];
    expect(url).toBe(stage + "/queues");
    expect(options?.method).toBe("GET");
    expect(options?.body).toBeUndefined();
    const headers = new Headers(options?.headers);
    expect(headers.get("Authorization")).toBe("mock-id");
    expect(headers.has("Content-Type")).toBe(false);
  },
);

test("uses the current handler's queueId as the public queue id", async () => {
  request.mockResolvedValue(
    Response.json({
      queues: [
        { queueId: "q1", name: "Reception", status: "OPEN", lastNumber: 5 },
      ],
    }),
  );
  await expect(getQueues()).resolves.toEqual({
    queues: [{ id: "q1", name: "Reception", status: "OPEN" }],
  });
});

test("rejects unknown availability instead of showing a queue as open", async () => {
  request.mockResolvedValue(
    Response.json({
      queues: [{ id: "q1", name: "Reception", status: "UNKNOWN" }],
    }),
  );
  await expect(getQueues()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

test("reads the current ID token for every request", async () => {
  request.mockImplementation(async () => Response.json({ queues: [] }));
  await getQueues();
  session.mockResolvedValue(signedIn("refreshed-id"));
  await getQueues();
  const headers = new Headers(request.mock.calls[1][1]?.headers);
  expect(headers.get("Authorization")).toBe("refreshed-id");
});

test("sends JSON and accepts an empty successful response", async () => {
  request.mockResolvedValue(new Response(null, { status: 204 }));
  const body = { name: "Reception" };
  const result = await apiRequest<void>("queues", { method: "POST", body });

  expect(result).toEqual({ status: 204, data: undefined });
  const [url, options] = request.mock.calls[0];
  expect(url).toBe(stage + "/queues");
  expect(options?.method).toBe("POST");
  expect(options?.body).toBe(JSON.stringify(body));
  expect(new Headers(options?.headers).get("Content-Type")).toBe(
    "application/json",
  );
});

test("preserves a structured 403 denial", async () => {
  const error = { code: "FORBIDDEN", message: "Staff membership is required." };
  request.mockResolvedValue(Response.json(error, { status: 403 }));
  await expect(getQueues()).rejects.toMatchObject({ status: 403, ...error });
});

test("preserves the existing handler's message-only error", async () => {
  const message = "Failed to retrieve queues";
  request.mockResolvedValue(Response.json({ message }, { status: 500 }));
  await expect(getQueues()).rejects.toMatchObject({
    status: 500,
    code: "HTTP_ERROR",
    message,
  });
});

test.each(["<html>Bad gateway</html>", ""])(
  "falls back to the gateway status for %j",
  async (body) => {
    request.mockResolvedValue(new Response(body, { status: 502 }));
    await expect(getQueues()).rejects.toMatchObject({
      status: 502,
      code: "HTTP_ERROR",
      message: expect.stringContaining("502"),
    });
  },
);

test.each(["invalid JSON", '{"queues":null}', "{}"])(
  "rejects an invalid queue response %s",
  async (body) => {
    request.mockResolvedValue(new Response(body));
    const result = getQueues();
    await expect(result).rejects.toBeInstanceOf(ApiRequestError);
    await expect(result).rejects.toMatchObject({
      status: 200,
      code: "INVALID_RESPONSE",
    });
  },
);

test("forwards the signal and preserves fetch cancellation", async () => {
  const controller = new AbortController();
  request.mockImplementation(async (_, options) => {
    expect(options?.signal).toBe(controller.signal);
    controller.abort();
    throw controller.signal.reason;
  });
  await expect(getQueues(controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});

test("skips fetch if cancelled while looking up the session", async () => {
  const controller = new AbortController();
  const result = getQueues(controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(request).not.toHaveBeenCalled();
});
