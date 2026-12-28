"use client";



export const SHORTCUTS: Array<[string, string]> = [
  ["1 - 5", "Jump to a section"],
  ["[ / ]", "Previous / next section"],
  ["n", "Add notes"],
  ["/", "Search all items"],
  ["j / k", "Move down / up the item list"],
  ["x", "Tick the highlighted item off"],
  ["u  or  \u2318Z", "Undo the last change"],
  ["?", "Show or hide this list"],
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  // Esc is handled globally; this traps nothing, so the page stays usable behind it.
  return (
    <div className="panel shortcuts" role="dialog" aria-label="Keyboard shortcuts">
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Keyboard shortcuts</h2>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <dl className="kbd-list">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys}>
            <dt><kbd>{keys}</kbd></dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">Shortcuts are off while you are typing in a field.</p>
    </div>
  );
}

/* ---------- Account and sync ---------- */
