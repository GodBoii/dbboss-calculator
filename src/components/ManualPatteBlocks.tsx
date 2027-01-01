import { useState } from "react"
import { parsePatteBlock, sortManualRows, type ManualSort } from "@/lib/manual-patte"
import { repeatedDp } from "@/lib/repeated-dp"
import CopyPatte from "./CopyRepeatedPatte"
import styles from "./RepeatedDpSection.module.css"

const examples = ["112 445 000 110", "445 011 330 112"]
const initialBlocks = [{ id: 1, text: "" }, { id: 2, text: "" }]

function focusBlock(id: number) {
  requestAnimationFrame(() => {
    const field = document.getElementById(`patte-block-${id}`)
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: "nearest" })
  })
}

export default function ManualPatteBlocks() {
  const [blocks, setBlocks] = useState(initialBlocks)
  const [undo, setUndo] = useState<{ blocks: typeof blocks; message: string }>()
  const [pasteError, setPasteError] = useState<number>()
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

  const empty = blocks.every(block => !block.text)

  function update(next: typeof blocks, message?: string) {
    setUndo(message ? { blocks, message } : undefined)
    setPasteError(undefined)
    setFilter("all")
    setBlocks(next)
  }

  function edit(id: number, text: string, message?: string) {
    update(blocks.map(block => block.id === id ? { id, text } : block), message)
  }

  async function paste(id: number) {
    const field = document.getElementById(`patte-block-${id}`)
    if (!(field instanceof HTMLTextAreaElement)) return
    field.focus()
    field.scrollIntoView({ block: "nearest" })
    try {
      const text = await navigator.clipboard.readText()
      if (!field.isConnected || field.value) return
      if (text.trim()) {
        setBlocks(current => current.map(block => block.id === id ? { id, text } : block))
        setUndo(undefined)
        setFilter("all")
        setPasteError(undefined)
        return
      }
    } catch {
      // Browsers may require pasting directly into the focused field.
    }
    if (field.isConnected && !field.value) setPasteError(id)
  }

  return (
    <section className={styles.manual} aria-label="Manual patte comparison">
      <div className={styles.toolbar}>
        <h2>Find repeated patte</h2>
        {empty ? <button type="button" onClick={() => {
          update(blocks.map((block, i) => ({ ...block, text: examples[i] ?? "" })))
        }}>Try example</button> : <button type="button" onClick={() => {
          update(initialBlocks, "All blocks cleared")
        }}>Clear all</button>}
      </div>
      <p>Enter 3-digit patte in two or more blocks.</p>
      <details>
        <summary>Formats &amp; matching rules</summary>
        <p>Use 3-digit SP, DP or TP patte only. Separate them with spaces, commas, dashes or new lines. Leave out headings and amounts.</p>
        <p>011 and 110 match. Each patta counts once per block. Nothing is sent to WhatsApp.</p>
      </details>
      {parsed.map(({ id, text, panels, invalid: errors }, index) => (
        <div key={id} className={styles.block}>
          <div className={styles.toolbar}>
            <label htmlFor={`patte-block-${id}`}>Block {id}</label>
            <span id={`patte-count-${id}`}>{panels.length > 0 && `·  ${panels.length} unique`}</span>
            {text ? <button type="button" aria-label={`Clear block ${id}`} onClick={() => {
              edit(id, "", `Block ${id} cleared`)
              focusBlock(id)
            }}>Clear</button> : <button type="button" aria-label={`Paste into block ${id}`} onClick={() => paste(id)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="8" y="2" width="8" height="5" rx="2" />
                <path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 12h8M8 16h6" />
              </svg>Paste
            </button>}
            {blocks.length > 2 && <button type="button" aria-label={`Remove block ${id}`} onClick={() => {
              update(blocks.filter(block => block.id !== id), `Block ${id} removed`)
              focusBlock((blocks[index + 1] ?? blocks[index - 1]).id)
            }} className={styles.remove}>×</button>}
          </div>
          <textarea id={`patte-block-${id}`} value={text} rows={2} spellCheck={false} autoComplete="off"
            placeholder={examples[index % 2]}
            aria-invalid={!!errors.length} aria-describedby={`patte-count-${id} patte-status-${id}`}
            onChange={event => edit(id, event.currentTarget.value)} />
          <div id={`patte-status-${id}`} aria-live="polite">
            {errors.length > 0 && <p>Use 3 digits per patta. Check {errors.slice(0, 4).map(token => token.slice(0, 24)).join(", ")}{errors.length > 4 && "…"}.</p>}
            {pasteError === id && <p>Couldn’t read the clipboard. Paste directly into this block.</p>}
          </div>
        </div>
      ))}
      <button type="button" className={styles.add} onClick={() => {
        const id = blocks[blocks.length - 1].id + 1
        update([...blocks, { id, text: "" }])
        focusBlock(id)
      }}><span aria-hidden="true">+</span> Add block</button>
      {undo && <div className={styles.toolbar}>
        <span role="status">{undo.message}</span>
        <button type="button" onClick={() => {
          update(undo.blocks)
        }}>Undo</button>
      </div>}
      {!ready ? !empty && <p role="status">{invalid ? "Fix the highlighted entries to see repeats."
        : "Add a list to another block to compare."}</p>
        : !rows.length ? <p role="status">No repeats across these {used.length} blocks.</p>
        : <>
          <h3 role="status">{visible.length === rows.length ? rows.length : `${visible.length} of ${rows.length}`} repeated {rows.length === 1 ? "patta" : "patte"}</h3>
          <div className={styles.controls}>
            <label>Sort by <select value={sort} onChange={event => setSort(event.currentTarget.value as ManualSort)}>
              <option value="most">Most blocks</option>
              <option value="least">Fewest blocks</option>
              <option value="patta">Patta ↑</option>
            </select></label>
            <label>Show <select value={effectiveFilter} onChange={event => setFilter(event.currentTarget.value)}>
              <option value="all">All repeats</option>
              {counts.map(n => <option key={n} value={n}>{n} blocks only</option>)}
            </select></label>
          </div>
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
