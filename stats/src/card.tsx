import type { JSX } from "solid-js"

export function Card(props: { label: string; value: JSX.Element; sub: JSX.Element; tone?: "accent" | "success" }) {
  return (
    <div class="oc-stats-card">
      <div class="oc-stats-card-label">{props.label}</div>
      <div
        classList={{
          "oc-stats-card-value": true,
          "oc-stats-accent": props.tone === "accent",
          "oc-stats-success": props.tone === "success",
        }}
      >
        {props.value}
      </div>
      <div class="oc-stats-card-sub">{props.sub}</div>
    </div>
  )
}
