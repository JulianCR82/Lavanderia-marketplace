const { test } = require("node:test");
const assert = require("node:assert/strict");
const modulePromise =
  import("../src/features/laundries/laundry-details-refresh.ts");
const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function fixture(fetchDetails) {
  const { createLaundryDetailsRefresh } = await modulePromise;
  const tasks = new Set(),
    details = [],
    errors = [],
    loading = [];
  const updates = createLaundryDetailsRefresh(
    {
      fetchDetails,
      onDetails: (value) => details.push(value),
      onError: (value) => errors.push(value),
      onRefreshing: (value) => loading.push(value),
    },
    (callback, delay) => {
      const task = { callback, delay };
      tasks.add(task);
      return () => tasks.delete(task);
    },
  );
  return {
    updates,
    tasks,
    details,
    errors,
    loading,
    fire() {
      const task = tasks.values().next().value;
      assert.ok(task);
      tasks.delete(task);
      task.callback();
    },
  };
}
test("loads on focus and picks up administrative status changes every five seconds without a spinner", async () => {
  let status = "ACTIVE",
    calls = 0;
  const f = await fixture(async () => {
    calls++;
    return { status };
  });
  f.updates.resume();
  await flush();
  assert.equal(calls, 1);
  assert.deepEqual(f.details, [{ status: "ACTIVE" }]);
  assert.equal([...f.tasks][0].delay, 5000);
  status = "SUSPENDED";
  f.fire();
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.details.at(-1).status, "SUSPENDED");
  assert.deepEqual(f.loading, [true, false, false]);
  f.updates.stop();
});
test("pauses in background and refreshes immediately when foreground resumes", async () => {
  let calls = 0;
  const f = await fixture(async () => ({ version: ++calls }));
  f.updates.resume();
  await flush();
  f.updates.pause();
  assert.equal(f.tasks.size, 0);
  await f.updates.refresh();
  assert.equal(calls, 1);
  f.updates.resume();
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.tasks.size, 1);
  f.updates.stop();
});
test("deduplicates manual refreshes and foreground events while a request is pending", async () => {
  const result = deferred();
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    return result.promise;
  });
  f.updates.resume();
  await flush();
  const first = f.updates.refresh(),
    second = f.updates.refresh();
  f.updates.resume();
  assert.equal(first, second);
  assert.equal(calls, 1);
  assert.equal(f.tasks.size, 0);
  result.resolve({ status: "ACTIVE" });
  await first;
  assert.equal(f.tasks.size, 1);
  f.updates.stop();
});
test("discards a response started before backgrounding and fetches fresh data on return", async () => {
  const result = deferred();
  let calls = 0;
  const f = await fixture(async () =>
    ++calls === 1 ? result.promise : { status: "SUSPENDED" },
  );
  f.updates.resume();
  await flush();
  f.updates.pause();
  f.updates.resume();
  assert.equal(calls, 1);
  result.resolve({ status: "ACTIVE" });
  await flush();
  assert.equal(calls, 2);
  assert.deepEqual(f.details, [{ status: "SUSPENDED" }]);
  f.updates.stop();
});
test("stops timers and ignores in-flight responses when leaving the screen or selecting another laundry", async () => {
  const result = deferred();
  const f = await fixture(async () => result.promise);
  f.updates.resume();
  await flush();
  f.updates.stop();
  result.resolve({ status: "ACTIVE" });
  await flush();
  assert.equal(f.tasks.size, 0);
  assert.deepEqual(f.details, []);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.loading, [true]);
  f.updates.resume();
  await flush();
  assert.equal(f.tasks.size, 0);
});
test("keeps the last known details during network errors and recovers on the next poll", async () => {
  let calls = 0;
  const f = await fixture(async () => {
    calls++;
    if (calls === 2) throw new Error("Sin conexión");
    return { version: calls };
  });
  f.updates.resume();
  await flush();
  f.fire();
  await flush();
  assert.deepEqual(f.details, [{ version: 1 }]);
  assert.equal(f.errors.at(-1), "Sin conexión");
  assert.equal(f.tasks.size, 1);
  f.fire();
  await flush();
  assert.equal(f.details.at(-1).version, 3);
  assert.equal(f.errors.at(-1), "");
  f.updates.stop();
});
