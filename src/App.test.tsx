// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import App from "./App";

vi.mock("@aws-amplify/ui-react", () => ({
  Authenticator: ({ children }: { children: (session: object) => ReactNode }) =>
    children({ user: { signInDetails: { loginId: "test@example.com" } } }),
}));

vi.mock("./services/queueService", () => ({
  getQueues: async () => ({
    queues: [{ id: "q1", name: "Reception", status: "OPEN" }],
  }),
}));

afterEach(cleanup);

test("shows the queue response when the user tests the connection", async () => {
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "Test AWS Connection" }));

  const response = await screen.findByText(/Reception/);
  expect(response.textContent).toContain("OPEN");
});
