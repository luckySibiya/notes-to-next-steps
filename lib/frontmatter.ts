export interface SampleNote {
  file: string;
  title: string;
  noteDate: string;
  project: string | null;
  text: string;
}

/** Reads the small YAML-style header at the top of each sample file. */
export function parseSample(file: string, raw: string): SampleNote {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta: Record<string, string> = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^(\w+):\s*(.*)$/);
      if (kv) meta[kv[1]] = kv[2].trim();
    }
  }
  return {
    file,
    title: meta.title || file,
    noteDate: meta.noteDate || new Date().toISOString().slice(0, 10),
    project: meta.project || null,
    text: (m ? m[2] : raw).trim(),
  };
}
