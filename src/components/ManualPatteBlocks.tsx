import { useRef, useState } from "react"
import { parsePatteBlock, sortManualRows, type ManualSort } from "@/lib/manual-patte"
import { repeatedDp } from "@/lib/repeated-dp"
import CopyPatte from "./CopyRepeatedPatte"
import styles from "./RepeatedDpSection.module.css"

export default function ManualPatteBlocks() {
  const nextId = useRef(3)
  const [blocks, setBlocks] = useState([{ id: 1, text: "" }, { id: 2, text: "" }])
  const [sort, setSort] = useState<ManualSort>("most")
  const [filter, setFilter] = useState("all")
  const parsed = blocks.map(block => ({ ...block, ...parsePatteBlock(block.text) }))
  const used = parsed.filter(block => block.panels.length)
  const invalid = parsed.some(block => block.invalid.length)
  const ready = used.length >= 2 && !invalid
  const rows = ready ? sortManualRows(repeatedDp(Object.fromEntries(
    used.map(block => ["Block " + block.id, block.panels]),
  )), sort) : []
  const counts = [...new Set(rows.map(row => row.markets.length))].sort((a, b) => a - b)
  const effectiveFilter = counts.includes(Number(filter)) ? filter : "all"
  const visible = rows.filter(row => effectiveFilter === "all" || row.markets.length === Number(effectiveFilter))

  return (
    <section className={styles.manual} aria-label="Manual patte comparison">
      <h2>Compare your own blocks</h2>
      <p>Paste one list per block. SP, DP and TP are welcome. Separate three-digit patte with spaces, commas, dashes or new lines. Use patte only, without headings or amounts.</p>
      <p>Order inside a patta doesn’t matter: 011 and 110 count as the same patta. Each block counts once. Nothing here is sent to WhatsApp.</p>
      {parsed.map(({ id, text, panels, invalid: errors }) => (
        <div key={id} className={styles.block}>
          <div className={styles.blockHeader}>
            <label htmlFor={`patte-block-${id}`}>Block {id}</label>
            <button type="button" disabled={blocks.length <= 2} aria-label={`Remove block ${id}`}
              onClick={() => setBlocks(previous => previous.filter(block => block.id !== id))}>Remove</button>
          </div>
          <textarea id={`patte-block-${id}`} value={text} rows={2} spellCheck={false} autoComplete="off"
            placeholder={id === 1 ? "112 445 000" : "112 330 445"}
            aria-invalid={!!errors.length} aria-describedby={`patte-status-${id}`}
            onChange={event => {
              const value = event.currentTarget.value
              setBlocks(previous => previous.map(block => block.id === id ? { id, text: value } : block))
            }} />
          <p id={`patte-status-${id}`}>{errors.length
            ? `Invalid: ${errors.slice(0, 4).map(token => token.slice(0, 24)).join(", ")}${errors.length > 4 ? "…" : ""}. Use three digits per patta.`
            : `${panels.length} unique patte`}</p>
        </div>
      ))}
      <button type="button" onClick={() => {
        const id = nextId.current++
        setBlocks(previous => [...previous, { id, text: "" }])
      }}>+ Add block</button>
      {!ready ? <p role="status">{invalid ? "Fix the invalid entries to compare these blocks."
        : "Enter patte in at least two blocks to see repeats."}</p>
        : !rows.length ? <p role="status">No patta appears in two different blocks.</p>
        : <>
          <div className={styles.controls}>
            <label>Sort by <select value={sort} onChange={event => setSort(event.currentTarget.value as ManualSort)}>
              <option value="most">Most blocks first</option>
              <option value="least">Fewest blocks first</option>
              <option value="patta">Patta (ascending)</option>
            </select></label>
            <label>Show <select value={effectiveFilter} onChange={event => setFilter(event.currentTarget.value)}>
              <option value="all">All repeats</option>
              {counts.map(n => <option key={n} value={n}>Exactly {n} blocks</option>)}
            </select></label>
          </div>
          <p role="status">{visible.length} repeated {visible.length === 1 ? "patta" : "patte"} shown.</p>
          <CopyPatte key={visible.map(row => row.panel + ":" + row.markets.length).join(",")}
            rows={visible} groupLabel="Copy manual results" />
          <table aria-label="Repeated manual patte">
            <thead><tr><th>Patta</th><th>Found in</th><th>Count</th></tr></thead>
            <tbody>{visible.map(({ panel, markets }) => (
              <tr key={panel} data-all={markets.length === used.length}>
                <th scope="row">{panel}</th><td>{markets.join(", ")}</td><td>{markets.length}×</td>
              </tr>
            ))}</tbody>
          </table>
        </>}
    </section>
  )
}
