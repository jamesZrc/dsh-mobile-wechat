#!/usr/bin/env node
/**
 * 在插件目录里执行 npm publish。
 * 由密码库 exec 调用：token 在 PV_PASSWORD。
 *
 * 注入方式：临时 .npmrc（0600，位于 mkdtemp 目录），通过 NPM_CONFIG_USERCONFIG
 * 指给子进程；无论成败都在 finally 里删除。token 不作为命令行参数出现。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const ROOT = '/opt/dsh-plugins/dsh-mobile-wechat'
const NPM_CLI = '/usr/local/node/lib/node_modules/npm/bin/npm-cli.js'
const token = process.env.PV_PASSWORD

if (!token) {
  console.error('缺少 token：PV_PASSWORD 未注入')
  process.exit(1)
}
if (!existsSync(NPM_CLI)) {
  console.error(`找不到 npm CLI：${NPM_CLI}`)
  process.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'dsh-npmrc-'))
const rcPath = join(dir, '.npmrc')
writeFileSync(rcPath, `//registry.npmjs.org/:_authToken=${token}\n`, { mode: 0o600 })

const env = { ...process.env }
delete env.PV_PASSWORD
env.NPM_CONFIG_USERCONFIG = rcPath

function cleanup() {
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}

try {
  await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [NPM_CLI, 'publish', '--access', 'public', '--registry=https://registry.npmjs.org/', '--no-audit', '--no-fund'],
      { cwd: ROOT, env, stdio: 'inherit' },
    )
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`npm publish 退出码 ${code}`))))
    child.on('error', reject)
  })
} finally {
  cleanup()
}
