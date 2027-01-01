import { useEffect, useState } from "react"
import { formatBetForCopy } from "@/lib/bet-copy-format"
import type { repeatedDp } from "@/lib/repeated-dp"
import styles from "./RepeatedDpSection.module.css"

export default function CopyPatte({ rows, groupLabel = "Copy repeated DP patte" }: { rows: ReturnType<typeof repeatedDp>; groupLabel?: string }) {
  const [feedback, setFeedback] = useState<{ copied: string } | { manual: string } | null>(null)
  const counts = [...new Set(rows.map(row => row.markets.length))].sort((a, b) => a - b)

  useEffect(() => {
    if (!feedback || !("copied" in feedback)) return
    const timer = setTimeout(() => setFeedback(null), 2000)
    return () => clearTimeout(timer)
  }, [feedback])

  async function copy(count: number | null, label: string) {
    const matches = count === null ? rows : rows.filter(row => row.markets.length === count)
    let text = matches.map(row => row.panel).join(" ")
    try {
      text = formatBetForCopy(text)
      await navigator.clipboard.writeText(text)
      setFeedback({ copied: label })
    } catch {
      setFeedback({ manual: text })
    }
  }

  return (
    <div className={styles.copy} role="group" aria-label={groupLabel}>
      {[...counts, null].map(count => {
        const label = count === null ? "Copy all" : `Copy ${count}×`
        const copied = feedback && "copied" in feedback && feedback.copied === label
        return (
          <button key={label} type="button" aria-label={label} onClick={() => copy(count, label)}>
            <span aria-live="polite">{copied ? "Copied" : label}</span>
          </button>
        )
      })}
      {feedback && "manual" in feedback && (
        <label role="alert">
          Copy unavailable. Select the patte below to copy manually.
          <textarea readOnly value={feedback.manual} onFocus={event => event.currentTarget.select()} />
        </label>
      )}
    </div>
  )
}
