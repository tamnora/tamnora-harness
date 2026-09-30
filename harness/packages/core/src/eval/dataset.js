import { readFile } from 'node:fs/promises';

/**
 * Load an evaluation dataset. Supports:
 *  - a JSON array of tasks
 *  - a single JSON object ({ tasks: [...] } or one task)
 *  - JSONL (one task per line)
 *
 * @param {string} file
 * @returns {Promise<object[]>}
 */
export async function loadDataset(file) {
  const raw = await readFile(file, 'utf8');
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // JSONL: each non-empty line is a standalone JSON object
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) {
    return parseJsonl(trimmed, file);
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Fall back to JSONL (multi-line pretty JSON would have parsed above)
    return parseJsonl(trimmed, file);
  }

  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.tasks)) return parsed.tasks;
  return [parsed];
}

function parseJsonl(text, file) {
  const tasks = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    try {
      tasks.push(JSON.parse(line));
    } catch (err) {
      throw new Error(`Línea ${index + 1} inválida en ${file}: ${err.message}`);
    }
  });
  return tasks;
}
