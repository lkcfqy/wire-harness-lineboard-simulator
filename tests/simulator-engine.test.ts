import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceState,
  applyBounceBurst,
  applyContact,
  createInitialState,
  deriveMetrics,
  normalizeLoadedState,
  runEngineSelfTests,
} from "../lib/simulator";

test("a limit-switch bounce burst counts exactly one product", () => {
  let state = createInitialState(1_000_000);
  state = applyContact(state, "start", 10_000).state;
  state = applyBounceBurst(state, "count", 20_000).state;
  assert.equal(state.runtime.actualQty, 1);
  assert.equal(state.runtime.taktRemainingMs, state.config.taktSeconds * 1_000);
});

test("stopping pauses takt but does not pause the shift target", () => {
  let state = createInitialState(1_000_000);
  state = applyContact(state, "start", 10_000).state;
  state = advanceState(state, 5_000);
  state = applyContact(state, "stop", 20_000).state;
  const taktAtStop = state.runtime.taktRemainingMs;
  const targetAtStop = deriveMetrics(state).currentTarget;
  state = advanceState(state, 120_000);
  assert.equal(state.runtime.taktRemainingMs, taktAtStop);
  assert.ok(deriveMetrics(state).currentTarget > targetAtStop);
});

test("overdue timing clears when the next product is completed", () => {
  let state = createInitialState(1_000_000);
  state = applyContact(state, "start", 10_000).state;
  state = advanceState(state, 25_000);
  assert.equal(state.runtime.overdueMs, 5_000);
  state = applyContact(state, "count", 20_000).state;
  assert.equal(state.runtime.overdueMs, 0);
});

test("serialized production counters survive normalization", () => {
  let state = createInitialState(1_000_000);
  state = applyContact(state, "start", 10_000).state;
  state = applyContact(state, "count", 20_000).state;
  const recovered = normalizeLoadedState(JSON.parse(JSON.stringify(state)), 2_000_000);
  assert.equal(recovered.runtime.actualQty, 1);
  assert.equal(recovered.runtime.stopCount, 0);
});

test("all embedded V1 acceptance checks pass", () => {
  const results = runEngineSelfTests();
  assert.equal(results.length, 7);
  assert.deepEqual(
    results.filter((result) => !result.passed),
    [],
  );
});
