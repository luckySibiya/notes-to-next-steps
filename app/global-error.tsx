"use client";

/**
 * The last line of defence: a failure in the root layout itself, where
 * `app/error.tsx` cannot help because the layout that would wrap it is the
 * thing that broke. It has to render its own <html> and <body>, and it cannot
 * rely on the stylesheet having loaded, so the few styles it needs are inline.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f6f3ec", color: "#1a1814" }}>
        <div style={{ maxWidth: 560, margin: "15vh auto", padding: "0 20px" }}>
          <h1 style={{ fontSize: 22, marginBottom: 8 }}>The app failed to start</h1>
          <p style={{ lineHeight: 1.6, color: "#5b5750" }}>
            Your notes are saved in this browser&apos;s storage, not in the page, so they have not been lost. Reloading
            usually clears this.
          </p>
          <button
            onClick={reset}
            style={{
              font: "inherit", padding: "9px 16px", marginTop: 12, cursor: "pointer",
              background: "#1a1814", color: "#f6f3ec", border: "1px solid #1a1814", borderRadius: 8,
            }}
          >
            Try again
          </button>
          {error.digest && <p style={{ color: "#5b5750", fontSize: 13, marginTop: 14 }}>Reference: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
