const assert = require("node:assert/strict")
const test = require("node:test")
const { eligibleCutoff, publishWithRetry, registrationFailure } = require("./watch-sutta-top5.cjs")

test("registration failures preserve the final Python error rather than the command line", () => {
  const error = Object.assign(new Error("Command failed"), {
    stderr: "Traceback (most recent call last):\r\nValueError: No chart-confirmed Open before Close.\r\n",
  })
  assert.equal(registrationFailure(error), "ValueError: No chart-confirmed Open before Close.")
  assert.equal(registrationFailure(new Error("network failure")), "network failure")
})

test("Sutta batches use their earliest eligible publication deadline", () => {
  assert.equal(eligibleCutoff({ forecasts: [
    { cutoff: "2026-12-06T00:00:00+05:30" },
    { cutoff: "2026-12-05T19:50:00+05:30" },
  ] }), Date.parse("2026-12-05T19:50:00+05:30"))
  assert.throws(() => eligibleCutoff({ forecasts: [] }), /no forecasts/)
  assert.throws(() => eligibleCutoff({ forecasts: [{ cutoff: "unknown" }] }), /invalid deadline/)
})

test("a transient push failure retries the same registry within its cutoff", async () => {
  let now = 0
  const attempts = []
  const attempt = async (...args) => {
    attempts.push(args)
    if (attempts.length === 1) throw new Error("Temporary connection interruption")
    return "published"
  }
  const result = await publishWithRetry("registry.json", "Freeze forecast", 5_000, attempt,
    () => now, async elapsed => { now += elapsed })
  assert.equal(result, "published")
  assert.deepEqual(attempts, Array(2).fill(["registry.json", "Freeze forecast", 5_000]))
  assert.equal(now, 2_000)
})

test("retry never starts once the deadline would be reached", async () => {
  let attempts = 0
  const attempt = async () => { attempts++; throw new Error("Temporary failure") }
  await assert.rejects(publishWithRetry("registry.json", "Freeze forecast", 2_000, attempt,
    () => 0, async () => assert.fail("Should not wait past the cutoff")), /Temporary failure/)
  assert.equal(attempts, 1)
  await assert.rejects(publishWithRetry("registry.json", "Freeze forecast", 1, attempt, () => 1), /cutoff elapsed/)
  assert.equal(attempts, 1)
})
