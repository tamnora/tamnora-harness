import { readFile, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { normalizeExpect } from './task.js';

const DEFAULT_SCRIPT_TIMEOUT = 60;

function outputText(output) {
  return typeof output === 'string' ? output : output == null ? '' : JSON.stringify(output);
}

/** Extract a JSON value from text, tolerating ```json fenced blocks. */
export function extractJson(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { error: 'vacío' };

  try {
    return { value: JSON.parse(trimmed) };
  } catch {
    // try fenced block
  }

  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (match) {
    try {
      return { value: JSON.parse(match[1].trim()) };
    } catch (err) {
      return { error: err.message };
    }
  }

  // inline object/array inside surrounding text
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']'],
  ]) {
    const start = trimmed.indexOf(open);
    const end = trimmed.lastIndexOf(close);
    if (start !== -1 && end > start) {
      try {
        return { value: JSON.parse(trimmed.slice(start, end + 1)) };
      } catch {
        // keep looking
      }
    }
  }

  return { error: 'no se pudo parsear JSON' };
}

/** Minimal JSON Schema validator (type, required, properties, items, enum). */
export function validateSchema(value, schema) {
  const errors = [];
  const check = (val, sch, pointer) => {
    if (!sch || typeof sch !== 'object') return;
    if (sch.type) {
      const types = Array.isArray(sch.type) ? sch.type : [sch.type];
      const actual =
        val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val === 'number' && Number.isInteger(val) ? 'integer' : typeof val;
      const ok = types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
      if (!ok) errors.push(`${pointer}: se esperaba ${types.join('|')}, llegó ${actual}`);
    }
    if (Array.isArray(sch.enum) && !sch.enum.includes(val)) {
      errors.push(`${pointer}: valor no está en enum`);
    }
    if (sch.type === 'object' || sch.properties) {
      for (const req of sch.required ?? []) {
        if (val == null || val[req] === undefined) errors.push(`${pointer}: falta "${req}"`);
      }
      for (const [key, sub] of Object.entries(sch.properties ?? {})) {
        if (val && val[key] !== undefined) check(val[key], sub, `${pointer}.${key}`);
      }
    }
    if (sch.type === 'array' && sch.items && Array.isArray(val)) {
      val.forEach((item, i) => check(item, sch.items, `${pointer}[${i}]`));
    }
  };
  check(value, schema, '$');
  return { valid: errors.length === 0, errors };
}

function runCommand(command, cwd, timeoutSec = DEFAULT_SCRIPT_TIMEOUT) {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true });
    let output = '';
    const append = (d) => {
      if (output.length < 20_000) output += d.toString();
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutSec * 1000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

const SCORERS = {
  exact(spec, ctx) {
    const a = outputText(ctx.output).trim();
    const b = String(spec.value ?? '').trim();
    const match = spec.caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
    return { passed: match, detail: match ? 'coincide' : `esperaba "${b}"` };
  },

  contains(spec, ctx) {
    const haystack = spec.caseSensitive ? outputText(ctx.output) : outputText(ctx.output).toLowerCase();
    const needle = spec.caseSensitive ? String(spec.value ?? '') : String(spec.value ?? '').toLowerCase();
    const match = needle ? haystack.includes(needle) : true;
    return { passed: match, detail: match ? `contiene "${spec.value}"` : `no contiene "${spec.value}"` };
  },

  regex(spec, ctx) {
    try {
      const re = new RegExp(spec.pattern, spec.flags ?? '');
      const match = re.test(outputText(ctx.output));
      return { passed: match, detail: match ? 'regex ok' : `no matchea /${spec.pattern}/` };
    } catch (err) {
      return { passed: false, detail: `regex inválida: ${err.message}` };
    }
  },

  jsonSchema(spec, ctx) {
    const { value, error } = extractJson(outputText(ctx.output));
    if (error) return { passed: false, detail: `JSON inválido: ${error}` };
    const { valid, errors } = validateSchema(value, spec.schema ?? {});
    return { passed: valid, detail: valid ? 'schema ok' : errors.join('; ') };
  },

  toolCalled(spec, ctx) {
    const calls = ctx.toolCalls ?? [];
    const match = calls.some((c) => {
      if (c.name !== spec.name) return false;
      if (!spec.argsContains) return true;
      return JSON.stringify(c.args ?? {}).includes(spec.argsContains);
    });
    return {
      passed: match,
      detail: match ? `llamó ${spec.name}` : `no llamó ${spec.name}`,
    };
  },

  async fileExists(spec, ctx) {
    try {
      await access(path.join(ctx.workspaceDir, spec.path));
      return { passed: true, detail: `${spec.path} existe` };
    } catch {
      return { passed: false, detail: `${spec.path} no existe` };
    }
  },

  async fileContains(spec, ctx) {
    try {
      const content = await readFile(path.join(ctx.workspaceDir, spec.path), 'utf8');
      const match = content.includes(spec.value);
      return { passed: match, detail: match ? `${spec.path} contiene "${spec.value}"` : `no contiene` };
    } catch (err) {
      return { passed: false, detail: `no se pudo leer ${spec.path}: ${err.message}` };
    }
  },

  async script(spec, ctx) {
    const { code, output } = await runCommand(spec.command, ctx.workspaceDir, spec.timeout);
    const expected = spec.exit ?? 0;
    return {
      passed: code === expected,
      detail: `exit ${code} (esperado ${expected})${output ? `: ${output.slice(0, 200)}` : ''}`,
    };
  },

  async llmJudge(spec, ctx) {
    if (!ctx.judge) return { passed: false, detail: 'no hay modelo juez configurado' };
    return ctx.judge({ criteria: spec.criteria, output: outputText(ctx.output), input: ctx.input });
  },
};

const DEFAULT_SCORER_NAMES = Object.keys(SCORERS);

/**
 * Evaluate a task result against its scorers.
 * @param {object} task
 * @param {{output:any, toolCalls?:object[], workspaceDir:string, input?:string, judge?:Function}} ctx
 * @param {string[]} [scorerNames] - subset of scorers to use
 */
export async function runScorers(task, ctx, scorerNames = DEFAULT_SCORER_NAMES) {
  const specs = normalizeExpect(task.expect);
  if (!specs.length) return { passed: true, score: 1, details: [] };

  const details = [];
  for (const spec of specs) {
    if (!scorerNames.includes(spec.type) || !SCORERS[spec.type]) {
      details.push({ scorer: spec.type, passed: false, detail: 'scorer desconocido' });
      continue;
    }
    let result;
    try {
      result = await SCORERS[spec.type](spec, ctx);
    } catch (err) {
      result = { passed: false, detail: `error: ${err.message}` };
    }
    details.push({ scorer: spec.type, ...result });
  }

  const passedCount = details.filter((d) => d.passed).length;
  return {
    passed: passedCount === details.length,
    score: details.length ? passedCount / details.length : 1,
    details,
  };
}

export { SCORERS, DEFAULT_SCORER_NAMES };
