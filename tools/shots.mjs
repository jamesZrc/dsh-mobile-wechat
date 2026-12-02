/**
 * Capture the plugin's mobile screens from a live dsh web server.
 * Usage: node tools/shots.mjs <cookie> <outdir>
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const require = createRequire('/home/node/my/jd-price-protect/')
const { chromium } = require('playwright-core')
const executablePath = '/home/node/.cache/ms-playwright/chromium-1194/chrome-linux/chrome'
const cookie = process.argv[2]
const outDir = process.argv[3] ?? '/tmp/wx-shots'
fs.mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
const [name, value] = cookie.split('=')
await context.addCookies([{ name, value, domain: '127.0.0.1', path: '/', httpOnly: true }])
const page = await context.newPage()
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
page.on('pageerror', e => errors.push('PAGEERROR ' + String(e).slice(0, 400)))
await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForSelector('.dwx-cell', { timeout: 45000 }).catch(() => {})
await page.waitForTimeout(1200)
await page.screenshot({ path: path.join(outDir, '01-chats.png') })
// 任务组
await page.getByRole('button', { name: '工作区' }).click()
await page.waitForTimeout(700)
await page.screenshot({ path: path.join(outDir, '02-groups.png') })
// 设置页
await page.getByRole('button', { name: '设置', exact: true }).click()
await page.waitForTimeout(700)
await page.screenshot({ path: path.join(outDir, '04-me.png') })
// 自动化：设置 → 自动化任务（PC 原生任务面板）
await page.locator('.dwx-cell', { has: page.locator('.dwx-cell-title', { hasText: /^自动化任务$/ }) }).first().click()
await page.waitForTimeout(2600)
await page.screenshot({ path: path.join(outDir, '03-automation.png') })
if (await page.locator('.dwx-panel-return').count() > 0) {
  await page.locator('.dwx-panel-return').click()
  await page.waitForTimeout(900)
}
// back to chats, open new sheet
await page.getByRole('button', { name: '会话', exact: true }).click()
await page.waitForTimeout(500)
await page.getByRole('button', { name: '发起会话' }).click()
await page.waitForTimeout(700)
await page.screenshot({ path: path.join(outDir, '05-new-chat-page.png') })
await page.getByRole('button', { name: '返回会话列表' }).click()
await page.waitForTimeout(700)
// open a text-heavy chat for the docs (fall back to the first row)
const preferred = page.locator('.dwx-cell', { hasText: '实现 DSH 密码管理插件' }).first()
if (await preferred.count() > 0) await preferred.click()
else await page.locator('.dwx-cell').first().click()
await page.waitForTimeout(4500)
await page.screenshot({ path: path.join(outDir, '06-chat-bottom.png') })
await page.evaluate(() => { const s = document.querySelector('[data-dwx-scroll]'); if (s) s.scrollTop = 0 })
await page.waitForTimeout(1200)
await page.screenshot({ path: path.join(outDir, '07-chat-top.png') })
// more sheet
await page.getByRole('button', { name: '更多' }).click()
await page.waitForTimeout(700)
await page.screenshot({ path: path.join(outDir, '08-chat-menu.png') })
await page.mouse.click(30, 420)
await page.waitForTimeout(700)
// back to list
await page.getByRole('button', { name: '返回会话列表' }).click()
await page.waitForTimeout(800)
await page.screenshot({ path: path.join(outDir, '09-back-list.png') })
// settings (responsive modal)
await page.getByRole('button', { name: '设置', exact: true }).click()
await page.waitForTimeout(400)
await page.getByRole('button', { name: /全部设置/ }).first().click()
await page.waitForTimeout(1500)
await page.screenshot({ path: path.join(outDir, '10-settings.png') })
await page.evaluate(() => {
  const dialogs = [...document.querySelectorAll('[role="dialog"]')]
  const settings = dialogs.find(dialog => dialog.getBoundingClientRect().width > 200)
  const close = settings && settings.querySelector('[class*="_close"]')
  if (close) close.click()
})
await page.waitForTimeout(800)
// plugins page in panel view
await page.getByRole('button', { name: '设置', exact: true }).click()
await page.waitForTimeout(400)
await page.getByRole('button', { name: /^插件/ }).first().click()
await page.waitForTimeout(1800)
await page.screenshot({ path: path.join(outDir, '11-plugins.png') })
console.log('ERRORS', JSON.stringify(errors.slice(0, 6), null, 1))
console.log('saved to', outDir)
await browser.close()
