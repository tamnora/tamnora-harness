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
 * Busca skills en GitHub y devuelve refs (`owner/repo[/slug]`) instalables.
 * Sin token usa la busqueda de repositorios (limitada); con token usa la
 * busqueda de codigo por `filename:SKILL.md`, que es mucho mas precisa.
 */
export async function searchSkillsGithub(query, { token, limit = 10 } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const headers = { 'User-Agent': 'tamnora-harness', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const only = Math.max(1, Math.min(30, Number(limit) || 10));

  if (token) {
    const url = new URL(`${GITHUB_API}/search/code`);
    url.searchParams.set('q', `${q} filename:SKILL.md`);
    url.searchParams.set('per_page', String(only));
    const res = await fetch(url.toString(), { headers });
    if (!res.ok) throw new Error(`GitHub respondio HTTP ${res.status}`);
    const data = await res.json();
    return (data.items ?? [])
      .map((item) => {
        const [owner, repo] = String(item.repository?.full_name ?? '').split('/');
        const parts = String(item.path ?? '').split('/');
        const idx = parts.lastIndexOf('SKILL.md');
        const slug = idx > 0 ? parts[idx - 1] : null;
        return { ref: slug ? `${owner}/${repo}/${slug}` : `${owner}/${repo}`, owner, repo, slug, source: `${owner}/${repo}` };
      })
      .filter((r) => r.owner && r.repo);
  }

  const url = new URL(`${GITHUB_API}/search/repositories`);
  url.searchParams.set('q', `${q} SKILL.md in:readme`);
  url.searchParams.set('per_page', String(only));
  const res = await fetch(url.toString(), { headers });
  if (!res.ok) throw new Error(`GitHub respondio HTTP ${res.status}`);
  const data = await res.json();
  return (data.items ?? [])
    .map((item) => {
      const [owner, repo] = String(item.full_name ?? '').split('/');
      return {
        ref: `${owner}/${repo}`,
        owner,
        repo,
        slug: null,
        source: `${owner}/${repo}`,
        description: item.description ?? '',
      };
    })
    .filter((r) => r.owner && r.repo);
}

/**
 * Directorio de la skill dentro del arbol del repo (el que contiene el
 * `SKILL.md`). Orden: el `<slug>` pedido, un `SKILL.md` en la raiz, la unica
 * skill del repo (muchas skills "de una" viven en `skills/<nombre>/`), o una
 * carpeta que se llame como el repo. Devuelve null si hay varias y ninguna
 * coincide (el caller lista las que hay).
 */
export function resolveSkillDir(entries, { slug, repo } = {}) {
  const dirs = [
    ...new Set(
      entries
        .filter((e) => e.path === 'SKILL.md' || e.path.endsWith('/SKILL.md'))
        .map((e) => e.path.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
    ),
  ].sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  const base = (dir) => dir.split('/').pop();

  if (slug) {
    const match = dirs.find((dir) => dir === slug || base(dir) === slug);
    if (match !== undefined) return match;
  }
  if (dirs.includes('')) return '';
  if (dirs.length === 1) return dirs[0];
  const named = dirs.find((dir) => base(dir) === slug || base(dir) === repo);
  if (named !== undefined) return named;
  return null;
}

/**
 * Baja los archivos de una skill (`SKILL.md` y los del mismo directorio) desde
 * el repositorio de GitHub. Sin `slug`, resuelve la skill del repo (raiz o la
 * unica que tenga).
 */
export async function fetchSkillFromGithub({ owner, repo, slug }) {
  const meta = await ghJson(`${GITHUB_API}/repos/${owner}/${repo}`);
  const ref = meta.default_branch || 'main';
  const tree = await ghJson(`${GITHUB_API}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const entries = (tree.tree ?? []).filter((e) => e.type === 'blob');

  const dir = resolveSkillDir(entries, { slug, repo });
  if (dir === null) {
    const found = [
      ...new Set(
        entries
          .filter((e) => e.path === 'SKILL.md' || e.path.endsWith('/SKILL.md'))
          .map((e) => e.path.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
          .map((d) => d.split('/').pop())
      ),
    ];
    if (!found.length) throw new Error(`No encontre la skill "${slug ?? repo}" en ${owner}/${repo}: el repo no tiene ningún SKILL.md.`);
    throw new Error(
      `No encontre la skill "${slug ?? repo}" en ${owner}/${repo}. El repo tiene ${found.length}: ` +
        `${found.slice(0, 12).join(', ')}${found.length > 12 ? '…' : ''}. Instalá una con ${owner}/${repo}/<slug>.`
    );
  }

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
