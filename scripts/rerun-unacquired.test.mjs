// The decision to rerun a `Verify` run's failed jobs after GitHub acquired no
// runner for them (rerun-unacquired.mjs), against GitHub API responses recorded
// from real runs (fixtures/rerun-unacquired.json) and trimmed to the fields the
// decision reads. Each run is recorded as the attempt named left it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_ATTEMPTS, decide } from './rerun-unacquired.mjs';

const repo = 'iwvelando/moneypath';
const MAIN = 51141490434;
const PULL = 51105980763;
const SUPERSEDED = 51105530590;

const recorded = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures', 'rerun-unacquired.json'), 'utf8'),
);

function fixture(runId, attempt) {
  const key = Object.keys(recorded).find((k) => k.startsWith(`${runId} attempt ${attempt}:`));
  assert.ok(key, `${runId} attempt ${attempt}`);
  return structuredClone(recorded[key]);
}

// Answers only the given paths, so a request the decision should not need fails
// the test.
const judge = (runId, attempt, responses) =>
  decide({
    repo,
    runId,
    attempt,
    api: async (path) => {
      if (!(path in responses)) throw new Error(`unrecorded request: ${path}`);
      return structuredClone(responses[path]);
    },
  });

const runPath = (id) => `repos/${repo}/actions/runs/${id}`;
const pathWith = (responses, part) => Object.keys(responses).find((p) => p.includes(part));
const jobNamed = (responses, name) =>
  responses[pathWith(responses, '/jobs')].jobs.find((j) => j.name === name);

test('a run whose only failure is an unacquired job is rerun', async () => {
  for (const [runId, attempt] of [[MAIN, 1], [MAIN, 2], [PULL, 2]]) {
    const decision = await judge(runId, attempt, fixture(runId, attempt));
    assert.equal(decision.rerun, true, decision.reason);
    assert.deepEqual(decision.jobs, ['webkit']);
  }
});

test('a real failure beside the unacquired job is left alone', async () => {
  const decision = await judge(PULL, 1, fixture(PULL, 1));
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /check ran 15 steps/);
});

test('a run a newer head superseded is left alone', async () => {
  const decision = await judge(SUPERSEDED, 1, fixture(SUPERSEDED, 1));
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, new RegExp(`newer run ${PULL}`));
});

test("a fork's branch of the same name is not a newer run", async () => {
  const responses = fixture(PULL, 2);
  responses[pathWith(responses, '/workflows/')].workflow_runs.unshift({
    id: 59999999999,
    head_sha: 'e'.repeat(40),
    head_repository: { full_name: 'someone/moneypath' },
  });
  const decision = await judge(PULL, 2, responses);
  assert.equal(decision.rerun, true, decision.reason);
});

test("a run on main is rerun only while its commit is main's tip", async () => {
  // An older run's rerun would deploy its build over a newer one's.
  const responses = fixture(MAIN, 1);
  responses[`repos/${repo}/branches/main`].commit.sha = 'd'.repeat(40);
  const decision = await judge(MAIN, 1, responses);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /main has moved/);
});

test("the deploy of a Dependabot merge, started by dispatch, is rerun while its commit is main's tip", async () => {
  const responses = fixture(MAIN, 1);
  responses[runPath(MAIN)].event = 'workflow_dispatch';
  const list = pathWith(responses, '/workflows/');
  responses[list.replace('event=push', 'event=workflow_dispatch')] = responses[list];
  delete responses[list];
  let decision = await judge(MAIN, 1, responses);
  assert.equal(decision.rerun, true, decision.reason);

  // A later push is not in the list of dispatched runs, so only main's tip
  // shows that this build is outdated.
  responses[`repos/${repo}/branches/main`].commit.sha = 'd'.repeat(40);
  decision = await judge(MAIN, 1, responses);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /main has moved/);
});

test('a job that timed out beside the unacquired one is left alone', async () => {
  const responses = fixture(PULL, 1);
  jobNamed(responses, 'check').conclusion = 'timed_out';
  const decision = await judge(PULL, 1, responses);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /check ran 15 steps and finished timed_out/);
});

test('a failed run with no failed job is left alone', async () => {
  const responses = fixture(MAIN, 1);
  jobNamed(responses, 'webkit').conclusion = 'success';
  const decision = await judge(MAIN, 1, responses);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /No job failed/);
});

test('a run is rerun five times at most', async () => {
  assert.equal(MAX_ATTEMPTS, 6);
  const at = (attempt) => {
    const responses = fixture(MAIN, 2);
    responses[runPath(MAIN)].run_attempt = attempt;
    const jobs = pathWith(responses, '/jobs');
    responses[jobs.replace('/attempts/2/', `/attempts/${attempt}/`)] = responses[jobs];
    return judge(MAIN, attempt, responses);
  };
  const last = await at(5);
  assert.equal(last.rerun, true);
  assert.match(last.reason, /attempt 6 of at most 6/);
  const over = await at(6);
  assert.equal(over.rerun, false);
  assert.match(over.reason, /limit is 6/);
});

test('a run someone canceled, already reran or is still running is left alone', async () => {
  for (const [change, reason] of [
    [{ conclusion: 'cancelled' }, /concluded cancelled/],
    [{ run_attempt: 2 }, /Attempt 2 has already replaced 1/],
    [{ status: 'in_progress', conclusion: null }, /in_progress/],
  ]) {
    const responses = fixture(MAIN, 1);
    Object.assign(responses[runPath(MAIN)], change);
    const decision = await judge(MAIN, 1, responses);
    assert.equal(decision.rerun, false);
    assert.match(decision.reason, reason);
  }
});

test('an unacquired job needs both its empty steps and the annotation', async () => {
  // Canceled for another reason before any step ran.
  const unannotated = fixture(MAIN, 1);
  const annotations = pathWith(unannotated, '/annotations');
  unannotated[annotations] = unannotated[annotations].filter(
    (a) => !a.message.includes('not acquired'),
  );
  let decision = await judge(MAIN, 1, unannotated);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /webkit finished cancelled before any step/);

  // A runner that took the job and then went away.
  const ran = fixture(MAIN, 1);
  jobNamed(ran, 'webkit').steps = [{ number: 1 }];
  decision = await judge(MAIN, 1, ran);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /webkit ran 1 step and/);
});

test('a job list longer than the page read is not judged from part of it', async () => {
  const responses = fixture(MAIN, 1);
  responses[pathWith(responses, '/jobs')].total_count = 101;
  const decision = await judge(MAIN, 1, responses);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /Only 5 of the run's 101 jobs/);
});
