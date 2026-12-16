const assert = require('node:assert/strict')
const { test } = require('node:test')
require('../research/dp_panel_v3/ts-loader.cjs')
const { recoverFive } = require('../src/lib/sutta-model/market-top5.ts')
const { suttaRanking } = require('../src/lib/sutta-model/top5.ts')

function ranking(digits) {
  return [...digits].map((d, i) => ({ sutta: Number(d), rank: i + 1, score: 100 - i * 5, probabilityPct: 10 }))
}

for (const [version, market, side, original, other, updated] of [
  ['v1', 'Madhur Day', 'open', '1968045723', '9170465832', '1968345720'],
  ['v2', 'Supreme Day', 'open', '2017834596', '7021483596', '2017634598'],
  ['v1', 'Kalyan Night', 'close', '5304279168', '0946751328', '5304179268'],
  ['v2', 'Kalyan Night', 'close', '0946751328', '5304279168', '0941756328'],
]) {
  test(`${version} ${market} ${side} keeps a complete ranking and only changes Top 5 mode`, () => {
    const base = ranking(original)
    const peer = ranking(other)
    const next = recoverFive(version, market, side, base, () => peer)
    assert.deepEqual(next, ranking(updated))
    assert.deepEqual(base, ranking(original))
    assert.deepEqual(peer, ranking(other))
    for (let count = 1; count <= 10; count++) {
      assert.deepEqual(suttaRanking({ suttas: base, topFiveSuttas: next }, count), count === 5 ? next : base)
    }
    assert.equal(recoverFive(version, market, side, base, () => undefined), base)
    assert.equal(recoverFive(version, market, side, base, () => next), base)
    assert.equal(recoverFive(version, market, side === 'open' ? 'close' : 'open', base, () => peer), base)
  })
}

test('Kalyan Night needs the outgoing digit in the first five and digit 1 outside both lists', () => {
  for (const [version, digits] of [['v1', '0345621789'], ['v2', '0345261789'], ['v1', '1234567890'], ['v2', '1642357890']]) {
    const list = ranking(digits)
    assert.equal(recoverFive(version, 'Kalyan Night', 'close', list, () => ranking('0234561789')), list)
  }
})
