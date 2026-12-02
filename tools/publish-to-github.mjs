#!/usr/bin/env node
/**
 * 用 GitHub REST API 把插件仓库建好并上传全部文件。
 * 本机没有 git / gh，所以走 Git Data API（blobs → tree → commit → ref）。
 *
 * token 来源（任选其一，按优先级）：
 *   PV_PASSWORD      —— 密码库 exec 注入的凭据（推荐）
 *   GITHUB_TOKEN     —— 普通环境变量
 *
 *   node tools/publish-to-github.mjs --dry-run   # 只看会上传什么
 *   node tools/publish-to-github.mjs             # 真正建仓库并上传
 *
 * 可选环境变量：
 *   GH_OWNER   覆盖 token 所属账号
 *   GH_REPO    覆盖仓库名（默认 dsh-zrc-usage）
 *   GH_BRANCH  覆盖分支名（默认 main）
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const TOKEN = process.env.PV_PASSWORD || process.env.GITHUB_TOKEN
const REPO = process.env.GH_REPO || PKG.name
const BRANCH = process.env.GH_BRANCH || 'main'
const DRY = process.argv.includes('--dry-run')

if (!TOKEN) {
  console.error('缺少 token：请通过密码库 exec 注入 PV_PASSWORD，或设置 GITHUB_TOKEN。')
  process.exit(1)
}

const IGNORE = new Set(['node_modules', '.git', 'dist', '.DS_Store'])
const IGNORE_EXT = ['.tgz']

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (IGNORE.has(name) || IGNORE_EXT.some((e) => name.endsWith(e))) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const files = walk(ROOT)
  .map((full) => ({ full, path: relative(ROOT, full).split(sep).join('/') }))
  .filter((f) => !f.path.startsWith('.git/'))
  .sort((a, b) => a.path.localeCompare(b.path))

const totalBytes = files.reduce((n, f) => n + statSync(f.full).size, 0)
console.log(`待上传 ${files.length} 个文件，共 ${(totalBytes / 1024).toFixed(1)} kB`)
if (DRY) {
  for (const f of files) console.log('  ', f.path)
  process.exit(0)
}

const API = 'https://api.github.com'
async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dsh-zrc-usage-publisher',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const scopes = res.headers.get('x-oauth-scopes')
    const err = new Error(
      `${method} ${path} → HTTP ${res.status}: ${typeof data === 'string' ? data : data?.message}` +
        (scopes != null ? `（token scopes: "${scopes}"）` : ''),
    )
    err.status = res.status
    err.data = data
    err.scopes = scopes
    throw err
  }
  return data
}

const user = await api('GET', '/user')
const owner = process.env.GH_OWNER || user.login
console.log(`已认证：${owner}${user.name ? `（${user.name}）` : ''}`)

// 1) 仓库：不存在则创建
let repo
try {
  repo = await api('GET', `/repos/${owner}/${REPO}`)
  console.log(`仓库已存在：${repo.html_url}`)
} catch (e) {
  if (e.status !== 404) throw e
  repo = await api('POST', '/user/repos', {
    name: REPO,
    private: false,
    description: PKG.description,
    has_issues: true,
    has_wiki: false,
    auto_init: true,
  })
  console.log(`已创建仓库：${repo.html_url}`)
}

// 2) 当前分支头（auto_init 后 main 一定存在）
let headSha = null
let baseTree = null
try {
  const ref = await api('GET', `/repos/${owner}/${REPO}/git/ref/heads/${BRANCH}`)
  headSha = ref.object.sha
  const commit = await api('GET', `/repos/${owner}/${REPO}/git/commits/${headSha}`)
  baseTree = commit.tree.sha
  console.log(`分支 ${BRANCH} 当前 commit：${headSha.slice(0, 8)}`)
} catch (e) {
  if (e.status !== 404) throw e
  console.log(`分支 ${BRANCH} 尚不存在，将新建`)
}

// 3) 逐个上传 blob
console.log('上传文件…')
const tree = []
for (const f of files) {
  const content = readFileSync(f.full).toString('base64')
  const blob = await api('POST', `/repos/${owner}/${REPO}/git/blobs`, {
    content,
    encoding: 'base64',
  })
  tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha })
  console.log(`  ✓ ${f.path}`)
}

// 4) tree → commit → 推进分支
const newTree = await api('POST', `/repos/${owner}/${REPO}/git/trees`, {
  base_tree: baseTree || undefined,
  tree,
})
const commitBody = {
  message: `Add ${REPO} v${PKG.version}`,
  tree: newTree.sha,
  parents: headSha ? [headSha] : [],
}
const newCommit = await api('POST', `/repos/${owner}/${REPO}/git/commits`, commitBody)
if (headSha) {
  await api('PATCH', `/repos/${owner}/${REPO}/git/refs/heads/${BRANCH}`, { sha: newCommit.sha, force: true })
} else {
  await api('POST', `/repos/${owner}/${REPO}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: newCommit.sha })
}
console.log(`已提交：${repo.html_url}/commit/${newCommit.sha}`)

// 5) topics
try {
  await api('PUT', `/repos/${owner}/${REPO}/topics`, {
    names: ['dsh-plugin', 'deepseek-harness', 'deepseek', 'balance', 'token-usage'],
  })
  console.log('已设置 topics')
} catch (e) {
  console.warn(`topics 设置失败（不影响发布）：${e.message}`)
}

console.log(`\n✅ 完成：${repo.html_url}`)
