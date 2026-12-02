/**
 * dsh-mobile-wechat host half.
 *
 * The whole feature is browser-side: this Host entry exists so the profile
 * composition carries the package (and the Web client bundle row is published
 * with it). It owns no services, routes, or model-facing tools.
 *
 * @module dsh-mobile-wechat
 */

/** Cordis plugin name. */
export const name = 'dsh-mobile-wechat'

/**
 * Host entry: log the mount and nothing else.
 * @param {object} ctx - Host plugin context.
 * @returns {void}
 */
export function apply (ctx) {
  ctx.logger?.info?.('[dsh-mobile-wechat] mounted (browser bundle owns the UI)')
}

export default { name, apply }
