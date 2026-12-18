> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow customer demo

**Live checklist — unexecuted.** Tick each box only after observing the expected
result in a test environment. The [offline integration test](../src/customerJourney.test.tsx)
uses mock authentication, network responses and a simulated clock. Run it with
`npm test -- src/customerJourney.test.tsx`.

## Set up two independent sessions

- [ ] Confirm the existing `amplify_outputs.json` targets the intended test backend.
      This demo creates real test records. Run `npm run dev` and open
      <http://localhost:5173> in two separate browsers or profiles.
- [ ] In **A (customer)**, sign in with an ordinary account. **Customer** is
      visible and **Staff** is absent. Open Developer Tools → Network → Fetch/XHR
      and enable **Preserve log**. Count only the indicated methods, ignoring
      `OPTIONS` requests. Keep authorization headers and tokens private.
- [ ] In **B (staff)**, sign in with an [approved Staff account](../README.md#assign-an-approved-staff-test-user).
      Select **Staff**, enter a unique **Queue name** and click **Create queue**.
      Select that queue. Expect open admissions, **Now serving** None and **Waiting** 0.

Keep both windows visible. Allow one 10-second polling interval plus network
time for changes to reach the other browser. Wait for each result before
continuing so the customer sees both Called and Completed.

## Follow one customer

- [ ] **A — List and select.** Click **Refresh**, find the new open queue and
      click **Select queue**. The first `GET /queues/{id}/tickets/me` returns
      `{"ticket":null}`. **Join queue** becomes available.
- [ ] **A — Duplicate clicks.** Double-click **Join queue**. Expect a single
      `POST /queues/{id}/tickets` and one **Waiting** ticket. Note its number
      and ticket ID from the response. **B** shows exactly one waiting.
- [ ] **A — Reload.** Reload the page. The same queue is selected automatically.
      The ticket lookup returns the same ID and number with zero people ahead.
      There is no additional join POST. **B** still shows one waiting.
- [ ] **B — Call next.** Click **Call next**. **Now serving** shows the recorded
      number and **Waiting** drops to 0. **A** changes to **Called** automatically
      and **Cancel ticket** disappears.
- [ ] **B — Complete.** Click **Complete**. The counter returns to **None**.
      **A** changes to **Completed**, stops polling and offers **Rejoin queue**.
- [ ] **A — Rejoin.** Click **Rejoin queue**. Expect a fresh **Waiting** ticket
      with a different ID and a higher number. **B** shows one waiting again.
- [ ] **A — Dismiss cancellation.** Click **Cancel ticket** and press Escape.
      Focus returns to **Cancel ticket**. The ticket stays waiting and no
      cancellation POST is sent.
- [ ] **A — Confirm cancellation.** Open the confirmation again and double-click
      **Confirm cancellation**. Expect one `POST /queues/{id}/tickets/{ticketId}/cancel`.
      **A** shows **Cancelled** and offers **Rejoin queue**. **B** shows zero
      waiting and **Call next** is disabled. Reload **A** and verify the same
      cancelled ticket is recovered.

## Verify staff access is denied

- [ ] In **A**, find the test queue's `id` in the `GET /queues` response.
      Replace `QUEUE_ID` below with that value. Run this read-only check in the
      local app's developer console. It uses A's existing sign-in.

```js
const { apiRequest } = await import("/src/services/queueService.ts");
await apiRequest("/queues/QUEUE_ID/service").then(
  () => "Unexpected staff access",
  ({ status, code }) => ({ status, code }),
);
```

- [ ] Expect **403 FORBIDDEN** and no counter data. A **401** means the session
      needs refreshing. Sign in again and repeat. In **B**, the same
      [service endpoint](queue-api.md#get-queuesidservice) should return **200**.
- [ ] Sign out of both browsers. Record any failed step with its expected and
      observed result, omitting private data and request headers.
