// Importa skills desde skills.sh resolviendolas por GitHub (la API de skills.sh
// requiere un token OIDC de Vercel, pero los skills salen de repos de GitHub).

const GITHUB_API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

/**
 * Acepta una URL de skills.sh (`https://skills.sh/<owner>/<repo>/<slug>`), una
 * de GitHub, o un id `owner/repo[/slug]`. Devuelve `{ owner, repo, slug }`.
 */
export function parseSkillRef(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  let url = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  if (url) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (/(^|\.)skills\.sh$/i.test(url.hostname) && parts.length >= 3) {
      return { owner: parts[0], repo: parts[1], slug: parts[2] };
    }
    if (url.hostname === 'github.com' && parts.length >= 2) {
      return { owner: parts[0], repo: parts[1], slug: parts[2] ?? null };
    }
    return null;
  }
  const parts = raw.replace(/^\/+/, '').split('/').filter(Boolean);
  if (parts.length === 3) return { owner: parts[0], repo: parts[1], slug: parts[2] };
  if (parts.length === 2) return { owner: parts[0], repo: parts[1], slug: null };
  return null;
}

async function ghJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'tamnora-harness', Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub respondio HTTP ${res.status}`);
  return res.json();
}

/**
 * Baja los archivos de una skill (`SKILL.md` y los del mismo directorio) desde
 * el repositorio de GitHub. Sin `slug`, toma el `SKILL.md` de la raiz.
 */
export async function fetchSkillFromGithub({ owner, repo, slug }) {
  const meta = await ghJson(`${GITHUB_API}/repos/${owner}/${repo}`);
  const ref = meta.default_branch || 'main';
  const tree = await ghJson(`${GITHUB_API}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const entries = (tree.tree ?? []).filter((e) => e.type === 'blob');

  let dir = null;
  if (slug) {
    const matches = entries
      .filter((e) => e.path.endsWith(`/${slug}/SKILL.md`) || e.path === `${slug}/SKILL.md`)
      .sort((a, b) => a.path.length - b.path.length);
    if (matches.length) dir = matches[0].path.slice(0, -'SKILL.md'.length).replace(/\/$/, '');
  }
  if (dir === null && !slug) {
    const root = entries.find((e) => e.path === 'SKILL.md');
    if (root) dir = '';
  }
  if (dir === null) throw new Error(`No encontre la skill "${slug ?? repo}" en ${owner}/${repo}.`);

  const prefix = dir ? `${dir}/` : '';
  const paths = entries
    .filter((e) => e.path.startsWith(prefix) && e.path !== prefix)
    .map((e) => e.path);
  if (!paths.some((p) => p === `${prefix}SKILL.md`)) throw new Error('La skill no tiene SKILL.md.');

  const files = [];
  for (const path of paths) {
    const res = await fetch(`${RAW}/${owner}/${repo}/${encodeURIComponent(ref)}/${path}`);
    if (!res.ok) continue;
    files.push({ path: path.slice(prefix.length), contents: await res.text() });
  }
  return { id: slug || repo, source: `${owner}/${repo}`, slug: slug || repo, files };
}
