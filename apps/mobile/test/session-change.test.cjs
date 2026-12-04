/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const invalid = (cause) =>
  cause instanceof ApiError &&
  (cause.status === 401 || cause.code === "SESSION_INVALID");
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// Run AuthProvider's real callbacks and refs. Native storage/network and React's
// rendering/effect scheduler are boundaries; this does not claim a device render.
function harness() {
  const slots = [];
  let cursor = 0;
  const customer = {
    id: "own-account",
    accountKind: "CUSTOMER",
    platformRole: "CUSTOMER",
    memberships: [],
  };
  const owner = {
    ...customer,
    accountKind: "LAUNDRY",
    memberships: [{ laundryId: "own-laundry", role: "OWNER" }],
  };
  const state = {
    stored: null,
    clears: 0,
    failProfile: false,
    failWrite: false,
    monitor: null,
    create: async () => ({ sessionToken: "new-token", expiresAt: "future" }),
  };
  const modules = {
    react: {
      createContext: () => ({ Provider: "Provider" }),
      use: (context) => context,
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [
          slots[index],
          (next) => {
            slots[index] =
              typeof next === "function" ? next(slots[index]) : next;
          },
        ];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useCallback: (callback) => callback,
      useEffect() {},
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }) },
    "react-native": { AppState: {} },
    "@/lib/api": {
      ApiError,
      isSessionInvalid: invalid,
      async apiRequest(path, _body, token) {
        if (path === "/laundries") return state.create();
        assert.equal(path, "/auth/me");
        if (token === "old-token" && state.monitor)
          return state.monitor.promise;
        if (token === "new-token" && state.failProfile)
          throw new ApiError("offline");
        return token === "new-token" ? owner : customer;
      },
    },
    "./token-store": {
      tokenStore: {
        read: async () => state.stored,
        write: async (token) => {
          if (state.failWrite) throw new Error("storage unavailable");
          state.stored = token;
        },
        clear: async () => {
          state.clears++;
          state.stored = null;
        },
      },
    },
    "./session-monitor": {
      createSessionMonitor() {
        throw new Error("Effects are not run by this callback harness");
      },
    },
  };
  const { outputText } = ts.transpileModule(
    readFileSync(
      join(__dirname, "../src/features/auth/auth-context.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  );
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require: (name) => {
      assert.ok(name in modules, name);
      return modules[name];
    },
  });
  const render = () => {
    cursor = 0;
    return exports.AuthProvider({ children: null }).props.value;
  };
  return { state, render };
}

test("a prior 401 cannot erase a replacement session and duplicate conversions are blocked", async () => {
  const h = harness();
  let auth = h.render();
  await auth.complete({ sessionToken: "old-token" });
  auth = h.render();
  h.state.monitor = deferred();
  const previousRequest = assert.rejects(auth.request("/auth/me"), (error) =>
    invalid(error),
  );
  const submission = deferred();
  h.state.create = () => submission.promise;
  const change = auth.changeSession("/laundries", {
    confirmExclusiveWork: true,
  });
  await assert.rejects(
    auth.changeSession("/laundries", {}),
    (error) => error.code === "SESSION_CHANGING",
  );
  await assert.rejects(
    auth.request("/auth/me"),
    (error) => error.code === "SESSION_CHANGING",
  );
  h.state.monitor.reject(new ApiError("revoked", undefined, 401));
  await previousRequest;
  assert.equal(h.state.clears, 0);
  submission.resolve({ sessionToken: "new-token", laundryId: "own-laundry" });
  await change;
  assert.equal(h.state.stored, "new-token");
  assert.equal(h.render().profile.accountKind, "LAUNDRY");
  assert.equal(h.state.clears, 0);
});

test("a lost profile response preserves the new token and can restore the work account", async () => {
  const h = harness();
  let auth = h.render();
  await auth.complete({ sessionToken: "old-token" });
  auth = h.render();
  h.state.failProfile = true;
  await assert.rejects(auth.changeSession("/laundries", {}), /offline/);
  assert.equal(h.state.stored, "new-token");
  assert.equal(h.render().profile, null);
  assert.ok(h.render().error);
  h.state.failProfile = false;
  await h.render().restore();
  assert.equal(h.render().profile.accountKind, "LAUNDRY");
  assert.equal(h.state.clears, 0);
});

test("a rejected registration preserves the customer session and permits further requests", async () => {
  const h = harness();
  let auth = h.render();
  await auth.complete({ sessionToken: "old-token" });
  auth = h.render();
  h.state.create = async () => {
    throw new ApiError("invalid form", undefined, 400);
  };
  await assert.rejects(auth.changeSession("/laundries", {}), /invalid form/);
  assert.equal(h.state.stored, "old-token");
  assert.equal((await h.render().request("/auth/me")).accountKind, "CUSTOMER");
  assert.equal(h.state.clears, 0);
});

test("storage failure clears the predecessor instead of leaving a stale credential", async () => {
  const h = harness();
  let auth = h.render();
  await auth.complete({ sessionToken: "old-token" });
  auth = h.render();
  h.state.failWrite = true;
  await assert.rejects(
    auth.changeSession("/laundries", {}),
    /storage unavailable/,
  );
  assert.equal(h.state.stored, null);
  assert.equal(h.render().profile, null);
  assert.equal(h.state.clears, 1);
});
