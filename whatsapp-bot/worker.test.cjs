const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { sendOnce, dummy } = require("./test-message.cjs")

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-test-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, "dummy.json")
}

test("refuses ambiguous names, partial matches and private chats", async t => {
  const file = fixture(t)
  const group = { isGroup: true, name: "Demo" }
  for (const chats of [[group,group], [{ ...group, isGroup: false }], [{ ...group, name: "Demo 2" }]]) {
    await assert.rejects(sendOnce({ getChats: async () => chats }, "Demo", file), /exact group/)
    assert(!fs.existsSync(file))
  }
})

test("one dummy message even under concurrent requests and restart", async t => {
  const file = fixture(t)
  const sent = []
  const client = { getChats: async () => [{ isGroup: true, name: "Demo", sendMessage: async text => {
    sent.push(text)
    return { id: { _serialized: "test-id" }, ack: 1 }
  }}] }
  const run = () => sendOnce(client, "Demo", file)
  const results = await Promise.allSettled([run(), run()])
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1)
  await assert.rejects(run(), /already attempted/)
  assert.deepEqual(sent, [dummy])
  assert.match(dummy, /TEST ONLY/)
})

test("no retry following uncertain delivery", async t => {
  const file = fixture(t)
  const client = { getChats: async () => [{ isGroup: true, name: "Demo", sendMessage: async () => { throw Error("offline") } }] }
  await assert.rejects(sendOnce(client, "Demo", file), /offline/)
  await assert.rejects(sendOnce(client, "Demo", file), /already attempted/)
})

test("split demo sends three separately identifiable blocks with one full total", () => {
  const { splitSlip } = require("./test-message.cjs")
  const slip = require("./dummy-303030.cjs")
  const parts = splitSlip(slip, 1)
  assert.equal(parts.length, 3)
  parts.forEach((p,i) => {
    assert(p.startsWith("Dummy Open\n"))
    assert.doesNotMatch(p, /Block|\/3 - ₹/)
    assert.equal(p.split("\n\n").length, i === 2 ? 3 : 2)
    assert.equal(p.includes("Total - ₹600"), i===2)
    assert.equal(p.split("\n\n")[1], slip.split("\n\n")[i+1])
  })
  assert.throws(() => splitSlip(slip,2))
})
