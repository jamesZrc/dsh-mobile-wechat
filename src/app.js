/**
 * dsh-mobile-wechat — browser half.
 *
 * Renders a WeChat-shaped mobile shell (会话列表 / 聊天页 / 通讯录 / 发现 / 我)
 * into the shell.overlay slot and restyles the real DSH conversation beneath it
 * into the chat page. Everything is gated on a mobile media query: a desktop
 * window sees the stock DSH interface, untouched.
 *
 * The module is a hand-written `window.__ModuleLoader__` factory so no build
 * step is required; `tools/build.mjs` only inlines src/style.css.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mobile-wechat',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    /** Inlined by tools/build.mjs from src/style.css. */
    const CSS = __WX_CSS__

    const VERSION = '0.1.42'
    const STYLE_ID = 'dsh-mobile-wechat-style'
    const MOBILE_MQ = '(max-width: 640px), (max-width: 1024px) and (pointer: coarse)'
    const DAY_MS = 86400000
    const AVATAR_COLORS = [
      '#07c160', '#1485ee', '#fa9d3b', '#f56c6c', '#8e7cc3',
      '#4cb8c4', '#d97757', '#5b8def', '#e6a23c', '#7a9e7e',
    ]

    /* ------------------------------------------------------------------ utils */

    /**
     * Deterministic small hash for palette picking.
     * @param {string} text - session id or path.
     * @returns {number} non-negative integer.
     */
    function hash (text) {
      let value = 0
      for (let index = 0; index < text.length; index += 1) {
        value = (value * 31 + text.charCodeAt(index)) | 0
      }
      return Math.abs(value)
    }

    /**
     * Palette color for one identity.
     * @param {string} id - stable identity.
     * @returns {string} css color.
     */
    function avatarColor (id) {
      return AVATAR_COLORS[hash(String(id)) % AVATAR_COLORS.length]
    }

    /**
     * Last path segment.
     * @param {string | undefined} value - path.
     * @returns {string} basename.
     */
    function basename (value) {
      if (typeof value !== 'string' || value === '') return ''
      const parts = value.replace(/[\\/]+$/u, '').split(/[\\/]/u)
      return parts[parts.length - 1] || value
    }

    /**
     * First visible glyph for an avatar.
     * @param {string} text - display title.
     * @returns {string} one character.
     */
    function avatarGlyph (text) {
      const trimmed = String(text || '').trim()
      if (trimmed === '') return '·'
      const chars = Array.from(trimmed)
      return chars[0]
    }

    /**
     * WeChat-style relative time label.
     * @param {number} timestamp - epoch ms.
     * @returns {string} label.
     */
    function formatTime (timestamp) {
      if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
      const now = new Date()
      const then = new Date(timestamp)
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const startThen = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()
      const dayDiff = Math.round((startToday - startThen) / DAY_MS)
      const hm = String(then.getHours()).padStart(2, '0') + ':' + String(then.getMinutes()).padStart(2, '0')
      if (dayDiff <= 0) return hm
      if (dayDiff === 1) return '昨天'
      if (dayDiff < 7) return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][then.getDay()]
      if (dayDiff < 365) return (then.getMonth() + 1) + '月' + then.getDate() + '日'
      return then.getFullYear() + '/' + (then.getMonth() + 1) + '/' + then.getDate()
    }

    /**
     * Flatten a message preview down to one plain line.
     * @param {unknown} value - arbitrary text.
     * @returns {string} normalized preview.
     */
    function plainPreview (value) {
      if (typeof value !== 'string') return ''
      return value
        .replace(/```[\s\S]*?```/gu, ' ')
        .replace(/`([^`]*)`/gu, '$1')
        .replace(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
        .replace(/[*_~]{1,3}([^*_~\n]+)[*_~]{1,3}/gu, '$1')
        .replace(/[*_~]{1,3}/gu, '')
        .replace(/^[#>\-*\s]+/gmu, '')
        .replace(/\s+/gu, ' ')
        .trim()
        .slice(0, 80)
    }

    /**
     * Convert one Host session-list row into our list row shape.
     * @param {object} item - `session/list` item.
     * @returns {object} list row.
     */
    function apiRow (item) {
      const projections = item && item.projections && item.projections.values
      const outline = projections && Array.isArray(projections.turnOutline) ? projections.turnOutline : []
      let preview = ''
      for (let index = outline.length - 1; index >= 0; index -= 1) {
        const turn = outline[index] || {}
        const candidate = plainPreview(turn.response) || plainPreview(turn.prompt)
        if (candidate !== '') { preview = candidate; break }
      }
      const title = typeof projections?.title === 'string' && projections.title !== ''
        ? projections.title
        : (basename(item?.cwd) || '会话')
      const cwd = typeof item?.cwd === 'string' ? item.cwd : ''
      return {
        id: String(item?.sessionId ?? ''),
        title,
        cwd,
        updatedAt: Number(item?.updatedAt ?? 0),
        running: item?.running === true,
        blank: item?.blank === true,
        preview,
      }
    }

    /**
     * Convert one client SessionSummary into our list row shape.
     * @param {object} summary - SessionSummary.
     * @returns {object} list row.
     */
    function summaryRow (summary) {
      return {
        id: String(summary.id),
        title: summary.displayTitle || basename(summary.cwd) || '会话',
        cwd: typeof summary.cwd === 'string' ? summary.cwd : '',
        updatedAt: Number(summary.updatedAt ?? 0),
        running: summary.running === true,
        blank: summary.blank === true,
        preview: '',
      }
    }

    /**
     * RPC call against the DSH Host API with the page's own browser session.
     * @param {string} method - remote method name.
     * @param {object} args - request args.
     * @returns {Promise<any>} remote value.
     */
    async function rpc (method, args) {
      const response = await fetch('/api/' + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: crypto.randomUUID(),
          method,
          payload: { args },
        }),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const body = await response.json()
      if (!body || !body.result || body.result.ok !== true) {
        const message = body?.result?.error?.message ?? 'RPC failed'
        throw new Error(String(message))
      }
      return body.result.value
    }

    /* ------------------------------------------------------------------ icons */

    /** Build one stroked 24x24 svg icon. */
    function svg (paths, options) {
      const opts = options || {}
      return h('svg', {
        viewBox: '0 0 24 24',
        fill: opts.fill ? 'currentColor' : 'none',
        stroke: opts.fill ? 'none' : 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, paths.map((path, index) => h('path', { key: index, d: path })))
    }

    /** Official DSH fish mark geometry (matches the desktop brand mark). */
    const FISH_LOGO_PATH = 'M22.9168 1.43018C22.6713 1.31018 22.5658 1.53918 22.4223 1.65519C22.3733 1.69269 22.3318 1.74169 22.2903 1.78669C21.9317 2.1697 21.5127 2.42121 20.9657 2.39121C20.1657 2.34621 19.4827 2.59771 18.8787 3.20973C18.7502 2.45521 18.3236 2.0047 17.6746 1.71569C17.3351 1.56568 16.9916 1.41518 16.7536 1.08867C16.5876 0.856163 16.5421 0.597155 16.4591 0.341647C16.4061 0.187643 16.3536 0.0301382 16.1761 0.00363739C15.9836 -0.0263635 15.9081 0.135141 15.8326 0.270145C15.5306 0.822162 15.4136 1.43018 15.4251 2.0462C15.4516 3.43174 16.0366 4.53527 17.1991 5.3203C17.3311 5.4103 17.3651 5.5003 17.3236 5.63181C17.2441 5.90231 17.1501 6.16482 17.0671 6.43533C17.0141 6.60784 16.9351 6.64584 16.7501 6.57033C16.1121 6.30383 15.5611 5.90931 15.074 5.4328C14.2475 4.63328 13.5 3.75075 12.568 3.05973C12.349 2.89822 12.13 2.74822 11.9034 2.60522C10.9524 1.68169 12.028 0.923165 12.277 0.833162C12.5375 0.739159 12.3675 0.41615 11.5259 0.42015C10.6844 0.42365 9.91439 0.705658 8.93286 1.08117C8.78935 1.13767 8.63835 1.17867 8.48384 1.21267C7.59332 1.04367 6.66829 1.00617 5.70226 1.11517C3.88321 1.31768 2.43016 2.1777 1.36213 3.64575C0.0790928 5.4103 -0.222916 7.41536 0.146595 9.50642C0.535106 11.7105 1.66014 13.535 3.38869 14.9616C5.18125 16.4406 7.24581 17.1657 9.60138 17.0266C11.0319 16.9441 12.6245 16.7526 14.421 15.2321C14.874 15.4576 15.3496 15.5476 16.1381 15.6151C16.7456 15.6716 17.3306 15.5851 17.7836 15.4911C18.4931 15.3411 18.4441 14.6841 18.1876 14.5636C16.1081 13.595 16.5646 13.9891 16.1496 13.67C17.2061 12.42 18.8202 10.1979 19.3182 7.17235C19.3672 6.83834 19.4297 6.36783 19.4222 6.09732C19.4182 5.93231 19.4562 5.86831 19.6447 5.84931C20.1657 5.78931 20.6712 5.64681 21.1357 5.3913C22.4833 4.65528 23.0268 3.44624 23.1548 1.9972C23.1738 1.77569 23.1508 1.54668 22.9168 1.43018ZM11.1749 14.4736C9.15936 12.889 8.18184 12.3675 7.77832 12.39C7.40081 12.4125 7.46881 12.8445 7.55182 13.126C7.63882 13.404 7.75182 13.5955 7.91033 13.8396C8.01983 14.0011 8.09533 14.2411 7.80083 14.4216C7.15181 14.8231 6.02327 14.2866 5.97027 14.2601C4.65673 13.4865 3.5587 12.4655 2.78467 11.069C2.03715 9.72493 1.60314 8.28289 1.53164 6.74384C1.51264 6.37233 1.62214 6.24082 1.99215 6.17332C2.47916 6.08332 2.98118 6.06432 3.46769 6.13582C5.52476 6.43633 7.27581 7.35586 8.74385 8.8129C9.58188 9.64243 10.2159 10.634 10.8689 11.6025C11.5634 12.631 12.3105 13.611 13.262 14.4146C13.598 14.6961 13.866 14.9101 14.1225 15.0681C13.349 15.1546 12.058 15.1731 11.1749 14.4746L11.1749 14.4736ZM12.141 8.25988C12.141 8.09488 12.273 7.96338 12.439 7.96338C12.4765 7.96338 12.5105 7.97088 12.541 7.98188C12.5825 7.99688 12.6205 8.01938 12.6505 8.05338C12.7035 8.10588 12.7335 8.18088 12.7335 8.25988C12.7335 8.42489 12.6015 8.55639 12.4355 8.55639C12.2695 8.55639 12.141 8.42489 12.141 8.25988ZM15.1415 9.79893C14.949 9.87793 14.7565 9.94544 14.5715 9.95294C14.2845 9.96794 13.9715 9.85143 13.8015 9.70893C13.5375 9.48742 13.3485 9.36342 13.2695 8.97691C13.2355 8.8119 13.2545 8.55639 13.2845 8.40989C13.3525 8.09438 13.277 7.89187 13.0545 7.70787C12.8735 7.55786 12.643 7.51636 12.39 7.51636C12.2955 7.51636 12.209 7.47486 12.1445 7.44136C12.039 7.38886 11.9519 7.25735 12.035 7.09585C12.0615 7.04335 12.19 6.91584 12.22 6.89334C12.5635 6.69784 12.9595 6.76184 13.326 6.90834C13.6655 7.04735 13.9225 7.30236 14.292 7.66287C14.6695 8.09838 14.7375 8.21838 14.9525 8.54539C15.1225 8.8009 15.277 9.06341 15.3831 9.36392C15.4471 9.55142 15.3641 9.70493 15.1415 9.79893Z'

    /**
     * DSH whale mark (not the WeChat logo) used as the assistant identity.
     * @param {object} props - optional className.
     * @returns {object} React element.
     */
    function FishLogo (props) {
      return h('svg', {
        viewBox: '0 0 23.16 17.04',
        fill: 'currentColor',
        className: props && props.className ? props.className : undefined,
        'aria-hidden': 'true',
      }, h('path', { d: FISH_LOGO_PATH }))
    }

    const Icons = {
      back: () => svg(['M15 5l-7 7 7 7']),
      more: () => h('svg', { viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' },
        [0, 1, 2].map(index => h('circle', { key: index, cx: 5 + index * 7, cy: 12, r: 1.7 }))),
      plus: () => svg(['M12 5v14', 'M5 12h14']),
      search: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 11, cy: 11, r: 6 }), h('path', { key: 'l', d: 'M16 16l4 4' })]),
      chevron: () => svg(['M9 5l7 7-7 7']),
      chat: () => svg(['M4 6.5A2.5 2.5 0 016.5 4h11A2.5 2.5 0 0120 6.5v7a2.5 2.5 0 01-2.5 2.5H9l-5 4V6.5z']),
      contacts: () => svg(['M5 4h11a2 2 0 012 2v12a2 2 0 01-2 2H5z', 'M8 4v16', 'M15 9.5a2 2 0 11-4 0 2 2 0 014 0z', 'M10 14.5c1.7 0 3 1 3 2.2']),
      discover: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 12, cy: 12, r: 8 }), h('path', { key: 'n', d: 'M15.2 8.8l-1.9 4.5-4.5 1.9 1.9-4.5 4.5-1.9z' })]),
      me: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 12, cy: 8.5, r: 3.5 }), h('path', { key: 'b', d: 'M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6' })]),
      folder: () => svg(['M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z']),
      plug: () => svg(['M9 4v4', 'M15 4v4', 'M6 8h12v3a6 6 0 01-6 6 6 6 0 01-6-6V8z', 'M12 17v4']),
      clock: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 12, cy: 12, r: 8 }), h('path', { key: 'h', d: 'M12 7.5V12l3 2' })]),
      chart: () => svg(['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2']),
      settings: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 12, cy: 12, r: 3 }), h('path', { key: 'g', d: 'M19.4 13.5a7.8 7.8 0 000-3l1.7-1.3-2-3.4-2 .8a7.8 7.8 0 00-2.6-1.5L14 2.8h-4l-.5 2.3a7.8 7.8 0 00-2.6 1.5l-2-.8-2 3.4 1.7 1.3a7.8 7.8 0 000 3l-1.7 1.3 2 3.4 2-.8a7.8 7.8 0 002.6 1.5l.5 2.3h4l.5-2.3a7.8 7.8 0 002.6-1.5l2 .8 2-3.4-1.7-1.3z' })]),
      info: () => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        [h('circle', { key: 'c', cx: 12, cy: 12, r: 8 }), h('path', { key: 'l', d: 'M12 11v5' }), h('circle', { key: 'd', cx: 12, cy: 8.2, r: 1 })]),
      sessions: () => svg(['M4 4h16v12H8l-4 4V4z', 'M8 8h8', 'M8 11.5h5']),
      workspace: () => svg(['M3 8h18v11H3z', 'M9 8V6a2 2 0 012-2h2a2 2 0 012 2v2']),
      desktop: () => svg(['M3 5h18v11H3z', 'M8 20h8', 'M12 16v4']),
      skills: () => svg(['M4 5.5A2.5 2.5 0 016.5 3H20v18H6.5A2.5 2.5 0 014 18.5v-13z', 'M8 3v18', 'M11.5 8h5', 'M11.5 12h5']),
      refresh: () => svg(['M20 12a8 8 0 11-2.3-5.6', 'M20 4v5h-5']),
    }

    /* ------------------------------------------------------------------ store */

    /**
     * Create one tiny observable store. One instance per plugin mount.
     * @returns {object} store handle.
     */
    function createStore () {
      const cachedSessions = readSessionCache()
      let state = {
        view: 'tabs',
        tab: 'chats',
        panelKind: null,
        panelReturnTab: 'me',
        chatId: null,
        chatTitle: '',
        chatTab: '对话',
        sheet: null,
        toast: null,
        query: '',
        cwdFilter: null,
        desktop: false,
        busy: false,
        sessions: cachedSessions,
        sessionsCached: cachedSessions.length > 0,
        previewById: Object.fromEntries(cachedSessions.filter(row => row.preview).map(row => [row.id, row.preview])),
        automation: [],
        automationPhase: 'idle',
        autoDetail: null,
        pendingAutoTitle: null,
        pendingOpenId: null,
        conversationLoading: false,
        previewOpen: false,
        previewTitle: '',
        skillsEnabled: null,
        skills: [],
        skillsPhase: 'idle',
        skillsError: null,
        skillsLoadedAt: 0,
        skillsLoading: false,
        usageEnabled: null,
        usage: null,
        usagePhase: 'idle',
        usageError: null,
        usageLoadedAt: 0,
        usageLoading: false,
        usageRange: 'today',
        swipeId: null,
        swipeOffset: 0,
        swipeDragging: false,
        rename: null,
        taskGroup: null,
        sessionsError: null,
        sessionsLoadedAt: 0,
        sessionsLoading: false,
        sessionsReloadPending: false,
        automationSeq: 0,
        reloadAt: 0,
      }
      const listeners = new Set()
      return {
        get: () => state,
        set (patch) {
          state = Object.assign({}, state, typeof patch === 'function' ? patch(state) : patch)
          for (const listener of listeners) listener()
        },
        subscribe (listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    }

    /**
     * Use a store snapshot in a component.
     * @param {object} store - store handle.
     * @returns {object} current state.
     */
    function useStoreSnapshot (store) {
      const [snapshot, setSnapshot] = useState(store.get())
      useEffect(() => {
        setSnapshot(store.get())
        return store.subscribe(() => setSnapshot(store.get()))
      }, [store])
      return snapshot
    }

    /**
     * Track the mobile media query.
     * @returns {boolean} true below the mobile breakpoint.
     */
    function useIsMobile () {
      const read = () => window.matchMedia(MOBILE_MQ).matches
      const [mobile, setMobile] = useState(read)
      useEffect(() => {
        const mql = window.matchMedia(MOBILE_MQ)
        const update = () => setMobile(mql.matches)
        if (typeof mql.addEventListener === 'function') mql.addEventListener('change', update)
        else if (typeof mql.addListener === 'function') mql.addListener(update)
        window.addEventListener('resize', update)
        window.addEventListener('orientationchange', update)
        update()
        return () => {
          if (typeof mql.removeEventListener === 'function') mql.removeEventListener('change', update)
          else if (typeof mql.removeListener === 'function') mql.removeListener(update)
          window.removeEventListener('resize', update)
          window.removeEventListener('orientationchange', update)
        }
      }, [])
      return mobile
    }

    /* ------------------------------------------------------- session list cache */

    const SESSION_CACHE_KEY = 'dsh-mobile-wechat.session-cache.v1'
    const SESSION_CACHE_LIMIT = 80

    /**
     * Read the last-known conversation rows so the phone can paint the list
     * before the Host session/list round-trip settles.
     * @returns {object[]} cached rows (possibly empty).
     */
    function readSessionCache () {
      try {
        const raw = window.localStorage.getItem(SESSION_CACHE_KEY)
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        if (!parsed || !Array.isArray(parsed.items)) return []
        return parsed.items
          .filter(item => item && typeof item.id === 'string' && item.id !== '')
          .map(item => Object.assign({}, item, { running: false, cached: true }))
      } catch (error) {
        return []
      }
    }

    /**
     * Persist the newest conversation rows.
     * @param {object[]} items - rows to cache.
     * @returns {void}
     */
    function writeSessionCache (items) {
      try {
        window.localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({
          savedAt: Date.now(),
          items: items.slice(0, SESSION_CACHE_LIMIT),
        }))
      } catch (error) {
        /* private mode / quota: the list still works without a cache */
      }
    }

    /* -------------------------------------------------------- automation data */

    /**
     * Human duration from whole seconds.
     * @param {number} seconds - positive interval.
     * @returns {string} localized duration.
     */
    function humanDuration (seconds) {
      const value = Number(seconds)
      if (!Number.isFinite(value) || value <= 0) return ''
      if (value % 3600 === 0) return (value / 3600) + ' 小时'
      if (value % 60 === 0) return (value / 60) + ' 分钟'
      return Math.round(value) + ' 秒'
    }

    /**
     * `HH:mm` from a stored `HH:mm:ss.SSS` clock.
     * @param {unknown} time - stored clock.
     * @returns {string} short clock.
     */
    function shortClock (time) {
      return typeof time === 'string' && time.length >= 5 ? time.slice(0, 5) : ''
    }

    /**
     * WeChat-style next-run label.
     * @param {unknown} iso - RFC 3339 instant.
     * @returns {string} label or empty string.
     */
    function nextRunLabel (iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const target = new Date(iso)
      if (Number.isNaN(target.getTime())) return ''
      const now = new Date()
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
      const dayDiff = Math.round((startTarget - startToday) / DAY_MS)
      const hm = String(target.getHours()).padStart(2, '0') + ':' + String(target.getMinutes()).padStart(2, '0')
      if (dayDiff === 0) return hm
      if (dayDiff === 1) return '明天 ' + hm
      if (dayDiff === -1) return '昨天 ' + hm
      return (target.getMonth() + 1) + '月' + target.getDate() + '日 ' + hm
    }

    const WEEKDAY_CN = ['一', '二', '三', '四', '五', '六', '日']

    /**
     * One-line frequency label for a schedule catalog entry.
     * @param {object} entry - ScheduleCatalogEntry.
     * @returns {string} rule text.
     */
    function scheduleFrequency (entry) {
      if (!entry) return ''
      switch (entry.kind) {
        case 'after':
          return '延迟 ' + humanDuration(entry.afterSeconds)
        case 'at':
          return '一次性'
        case 'every':
          return '每 ' + humanDuration(entry.everySeconds)
        case 'daily':
          return '每天 ' + shortClock(entry.time)
        case 'weekly': {
          const days = Array.isArray(entry.weekdays) ? entry.weekdays.slice().sort((left, right) => left - right) : []
          const key = days.join(',')
          const label = key === '1,2,3,4,5,6,7'
            ? '每天'
            : key === '1,2,3,4,5'
              ? '工作日'
              : '每周' + days.map(day => WEEKDAY_CN[day - 1] || '').join('、')
          return label + ' ' + shortClock(entry.time)
        }
        case 'cron':
          return 'Cron ' + String(entry.expression || '')
        default:
          return ''
      }
    }

    /* ------------------------------------------------------ keyboard viewport */

    let viewportTracker = null

    /**
     * Follow the visual viewport so a keyboard never covers the composer.
     * Publishes `--dwx-vvh` and the `data-wx-kb` fact; the stylesheet sizes the
     * shell to the visible height while a keyboard-sized inset is present.
     * @returns {void}
     */
    function startViewportTracking () {
      const vv = window.visualViewport
      if (vv === null || vv === undefined || viewportTracker !== null) return
      const html = document.documentElement
      const apply = () => {
        const height = Math.round(vv.height)
        const offset = Math.max(0, Math.round(vv.offsetTop || 0))
        const inset = Math.max(0, Math.round(window.innerHeight - height - offset))
        html.style.setProperty('--dwx-vvh', height + 'px')
        html.style.setProperty('--dwx-vv-top', offset + 'px')
        html.style.setProperty('--dwx-kb-inset', inset + 'px')
        if (inset > 80) html.setAttribute('data-wx-kb', '')
        else html.removeAttribute('data-wx-kb')
        /** iOS may still pan the layout viewport; keep the shell top aligned. */
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0)
      }
      const focusRefresh = (event) => {
        if (!(event.target instanceof Element)) return
        if (event.target.closest('[data-dwx-composer]') === null) return
        window.setTimeout(apply, 120)
        window.setTimeout(apply, 320)
        window.setTimeout(apply, 640)
      }
      vv.addEventListener('resize', apply)
      vv.addEventListener('scroll', apply)
      document.addEventListener('focusin', focusRefresh)
      apply()
      viewportTracker = () => {
        vv.removeEventListener('resize', apply)
        vv.removeEventListener('scroll', apply)
        document.removeEventListener('focusin', focusRefresh)
        html.style.removeProperty('--dwx-vvh')
        html.style.removeProperty('--dwx-vv-top')
        html.style.removeProperty('--dwx-kb-inset')
        html.removeAttribute('data-wx-kb')
        viewportTracker = null
      }
    }

    /** Stop following the visual viewport. @returns {void} */
    function stopViewportTracking () {
      if (viewportTracker !== null) viewportTracker()
    }

    /* --------------------------------------------------------- DOM decoration */

    /** `:has()` is unavailable on older iOS/WebView; never let it break decoration. */
    const SUPPORTS_HAS = (() => {
      try {
        return document.querySelector(':has(*)') === null || true
      } catch (error) {
        return false
      }
    })()

    const DECORATE_ATTRS = [
      'data-dwx-frame', 'data-dwx-hidden', 'data-dwx-center', 'data-dwx-main', 'data-dwx-conv',
      'data-dwx-scroll', 'data-dwx-column', 'data-dwx-chat-scroll', 'data-dwx-conv-header',
      'data-dwx-composer', 'data-dwx-width-handle', 'data-dwx-settings', 'data-dwx-msg',
      'data-dwx-first', 'data-dwx-last', 'data-dwx-quiet', 'data-dwx-typing',
      'data-dwx-right', 'data-dwx-zoom', 'data-dwx-perm',
    ]

    /** Name the phone shows instead of the technical package id. */
    const PRODUCT_NAME = 'DSH 移动界面'

    /**
     * The native plugin manager prints the technical package id in its list and
     * detail pages. On the phone those surfaces show the product name instead.
     * Runs from decoration, so a React re-render is simply patched again.
     * @returns {void}
     */
    function renamePluginSurfaces () {
      for (const title of document.querySelectorAll('[class*="cardTitle"]')) {
        if ((title.textContent || '').trim() !== 'dsh-mobile-wechat') continue
        title.textContent = PRODUCT_NAME
        const aria = title.getAttribute('aria-label')
        if (aria !== null && aria.includes('dsh-mobile-wechat')) {
          title.setAttribute('aria-label', aria.replace('dsh-mobile-wechat', PRODUCT_NAME))
        }
      }
      for (const code of document.querySelectorAll('code')) {
        if ((code.textContent || '').trim() === 'dsh-mobile-wechat') code.textContent = PRODUCT_NAME
      }
    }

    /** Permission-preset labels used by the composer's access-mode menu. */
    const PERMISSION_LABELS = [
      '仅可查看', '工作区内修改', '完全权限',
      'Read only', 'Workspace write', 'Full access',
    ]

    /**
     * The access-mode menu is portalled with CSS anchor positioning against a
     * composer control. On the phone our layout moves that control, so the
     * menu resolves far above the viewport (y ≈ -11000) or lands on the chat
     * header. Tag the permission menu and pin it above the composer instead.
     * @returns {void}
     */
    function tagPortalMenus () {
      const composer = document.querySelector('[data-dwx-composer]')
      const composerTop = composer === null ? null : composer.getBoundingClientRect().top
      for (const menu of document.querySelectorAll('[role="menu"]')) {
        if (menu.dataset.dwxPerm === undefined) {
          const text = menu.textContent || ''
          const hits = PERMISSION_LABELS.filter(label => text.includes(label)).length
          if (hits < 2) continue
          menu.dataset.dwxPerm = ''
        }
        // Pin the sheet to the composer's actual top edge; a fixed 88px offset
        // covered the input card as soon as the composer grew or the screen was
        // short, which read as the menu drifting into the field.
        if (composerTop !== null) {
          const bottom = Math.max(8, Math.round(window.innerHeight - composerTop + 8))
          menu.style.setProperty('--dwx-perm-bottom', bottom + 'px')
        }
      }
    }

    /** Labels the composer shows instead of 「停止生成」 once a draft exists. */
    const QUEUE_LABELS = ['排队发送', '插话发送', 'Queue message', 'Steer message']

    /**
     * Stop the running turn through the InputBar's own `stop` prop.
     *
     * DSH swaps the primary button from 停止生成 to 排队发送 as soon as the
     * composer has a draft, so the only stop entry point disappears exactly when
     * the user wants it. The dedicated button below calls the same handler the
     * hidden stop button would.
     * @returns {boolean} whether a stop handler was invoked.
     */
    function stopRunningTurn () {
      const composer = document.querySelector('[data-dwx-composer]')
      const buttons = composer === null ? [] : Array.from(composer.querySelectorAll('button'))
      for (const button of buttons) {
        const key = Object.keys(button).find(name => name.startsWith('__reactFiber$'))
        let fiber = key === undefined ? null : button[key]
        let guard = 0
        while (fiber !== null && fiber !== undefined && guard < 60) {
          const props = fiber.memoizedProps
          if (props !== null && typeof props === 'object' && typeof props.stop === 'function') {
            try {
              props.stop()
              return true
            } catch (error) {
              return false
            }
          }
          fiber = fiber.return
          guard += 1
        }
      }
      return false
    }

    /**
     * Make the native 停止生成 button respond to the first touch.
     *
     * On a phone the composer's pivot buttons are 34px and react on click, so a
     * slightly moving finger (scroll gesture) or a swallowed tap reads as "the
     * stop button does nothing". Fire the same stop handler on pointerdown and
     * widen the hit area with a pseudo-element instead of adding another
     * control to the UI.
     * @returns {void}
     */
    function installStopSensitivity () {
      const composer = document.querySelector('[data-dwx-composer]')
      if (composer === null) return
      const stop = composer.querySelector('button[aria-label="停止生成"], button[aria-label="Stop generating"]')
      if (stop === null || stop.dataset.dwxStopBound === '1') return
      stop.dataset.dwxStopBound = '1'
      stop.addEventListener('pointerdown', (event) => {
        if (typeof event.button === 'number' && event.button !== 0) return
        // preventDefault keeps the browser from turning this into a scroll or
        // from dismissing the pointer stream before the stop handler runs.
        event.preventDefault()
        stopRunningTurn()
      }, { passive: false })
    }

    /**
     * Tag real DSH DOM nodes with stable data attributes so the stylesheet can
     * target them without depending on CSS-module hashes. Runs on every host
     * mutation (rAF-throttled) and is a no-op off the mobile breakpoint.
     * @returns {void}
     */
    function decorate () {
      const query = (selector, root) => (root || document).querySelector(selector)
      let frame = null
      if (SUPPORTS_HAS) frame = query('[class*="frame"]:has(> [class*="sidebarCol"])')
      if (frame === null) {
        // Fallback for engines without :has() — the frame is the sidebar column's parent.
        const sidebar = query('[class*="sidebarCol"]')
        frame = sidebar === null ? null : sidebar.parentElement
      }
      if (frame) frame.dataset.dwxFrame = ''
      for (const element of document.querySelectorAll('[class*="sidebarCol"]')) {
        element.dataset.dwxHidden = ''
      }
      const rightbar = query('[class*="rightbarCol"]')
      if (rightbar) rightbar.dataset.dwxRight = ''
      // A file or image opened from a message lands in DSH's right sidebar,
      // which the phone keeps hidden. While a resource is open there, expose it
      // as a full-screen viewer page under our chat header.
      const resource = query('[data-sidebar-right-panel][data-sidebar-right-open]')
      const html = document.documentElement
      if (resource !== null) {
        if (!html.hasAttribute('data-dwx-preview')) html.setAttribute('data-dwx-preview', '')
        const titleNode = resource.querySelector('[class*="tabTitle"]')
        const title = titleNode === null ? '' : (titleNode.textContent || '').trim()
        if (title !== '' && html.getAttribute('data-dwx-preview-title') !== title) {
          html.setAttribute('data-dwx-preview-title', title)
        }
      } else if (html.hasAttribute('data-dwx-preview')) {
        html.removeAttribute('data-dwx-preview')
        html.removeAttribute('data-dwx-preview-title')
      }
      enhanceImageLightbox()
      enhanceDocumentZoom()
      renamePluginSurfaces()
      tagPortalMenus()
      installStopSensitivity()
      // Portalled dialogs (Settings, plugins, skills) are not part of the
      // conversation and can be opened when no session is mounted at all. Tag
      // them before the conversation lookup below so decorate()'s early return
      // can never leave the phone with the desktop two-column settings modal.
      for (const dialog of document.querySelectorAll('[role="dialog"]')) {
        if (dialog.querySelector('[class*="navList"]') !== null) dialog.dataset.dwxSettings = ''
      }
      const center = query('[class*="centerCol"]')
      if (center) center.dataset.dwxCenter = ''
      // Panel pages (plugins / automation) mount inside a mainPanel that keeps
      // the desktop 48px top inset; on the phone it stacks with our chat header
      // offset and leaves a dead 92px band above the content.
      const mainPanel = query('[class*="mainPanel"]')
      if (mainPanel) mainPanel.dataset.dwxMain = ''
      const handle = query('[class*="widthHandle"]')
      if (handle) handle.dataset.dwxWidthHandle = ''
      const scroll = query('[class*="scrollBody"]')
      if (scroll === null) return
      const conversation = scroll.closest('[data-phase]')
      if (conversation) {
        conversation.dataset.dwxConv = ''
        const header = conversation.querySelector('[class*="header"]')
        if (header) header.dataset.dwxConvHeader = ''
      }
      scroll.dataset.dwxScroll = ''
      const column = scroll.querySelector('[class*="column"]')
      if (column) {
        column.dataset.dwxColumn = ''
        if (column.parentElement) column.parentElement.dataset.dwxChatScroll = ''
      }
      const composer = query('[class*="composerSeat"]')
      if (composer) composer.dataset.dwxComposer = ''

      const items = Array.from(scroll.querySelectorAll('[class*="flowItem"]'))
        .filter(element => element.closest('[class*="flowItem"]') === element)
      for (const item of items) {
        const isUser = item.querySelector('[class*="userRow"]') !== null
        const isStatus = item.querySelector('[role="status"]') !== null
        const isThinking = item.querySelector('[data-variant="think"]') !== null
        const hasMedia = item.querySelector('img, video, canvas, table') !== null
        const hasText = (item.innerText || '').trim() !== ''
        let kind = 'bot'
        if (isUser) kind = 'user'
        else if (item.querySelector('[class*="running"]') !== null) kind = 'typing'
        else if (isThinking || (!hasText && !hasMedia)) kind = 'hidden'
        else if (isStatus) kind = 'system'
        if (item.dataset.dwxMsg !== kind) item.dataset.dwxMsg = kind
      }
      // Group consecutive bot items into one bubble run: first/last corners and
      // a single avatar per run, exactly like consecutive WeChat messages.
      let runStart = -1
      const flush = (end) => {
        if (runStart < 0) return
        for (let index = runStart; index < end; index += 1) {
          const item = items[index]
          if (index === runStart) {
            item.dataset.dwxFirst = ''
          } else {
            delete item.dataset.dwxFirst
          }
          if (index === end - 1) item.dataset.dwxLast = ''
          else delete item.dataset.dwxLast
        }
        runStart = -1
      }
      for (let index = 0; index < items.length; index += 1) {
        if (items[index].dataset.dwxMsg === 'bot') {
          if (runStart < 0) runStart = index
        } else {
          flush(index)
        }
      }
      flush(items.length)
      const typing = items.find(item => item.dataset.dwxMsg === 'typing')
      if (typing) typing.dataset.dwxTyping = ''
    }

    let observer = null
    let rafHandle = 0
    let decorateTimer = 0

    /**
     * Attach the document mutation observer used to keep decoration current.
     * Body scope (not #root) so portal surfaces such as the Settings dialog are
     * tagged as well; a slow interval catches attribute-only transitions.
     * @returns {void}
     */
    function startObserving () {
      if (observer !== null) return
      observer = new MutationObserver(() => {
        if (rafHandle !== 0) return
        rafHandle = requestAnimationFrame(() => {
          rafHandle = 0
          decorate()
        })
      })
      observer.observe(document.body, { childList: true, subtree: true })
      decorateTimer = window.setInterval(decorate, 700)
    }

    /** Detach the host mutation observer. @returns {void} */
    function stopObserving () {
      if (observer !== null) {
        observer.disconnect()
        observer = null
      }
      if (decorateTimer !== 0) {
        window.clearInterval(decorateTimer)
        decorateTimer = 0
      }
      if (rafHandle !== 0) {
        cancelAnimationFrame(rafHandle)
        rafHandle = 0
      }
    }

    /**
     * Upgrade DSH's message-image lightbox for touch: pinch, drag-pan and
     * double-tap zoom. Runs on every decoration pass; the lightbox is a body
     * portal, so it is matched by its backdrop role instead of our tagged DOM.
     * @returns {void}
     */
    function enhanceImageLightbox () {
      for (const dialog of document.querySelectorAll('[role="dialog"][aria-modal="true"]')) {
        if (dialog.hasAttribute('data-dwx-zoom')) continue
        if (!/backdrop/i.test(String(dialog.className))) continue
        const image = dialog.querySelector('img')
        if (image === null) continue
        installImageZoom(dialog, image)
      }
    }

    /**
     * Add two-finger pinch to DSH's document/image preview viewport. DSH owns
     * the zoom pipeline (ctrl+wheel -> clamp -> persisted preference), so we
     * translate touch spread changes into the wheel events it already handles:
     * the native +/- buttons, percentage, fit-width and persistence keep working.
     * @returns {void}
     */
    function enhanceDocumentZoom () {
      for (const frame of document.querySelectorAll('[data-document-zoom-frame]')) {
        if (frame.getAttribute('data-dwx-pinch') === '') continue
        const scrollport = frame.querySelector('[data-document-zoom-scrollport]')
        if (scrollport === null) continue
        installDocumentPinch(frame, scrollport)
      }
    }

    /**
     * Translate a two-finger spread gesture inside one preview viewport into
     * DSH's ctrl+wheel zoom pipeline.
     * @param {HTMLElement} frame - DSH zoom frame element.
     * @param {HTMLElement} scrollport - scroll container inside the frame.
     * @returns {void}
     */
    function installDocumentPinch (frame, scrollport) {
      frame.setAttribute('data-dwx-pinch', '')
      let startDistance = 0
      let lastDistance = 0
      const spread = (touches) => Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
      )
      const midpoint = (touches) => ({
        x: (touches[0].clientX + touches[1].clientX) / 2,
        y: (touches[0].clientY + touches[1].clientY) / 2,
      })
      const zoomBy = (step, mid) => {
        if (!Number.isFinite(step) || step <= 0 || Math.abs(step - 1) < 0.002) return
        // DSH applies scale *= exp(-delta * 0.01) with delta clamped to ±40.
        const delta = Math.max(-40, Math.min(40, -100 * Math.log(step)))
        if (Math.abs(delta) < 0.2) return
        scrollport.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: delta,
          deltaMode: 0,
          clientX: mid.x,
          clientY: mid.y,
        }))
      }
      const onStart = (event) => {
        startDistance = event.touches.length === 2 ? (spread(event.touches) || 1) : 0
        lastDistance = startDistance
      }
      const onMove = (event) => {
        if (event.touches.length !== 2 || startDistance === 0) return
        // Keep the browser's own page zoom out of the gesture.
        event.preventDefault()
        const distance = spread(event.touches)
        const step = distance / lastDistance
        lastDistance = distance
        zoomBy(step, midpoint(event.touches))
      }
      const onEnd = (event) => {
        if (event.touches.length < 2) {
          startDistance = 0
          lastDistance = 0
        }
      }
      // iOS Safari fires proprietary gesture events before touchmove; keep the
      // browser's own page zoom out of the preview.
      const blockGesture = (event) => {
        if (event.cancelable) event.preventDefault()
      }
      frame.addEventListener('gesturestart', blockGesture, { passive: false })
      frame.addEventListener('gesturechange', blockGesture, { passive: false })
      scrollport.addEventListener('touchstart', onStart, { passive: true })
      scrollport.addEventListener('touchmove', onMove, { passive: false })
      scrollport.addEventListener('touchend', onEnd, { passive: true })
      scrollport.addEventListener('touchcancel', onEnd, { passive: true })
    }

    /**
     * Wire one lightbox image for pinch-zoom, drag-pan and double-tap toggle.
     * Layout stays DSH's; only a transform is added on top of the preview.
     * @param {HTMLElement} dialog - the lightbox backdrop element.
     * @param {HTMLImageElement} image - the preview image inside it.
     * @returns {void}
     */
    function installImageZoom (dialog, image) {
      const MAX_ZOOM = 6
      const DOUBLE_TAP_MS = 320
      const TAP_SLOP = 12
      dialog.setAttribute('data-dwx-zoom', '')
      image.style.touchAction = 'none'
      image.style.willChange = 'transform'
      let scale = 1
      let offsetX = 0
      let offsetY = 0
      let pinch = null
      let pan = null
      let tap = null
      let lastTap = 0
      const badge = document.createElement('div')
      badge.className = 'dwx-zoom-badge'
      badge.textContent = '100%'
      dialog.appendChild(badge)

      const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

      /** Original (untransformed) image size and center, derived from the current transform. */
      const geometry = () => {
        const rect = image.getBoundingClientRect()
        return {
          width: rect.width / scale,
          height: rect.height / scale,
          centerX: rect.x + rect.width / 2 - offsetX,
          centerY: rect.y + rect.height / 2 - offsetY,
        }
      }

      /** Keep the image edges near the viewport once zoomed in. */
      const clampOffsets = (nextScale, x, y) => {
        const { width, height } = geometry()
        const maxX = Math.max(0, (nextScale - 1) * width / 2)
        const maxY = Math.max(0, (nextScale - 1) * height / 2)
        return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) }
      }

      const render = (animate) => {
        image.style.transition = animate ? 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none'
        image.style.transformOrigin = 'center center'
        image.style.transform = 'translate3d(' + offsetX + 'px, ' + offsetY + 'px, 0) scale(' + scale + ')'
        badge.textContent = Math.round(scale * 100) + '%'
        badge.classList.toggle('is-zoomed', scale > 1.01)
      }

      const setZoom = (nextScale, x, y, animate) => {
        const target = clamp(nextScale, 1, MAX_ZOOM)
        const next = clampOffsets(target, x, y)
        scale = target
        offsetX = next.x
        offsetY = next.y
        render(animate)
      }

      /** Zoom around one screen point so the pixels under the fingers stay put. */
      const zoomAt = (nextScale, pointX, pointY, animate) => {
        const { centerX, centerY } = geometry()
        const ux = pointX - centerX
        const uy = pointY - centerY
        const ratio = clamp(nextScale, 1, MAX_ZOOM) / scale
        setZoom(nextScale, ux - ratio * (ux - offsetX), uy - ratio * (uy - offsetY), animate)
      }

      const reset = (animate) => { setZoom(1, 0, 0, animate) }

      const midpoint = (touches) => ({
        x: (touches[0].clientX + touches[1].clientX) / 2,
        y: (touches[0].clientY + touches[1].clientY) / 2,
      })
      const spread = (touches) => Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
      )

      const onTouchStart = (event) => {
        if (event.touches.length === 2) {
          event.preventDefault()
          const mid = midpoint(event.touches)
          pinch = { spread: spread(event.touches) || 1, mid, scale, x: offsetX, y: offsetY }
          pan = null
          tap = null
          return
        }
        if (event.touches.length !== 1) return
        const touch = event.touches[0]
        tap = { at: Date.now(), x: touch.clientX, y: touch.clientY, moved: false }
        pan = scale > 1.01
          ? { x: touch.clientX, y: touch.clientY, baseX: offsetX, baseY: offsetY }
          : null
      }

      const onTouchMove = (event) => {
        if (pinch !== null && event.touches.length === 2) {
          event.preventDefault()
          if (tap !== null) tap.moved = true
          const mid = midpoint(event.touches)
          const nextScale = pinch.scale * (spread(event.touches) / pinch.spread)
          const { centerX, centerY } = geometry()
          const ux = pinch.mid.x - centerX
          const uy = pinch.mid.y - centerY
          const ratio = clamp(nextScale, 1, MAX_ZOOM) / pinch.scale
          // Anchor the starting pinch point, then follow the moving midpoint.
          setZoom(
            nextScale,
            ux - ratio * (ux - pinch.x) + (mid.x - pinch.mid.x),
            uy - ratio * (uy - pinch.y) + (mid.y - pinch.mid.y),
            false,
          )
          return
        }
        if (pan !== null && event.touches.length === 1) {
          event.preventDefault()
          if (tap !== null) tap.moved = true
          const touch = event.touches[0]
          setZoom(scale, pan.baseX + touch.clientX - pan.x, pan.baseY + touch.clientY - pan.y, false)
        }
      }

      const onTouchEnd = (event) => {
        if (event.touches.length !== 0) return
        if (pinch !== null) {
          pinch = null
          if (scale < 1.05) reset(true)
        }
        pan = null
        if (tap === null) return
        const now = Date.now()
        const touch = event.changedTouches[0]
        const moved = touch === undefined
          ? Number.MAX_SAFE_INTEGER
          : Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y)
        const isTap = now - tap.at < 300 && moved < TAP_SLOP && tap.moved !== true
        tap = null
        if (!isTap) return
        if (now - lastTap < DOUBLE_TAP_MS) {
          lastTap = 0
          if (scale > 1.05) reset(true)
          else zoomAt(2.5, touch.clientX, touch.clientY, true)
        } else {
          lastTap = now
        }
      }

      const onTouchCancel = () => {
        pinch = null
        pan = null
        tap = null
        if (scale < 1.05) reset(true)
      }

      const onWheel = (event) => {
        event.preventDefault()
        zoomAt(scale * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY, false)
      }

      image.addEventListener('touchstart', onTouchStart, { passive: false })
      image.addEventListener('touchmove', onTouchMove, { passive: false })
      image.addEventListener('touchend', onTouchEnd)
      image.addEventListener('touchcancel', onTouchCancel)
      image.addEventListener('wheel', onWheel, { passive: false })
      render(false)
    }

    /**
     * Paint the mobile-mode attribute set that unlocks every underlay rule.
     * @param {'tabs' | 'chat'} view - current shell view.
     * @returns {void}
     */
    function applyChrome (view) {
      const html = document.documentElement
      html.setAttribute('data-dsh-wx', view)
      guardViewport(true)
      startViewportTracking()
      decorate()
      startObserving()
    }

    /** Remove every trace of the mobile skin from the host document. @returns {void} */
    function clearChrome () {
      const html = document.documentElement
      html.removeAttribute('data-dsh-wx')
      html.removeAttribute('data-dwx-preview')
      html.removeAttribute('data-dwx-preview-title')
      guardViewport(false)
      stopViewportTracking()
      for (const name of DECORATE_ATTRS) {
        for (const element of document.querySelectorAll('[' + name + ']')) {
          element.removeAttribute(name)
        }
      }
      for (const badge of document.querySelectorAll('.dwx-zoom-badge')) badge.remove()
      stopObserving()
    }

    let viewportOriginal = null

    /**
     * Cap the mobile page zoom so focusing the composer cannot auto-zoom the
     * shell (iOS Safari zooms any text field rendered below 16px). Restored when
     * the mobile skin is inactive, so desktop documents keep their own meta.
     * @param {boolean} on - apply or restore the guard.
     * @returns {void}
     */
    function guardViewport (on) {
      const meta = document.querySelector('meta[name="viewport"]')
      if (meta === null) return
      if (on) {
        if (viewportOriginal !== null) return
        viewportOriginal = meta.getAttribute('content') ?? ''
        if (!/maximum-scale/u.test(viewportOriginal)) {
          meta.setAttribute('content', viewportOriginal + ', maximum-scale=1, interactive-widget=resizes-content')
        }
      } else if (viewportOriginal !== null) {
        meta.setAttribute('content', viewportOriginal)
        viewportOriginal = null
      }
    }

    /** Inject the plugin stylesheet once. @returns {void} */
    function ensureStyle () {
      if (document.getElementById(STYLE_ID) !== null) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /* ------------------------------------------------------------- data fetch */

    /**
     * Refresh the session list from the Host API.
     * @param {object} store - plugin store.
     * @returns {Promise<void>} completion.
     */
    /** One worker record per plugin store, draining coalesced refresh requests. */
    const SESSION_REFRESHES = new WeakMap()

    /**
     * Fetch and store the Host session list once.
     * @param {object} store - plugin store.
     * @returns {Promise<void>} completion.
     */
    async function fetchSessionList (store) {
      try {
        const value = await rpc('session/list', { _request: {} })
        const items = value && Array.isArray(value.items) ? value.items.map(apiRow) : []
        const previewById = Object.assign({}, store.get().previewById)
        for (const item of items) {
          if (item.preview) previewById[item.id] = item.preview
        }
        store.set({
          sessions: items,
          previewById,
          sessionsError: null,
          sessionsLoadedAt: Date.now(),
          sessionsCached: false,
        })
        writeSessionCache(items)
      } catch (error) {
        store.set({ sessionsError: String(error && error.message ? error.message : error) })
      }
    }

    /**
     * Refresh the session list. Requests that arrive while a request is running
     * coalesce into one more reload, and every caller resolves only after the
     * worker has drained them — so pull-to-refresh waits for genuinely new data
     * instead of resolving against an older in-flight request.
     * @param {object} store - plugin store.
     * @returns {Promise<void>} settles after all queued refreshes completed.
     */
    function loadSessionList (store) {
      let record = SESSION_REFRESHES.get(store)
      if (record === undefined) {
        let resolveSettled = null
        record = {
          scheduled: false,
          running: false,
          settled: new Promise(resolve => { resolveSettled = resolve }),
          resolve: resolveSettled,
        }
        SESSION_REFRESHES.set(store, record)
      }
      record.scheduled = true
      if (record.running !== true) {
        record.running = true
        void (async () => {
          while (record.scheduled === true) {
            record.scheduled = false
            await fetchSessionList(store)
          }
          record.running = false
          SESSION_REFRESHES.delete(store)
          record.resolve()
        })()
      }
      return record.settled
    }

    /**
     * Refresh the automation task catalog from the Host Schedule service.
     * @param {object} store - plugin store.
     * @returns {Promise<void>} completion.
     */
    async function loadAutomation (store) {
      const seq = store.get().automationSeq + 1
      store.set({ automationSeq: seq, automationPhase: store.get().automation.length === 0 ? 'loading' : 'ready' })
      try {
        const value = await rpc('schedule/catalog', {})
        if (store.get().automationSeq !== seq) return
        const items = Array.isArray(value) ? value.slice() : []
        items.sort((left, right) => {
          if (left.status !== right.status) return left.status === 'active' ? -1 : 1
          return String(left.scheduledAt || '').localeCompare(String(right.scheduledAt || ''))
        })
        store.set({ automation: items, automationPhase: 'ready', automationError: null })
      } catch (error) {
        if (store.get().automationSeq !== seq) return
        store.set({ automationPhase: 'error', automationError: String(error && error.message ? error.message : error) })
      }
    }

    /** Skills manager REST endpoint (same origin, same browser session). */
    const SKILLS_API = '/dsh-skills-manager/api/skills'

    /**
     * Read the skills catalog from the skills manager plugin's REST API.
     * @param {object} store - plugin store.
     * @returns {Promise<void>} completion.
     */
    async function loadSkills (store) {
      if (store.get().skillsLoading === true) return
      const current = store.get()
      store.set({
        skillsLoading: true,
        skillsError: null,
        skillsPhase: current.skills.length === 0 ? 'loading' : 'ready',
      })
      try {
        const response = await fetch(SKILLS_API, { credentials: 'same-origin' })
        let payload = null
        try { payload = await response.json() } catch (error) { payload = null }
        if (!response.ok || payload === null || payload.ok !== true) {
          const message = payload && payload.error && payload.error.message
            ? payload.error.message
            : 'HTTP ' + response.status
          throw new Error(message)
        }
        store.set({
          skills: Array.isArray(payload.skills) ? payload.skills : [],
          skillsPhase: 'ready',
          skillsLoadedAt: Date.now(),
          skillsLoading: false,
        })
      } catch (error) {
        store.set({
          skillsPhase: 'error',
          skillsError: String(error && error.message ? error.message : error),
          skillsLoading: false,
        })
      }
    }

    /**
     * One short trailing label for a skills row.
     * @param {object} skill - catalog entry.
     * @returns {string} state text.
     */
    function skillStateLabel (skill) {
      if (skill.valid === false) return '无效'
      if (skill.shadowed === true) return '被覆盖'
      if (skill.origin === 'provider') return '只读'
      if (skill.modelInvocable === false) return '模型停用'
      if (skill.userInvocable === false) return '命令停用'
      return '可用'
    }

    /** Usage panel REST endpoints, newest package name first (the plugin was
     *  renamed to dsh-zrc-usage; older installs still serve the old route). */
    const USAGE_APIS = ['/dsh-zrc-usage/api/overview', '/dsh-deepseek-usage/api/overview']
    /** Ranges the usage overview accepts, in chips order. */
    const USAGE_RANGES = [
      { key: 'today', label: '今日' },
      { key: 'yesterday', label: '昨天' },
      { key: '7d', label: '近 7 天' },
      { key: '30d', label: '近 30 天' },
    ]

    /**
     * Read the DeepSeek usage overview for one range.
     * @param {object} store - plugin store.
     * @param {string} [range] - range key; defaults to the store's selection.
     * @returns {Promise<void>} completion.
     */
    async function loadUsage (store, range) {
      if (store.get().usageLoading === true) return
      const key = typeof range === 'string' && range !== '' ? range : store.get().usageRange
      const previous = store.get().usage
      store.set({
        usageLoading: true,
        usageError: null,
        usageRange: key,
        usagePhase: previous === null ? 'loading' : 'ready',
      })
      try {
        let payload = null
        let lastError = '用量接口不可用'
        for (const endpoint of USAGE_APIS) {
          const response = await fetch(endpoint + '?range=' + encodeURIComponent(key), { credentials: 'same-origin' })
          let body = null
          try { body = await response.json() } catch (error) { body = null }
          if (response.ok && body !== null && body.ok === true) {
            payload = body
            break
          }
          lastError = body && body.error && body.error.message
            ? body.error.message
            : 'HTTP ' + response.status
        }
        if (payload === null) throw new Error(lastError)
        store.set({
          usage: payload,
          usagePhase: 'ready',
          usageLoadedAt: Date.now(),
          usageLoading: false,
        })
      } catch (error) {
        store.set({
          usagePhase: 'error',
          usageError: String(error && error.message ? error.message : error),
          usageLoading: false,
        })
      }
    }

    /**
     * Money with two decimals.
     * @param {number} value - amount.
     * @returns {string} formatted amount.
     */
    function formatMoney (value) {
      const number = Number(value)
      return '¥' + (Number.isFinite(number) ? number.toFixed(2) : '0.00')
    }

    /**
     * Count with thousands separators.
     * @param {number} value - count.
     * @returns {string} formatted count.
     */
    function formatCount (value) {
      const number = Number(value)
      return Number.isFinite(number) ? Math.round(number).toLocaleString('zh-CN') : '0'
    }

    /**
     * Token volume, compacted to 万 / 亿.
     * @param {number} value - tokens.
     * @returns {string} formatted volume.
     */
    function formatTokens (value) {
      const number = Number(value)
      if (!Number.isFinite(number) || number <= 0) return '0'
      if (number >= 1e8) return (number / 1e8).toFixed(2) + ' 亿'
      if (number >= 1e4) return (number / 1e4).toFixed(1) + ' 万'
      return formatCount(number)
    }

    /**
     * Ratio as a percentage with one decimal.
     * @param {number} value - ratio in [0, 1].
     * @returns {string} formatted percentage.
     */
    function formatPercent (value) {
      const number = Number(value)
      return (Number.isFinite(number) ? number * 100 : 0).toFixed(1) + '%'
    }

    /* ---------------------------------------------------------------- rendering */

    /**
     * Small round icon button.
     * @param {object} props - icon, label, onClick.
     * @returns {object} React element.
     */
    function IconButton (props) {
      return h('button', {
        type: 'button',
        className: 'dwx-icon-btn' + (props.className ? ' ' + props.className : ''),
        'aria-label': props.label,
        onClick: props.onClick,
      }, props.icon())
    }

    /**
     * Top nav bar with centered title and optional side slots.
     * @param {object} props - title, sub, left, right.
     * @returns {object} React element.
     */
    function NavBar (props) {
      return h('div', { className: 'dwx-nav' },
        h('div', { className: 'dwx-nav-inner' },
          props.left ? h('div', { className: 'dwx-nav-side left' }, props.left) : null,
          h('div', { className: 'dwx-nav-title' }, props.title,
            props.sub ? h('span', { className: 'dwx-nav-sub' }, props.sub) : null),
          props.right ? h('div', { className: 'dwx-nav-side right' }, props.right) : null))
    }

    /**
     * One contact-list style row.
     * @param {object} props - avatar node, title, preview, time, onClick.
     * @returns {object} React element.
     */
    function Cell (props) {
      return h('button', { type: 'button', className: 'dwx-cell', onClick: props.onClick },
        props.avatar,
        h('div', { className: 'dwx-cell-main' },
          h('div', { className: 'dwx-cell-top' },
            h('span', { className: 'dwx-cell-title' }, props.title),
            props.time ? h('span', { className: 'dwx-cell-time' }, props.time) : null),
          h('div', { className: 'dwx-cell-sub' }, props.preview)),
        props.arrow ? h('span', { className: 'dwx-cell-arrow' }, Icons.chevron()) : null)
    }

    /**
     * Chat-row avatar for one session.
     * @param {object} row - list row.
     * @returns {object} React element.
     */
    function ChatAvatar (row) {
      return h('div', {
        className: 'dwx-avatar',
        style: { background: avatarColor(row.id) },
        'aria-hidden': 'true',
      }, row.blank ? Icons.plus() : avatarGlyph(row.title))
    }

    /** Width of the revealed action rail (two buttons). */
    const SWIPE_ACTION_WIDTH = 168
    /** Horizontal travel that turns a touch into a row swipe. */
    const SWIPE_INTENT_PX = 6
    /** A stationary hold still opens the rail, for discoverability. */
    const LONG_PRESS_MS = 300

    /**
     * One conversation row in the 对话 list. Swiping left reveals the
     * rename / archive actions immediately (no long press needed); a short hold
     * opens the same rail, and dragging the opened row right closes it.
     * @param {object} props - row, swipe state, callbacks.
     * @returns {object} React element.
     */
    function ChatRow (props) {
      const row = props.row
      const open = props.swipeId === row.id
      const offset = open ? props.swipeOffset : 0
      const gesture = useRef({
        timer: 0,
        startX: 0,
        startY: 0,
        baseOffset: 0,
        armed: false,
        dragging: false,
        suppressUntil: 0,
      })
      const running = row.running
      let preview
      if (running) {
        preview = h('span', { className: 'dwx-running' },
          h('span', { className: 'dwx-dot' }), h('span', null, '任务进行中…'))
      } else {
        preview = h('span', { className: 'dwx-cell-preview' },
          row.preview || basename(row.cwd) || '点击继续对话')
      }
      const clearHold = () => {
        if (gesture.current.timer !== 0) {
          window.clearTimeout(gesture.current.timer)
          gesture.current.timer = 0
        }
      }
      const onTouchStart = (event) => {
        if (props.swipeDisabled === true || event.touches.length !== 1) return
        const touch = event.touches[0]
        clearHold()
        const alreadyOpen = props.swipeId === row.id
        gesture.current = {
          timer: 0,
          startX: touch.clientX,
          startY: touch.clientY,
          baseOffset: alreadyOpen ? props.swipeOffset : 0,
          armed: false,
          dragging: false,
          suppressUntil: gesture.current.suppressUntil,
        }
        if (props.swipeId !== null && !alreadyOpen) props.onCloseSwipe()
        // Holding the row (without moving) opens the rail outright; any real
        // swipe cancels this timer and drives the rail from the finger.
        gesture.current.timer = window.setTimeout(() => {
          gesture.current.timer = 0
          if (gesture.current.dragging) return
          gesture.current.armed = true
          gesture.current.baseOffset = SWIPE_ACTION_WIDTH
          // The release still emits a click; ignore it so it cannot close the
          // rail we just opened.
          gesture.current.suppressUntil = Date.now() + 500
          props.onArm(row)
          props.onSwipeEnd(row, true)
        }, LONG_PRESS_MS)
      }
      const onTouchMove = (event) => {
        if (props.swipeDisabled === true) return
        const state = gesture.current
        if (event.touches.length !== 1) {
          clearHold()
          return
        }
        const touch = event.touches[0]
        const dx = touch.clientX - state.startX
        const dy = touch.clientY - state.startY
        if (!state.dragging) {
          // Vertical intent wins: let the list scroll, never reveal the rail.
          if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) {
            clearHold()
            return
          }
          if (Math.abs(dx) < SWIPE_INTENT_PX || Math.abs(dx) < Math.abs(dy) * 1.1) return
          // A closed row only slides left; an open row can also be pulled back.
          if (state.baseOffset === 0 && dx > 0) return
          state.dragging = true
          state.armed = false
          clearHold()
        }
        const next = Math.max(0, Math.min(SWIPE_ACTION_WIDTH, state.baseOffset - dx))
        props.onSwipeMove(row, next)
      }
      const finish = (touch) => {
        clearHold()
        const state = gesture.current
        if (state.dragging) {
          // A flick settles open; the click that a drag would emit must not
          // reach the row, or it would immediately open the conversation.
          state.suppressUntil = Date.now() + 450
          const dx = touch === undefined ? 0 : touch.clientX - state.startX
          const offset = Math.max(0, Math.min(SWIPE_ACTION_WIDTH, state.baseOffset - dx))
          props.onSwipeEnd(row, offset > SWIPE_ACTION_WIDTH * 0.3)
        }
        state.armed = false
        state.dragging = false
      }
      return h('div', {
        className: 'dwx-swipe-row'
          + (offset > 0 ? ' open' : '')
          + (open && offset === 0 ? ' armed' : ''),
      },
        h('div', { className: 'dwx-swipe-actions' },
          h('button', {
            type: 'button',
            className: 'dwx-swipe-action rename',
            onClick: (event) => { event.stopPropagation(); props.onRename(row) },
          }, '重命名'),
          h('button', {
            type: 'button',
            className: 'dwx-swipe-action archive',
            onClick: (event) => { event.stopPropagation(); props.onArchive(row) },
          }, '归档')),
        h('div', {
          className: 'dwx-swipe-content' + (props.swipeDragging && open ? ' dragging' : ''),
          style: { transform: 'translateX(' + (-offset) + 'px)' },
          onTouchStart,
          onTouchMove,
          onTouchEnd: (event) => finish(event.changedTouches[0]),
          onTouchCancel: () => finish(undefined),
        },
        h('button', {
          type: 'button',
          className: 'dwx-cell',
          onClick: () => {
            // Ignore the synthetic click that follows a drag gesture.
            if (Date.now() < gesture.current.suppressUntil) return
            if (props.swipeId !== null) {
              props.onCloseSwipe()
              return
            }
            props.onOpen()
          },
        },
        ChatAvatar(row),
        h('div', { className: 'dwx-cell-main' },
          h('div', { className: 'dwx-cell-top' },
            h('span', { className: 'dwx-cell-title' }, row.title),
            h('span', { className: 'dwx-cell-time' }, formatTime(row.updatedAt))),
          h('div', { className: 'dwx-cell-sub' }, preview)))))
    }

    /**
     * Empty list state.
     * @param {object} props - text.
     * @returns {object} React element.
     */
    function Empty (props) {
      return h('div', { className: 'dwx-empty' },
        Icons.chat(),
        h('div', null, props.text || '还没有会话'))
    }

    /**
     * Tab bar.
     * @param {object} props - active tab and select callback.
     * @returns {object} React element.
     */
    function TabBar (props) {
      const tabs = [
        { key: 'chats', label: '会话', icon: Icons.sessions },
        { key: 'contacts', label: '工作区', icon: Icons.workspace },
        ...(props.skills === false ? [] : [{ key: 'skills', label: '技能', icon: Icons.skills }]),
        ...(props.usage === false ? [] : [{ key: 'usage', label: '用量', icon: Icons.chart }]),
        { key: 'me', label: '设置', icon: Icons.settings },
      ]
      return h('div', { className: 'dwx-tabbar' }, tabs.map(tab => h('button', {
        key: tab.key,
        type: 'button',
        className: 'dwx-tab' + (props.tab === tab.key ? ' active' : ''),
        onClick: () => props.onSelect(tab.key),
      }, tab.icon(), h('span', null, tab.label))))
    }

    /**
     * Compact "new task group" dialog. A task group is a DSH Workspace, so the
     * path is registered through the Host's `workspace/create`.
     * @param {object} props - value, error, change/cancel/confirm callbacks.
     * @returns {object} React element.
     */
    function TaskGroupDialog (props) {
      return h('div', {
        className: 'dwx-dialog-mask',
        onClick: (event) => { if (event.target === event.currentTarget) props.onCancel() },
      },
      h('div', { className: 'dwx-dialog' },
        h('div', { className: 'dwx-dialog-title' }, '新建工作区'),
        h('div', { className: 'dwx-dialog-hint' }, '输入一个已存在的目录路径，作为新的工作区'),
        h('input', {
          className: 'dwx-dialog-input',
          value: props.value,
          autoFocus: true,
          placeholder: '/home/node/某个目录',
          onChange: (event) => props.onChange(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Enter') props.onConfirm() },
        }),
        props.error ? h('div', { className: 'dwx-dialog-error' }, props.error) : null,
        h('div', { className: 'dwx-dialog-actions' },
          h('button', { type: 'button', className: 'dwx-dialog-btn', onClick: props.onCancel }, '取消'),
          h('button', { type: 'button', className: 'dwx-dialog-btn primary', onClick: props.onConfirm }, '创建'))))
    }

    /**
     * Compact rename dialog (the data call goes through the Host's
     * `session/rename`; a phone-sized editor replaces the desktop dialog).
     * @param {object} props - value, change/cancel/confirm callbacks.
     * @returns {object} React element.
     */
    function RenameDialog (props) {
      return h('div', {
        className: 'dwx-dialog-mask',
        onClick: (event) => { if (event.target === event.currentTarget) props.onCancel() },
      },
      h('div', { className: 'dwx-dialog' },
        h('div', { className: 'dwx-dialog-title' }, '重命名会话'),
        h('input', {
          className: 'dwx-dialog-input',
          value: props.value,
          autoFocus: true,
          onChange: (event) => props.onChange(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Enter') props.onConfirm() },
        }),
        h('div', { className: 'dwx-dialog-actions' },
          h('button', { type: 'button', className: 'dwx-dialog-btn', onClick: props.onCancel }, '取消'),
          h('button', { type: 'button', className: 'dwx-dialog-btn primary', onClick: props.onConfirm }, '确定'))))
    }

    /* --------------------------------------------------------------- chat page */

    /**
     * Chat header only: the real conversation underneath provides the body.
     * @param {object} props - title, onBack, onMenu.
     * @returns {object} React element.
     */
    function ChatPage (props) {
      const tabs = ['对话', '轨迹']
      // While a file preview fills the page, the header names it and the back
      // chevron closes it; chat-only chrome (tabs, overflow menu) steps aside.
      const preview = props.preview === true
      return h('div', { className: 'dwx-chat-layer' },
        h('div', { className: 'dwx-chat-header' },
          h('div', { className: 'dwx-nav-side left' },
            h(IconButton, {
              label: preview ? '关闭预览' : '返回会话列表',
              icon: Icons.back,
              onClick: props.onBack,
            })),
          h('div', { className: 'dwx-chat-title' }, props.title),
          preview
            ? null
            : h('div', { className: 'dwx-nav-side right' },
              h(IconButton, { label: '更多', icon: Icons.more, onClick: props.onMenu }))),
        preview
          ? null
          : h('div', { className: 'dwx-chat-tabs' }, tabs.map(label => h('button', {
          key: label,
          type: 'button',
          className: 'dwx-chat-tab' + (props.chatTab === label ? ' active' : ''),
          onClick: () => props.onSwitchTab(label),
        }, label))),
        props.loading
          ? h('div', { className: 'dwx-conv-loading' },
            h('span', { className: 'dwx-spinner' }),
            h('span', null, '正在打开会话…'))
          : null)
    }

    /* ----------------------------------------------------------- the shell app */

    /**
     * The whole mobile WeChat shell.
     * @param {object} props - framework global hooks + injected plugin face.
     * @returns {object | null} React element.
     */
    function MobileWechat (props) {
      const store = props.store
      const state = useStoreSnapshot(store)
      const isMobile = useIsMobile()
      const sessionState = props.useSessions(snapshot => snapshot)
      const workspaceState = props.useWorkspaces(snapshot => snapshot)
      const live = isMobile && state.desktop === false && state.hostDown !== true
      const view = state.view === 'chat' ? 'chat' : (state.view === 'panel' ? 'panel' : 'tabs')

      useEffect(() => {
        if (!isMobile) return
        let misses = 0
        let cancelled = false
        const check = async () => {
          try {
            const value = await rpc('pluginInventory/list', {})
            if (cancelled) return
            const entries = value && Array.isArray(value.entries) ? value.entries : []
            const entry = entries.find(candidate => {
              const moduleName = String(candidate && candidate.moduleName || '')
              const entryId = String(candidate && candidate.entryId || '')
              return moduleName.includes('dsh-mobile-wechat') || entryId.includes('mobile-wechat')
            })
            const skills = entries.find(candidate => {
              const moduleName = String(candidate && candidate.moduleName || '')
              const entryId = String(candidate && candidate.entryId || '')
              return moduleName.includes('dsh-skills-manager') || entryId.includes('skills-manager')
            })
            const skillsEnabled = skills !== undefined && skills.enabled !== false && skills.fiberPhase === 'active'
            if (store.get().skillsEnabled !== skillsEnabled) store.set({ skillsEnabled })
            const usagePlugin = entries.find(candidate => {
              const moduleName = String(candidate && candidate.moduleName || '')
              const entryId = String(candidate && candidate.entryId || '')
              // The package was renamed (dsh-deepseek-usage → dsh-zrc-usage);
              // accept either id so the 用量 tab appears on both installs.
              return /dsh-(deepseek-|zrc-)?usage/u.test(moduleName) || /dsh-(deepseek-|zrc-)?usage/u.test(entryId)
            })
            const usageEnabled = usagePlugin !== undefined && usagePlugin.enabled !== false && usagePlugin.fiberPhase === 'active'
            if (store.get().usageEnabled !== usageEnabled) store.set({ usageEnabled })
            const active = entry !== undefined && entry.enabled !== false && entry.fiberPhase === 'active'
            if (active) {
              misses = 0
              if (store.get().hostDown === true) store.set({ hostDown: false })
            } else {
              misses += 1
              if (misses >= 2 && store.get().hostDown !== true) store.set({ hostDown: true })
            }
          } catch (error) {
            if (cancelled) return
            misses += 1
            if (misses >= 2 && store.get().hostDown !== true) store.set({ hostDown: true })
          }
        }
        void check()
        const timer = window.setInterval(check, 2500)
        return () => {
          cancelled = true
          window.clearInterval(timer)
        }
      }, [isMobile])

      useEffect(() => {
        if (!live) {
          clearChrome()
          return
        }
        applyChrome(view)
        return () => { clearChrome() }
      }, [live, view])

      useEffect(() => {
        // The Host session list is expensive here (~10-25s). Polling it on a
        // timer only piles up slow requests, so refresh on entry, on visibility
        // return and whenever the user asks (pull-to-refresh).
        if (!live) return
        let cancelled = false
        const refresh = () => { if (!cancelled) void loadSessionList(store) }
        refresh()
        const onVisible = () => {
          if (document.visibilityState !== 'visible') return
          if (Date.now() - store.get().sessionsLoadedAt < 10000) return
          refresh()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          cancelled = true
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [live, state.reloadAt])

      useEffect(() => {
        // The live Session snapshot can arrive before the first Host list read;
        // use that transition once to fill previews when nothing is cached.
        if (!live || sessionState.phase !== 'ready') return
        if (store.get().sessions.length !== 0) return
        void loadSessionList(store)
      }, [live, sessionState.phase])

      useEffect(() => {
        if (!live || state.tab !== 'automation') return
        let cancelled = false
        const refresh = () => { if (!cancelled) void loadAutomation(store) }
        refresh()
        const timer = window.setInterval(refresh, 20000)
        const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          cancelled = true
          window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [live, state.tab, state.reloadAt])

      useEffect(() => {
        // A tapped automation row opens the native task page; then open that
        // task's edit detail by clicking its row once the panel has rendered.
        if (!live || state.view !== 'panel' || state.panelKind !== 'automation') return
        const title = state.pendingAutoTitle
        if (!title) return
        let cancelled = false
        let attempts = 0
        const attempt = () => {
          if (cancelled) return
          const buttons = Array.from(document.querySelectorAll('button[aria-label]'))
          const target = buttons.find(button => (button.getAttribute('aria-label') || '').trim() === title.trim())
          if (target !== undefined) {
            target.click()
            store.set({ pendingAutoTitle: null })
            return
          }
          attempts += 1
          if (attempts < 24) window.setTimeout(attempt, 160)
        }
        const timer = window.setTimeout(attempt, 220)
        return () => {
          cancelled = true
          window.clearTimeout(timer)
        }
      }, [live, state.view, state.panelKind, state.pendingAutoTitle])

      useEffect(() => {
        // On the list tabs, a left swipe pages back from a detail view: a
        // workspace's session list, or a native settings/skill detail dialog.
        if (!live || state.view !== 'tabs') return
        let startX = 0
        let startY = 0
        let lastX = 0
        let lastY = 0
        let startAt = 0
        let tracking = false
        let suppressUntil = 0
        const excluded = (target) => target instanceof Element
          && target.closest('input, textarea, [contenteditable="true"], [data-dwx-composer], pre, [class*="md-table"], [class*="tableScroll"], [class*="navList"]') !== null
        // A horizontal drag must not turn into a row tap on release.
        const onClickCapture = (event) => {
          if (Date.now() > suppressUntil) return
          const target = event.target
          if (!(target instanceof Element)) return
          if (target.closest('.dwx-cell, .dwx-taskgroup-head, .dwx-subcell, .dwx-tab, .dwx-icon-btn') === null) return
          event.preventDefault()
          event.stopPropagation()
        }
        /** Apply the page-back gesture for one finished horizontal swipe. */
        const settle = (endX, endY) => {
          const dx = endX - startX
          const dy = endY - startY
          const horizontal = Math.abs(dx) > Math.abs(dy) * 1.2
          if (Math.abs(dx) > 24 && horizontal) suppressUntil = Date.now() + 450
          // Page back is a right swipe (finger moves right), matching the
          // WeChat-style back gesture. It qualifies when it travels far enough
          // or on a quick flick: a swipe across a full-screen dialog is often
          // short and slightly diagonal, so both rules stay generous.
          const farEnough = dx >= Math.max(64, Math.round(window.innerWidth * 0.2))
          const flick = dx >= 56 && Date.now() - startAt <= 450
          if (!horizontal || dx <= 0 || (!farEnough && !flick)) return
          const dialog = document.querySelector('[data-dwx-settings]')
          if (dialog !== null) {
            const close = dialog.querySelector('button[class*="close"]')
            if (close !== null) {
              close.click()
              return
            }
            const back = Array.from(dialog.querySelectorAll('button'))
              .find(button => /^(返回列表|Back to list)$/u.test((button.textContent || '').trim()))
            if (back !== undefined) back.click()
            return
          }
          if (store.get().cwdFilter !== null) {
            store.set({ cwdFilter: null })
            return
          }
          // Not in a detail view: a right swipe walks back through the tab bar
          // (设置 → 用量 → 技能 → 工作区 → 会话), like paging backwards.
          const current = store.get()
          const order = ['chats', 'contacts']
          if (current.skillsEnabled !== false) order.push('skills')
          if (current.usageEnabled !== false) order.push('usage')
          order.push('me')
          const index = order.indexOf(current.tab)
          if (index > 0) selectTab(order[index - 1])
        }
        const onTouchStart = (event) => {
          if (event.touches.length !== 1 || excluded(event.target)) {
            tracking = false
            return
          }
          startX = event.touches[0].clientX
          startY = event.touches[0].clientY
          lastX = startX
          lastY = startY
          startAt = Date.now()
          tracking = true
        }
        const onTouchMove = (event) => {
          if (!tracking || event.touches.length !== 1) return
          lastX = event.touches[0].clientX
          lastY = event.touches[0].clientY
        }
        const onTouchEnd = (event) => {
          if (!tracking) return
          tracking = false
          const touch = event.changedTouches[0]
          settle(touch === undefined ? lastX : touch.clientX, touch === undefined ? lastY : touch.clientY)
        }
        const onTouchCancel = () => {
          if (!tracking) return
          tracking = false
          // A scroll gesture can cancel the touch stream; the recorded move
          // still tells us whether the user meant to page back.
          settle(lastX, lastY)
        }
        document.addEventListener('click', onClickCapture, true)
        document.addEventListener('touchstart', onTouchStart, { passive: true })
        document.addEventListener('touchmove', onTouchMove, { passive: true })
        document.addEventListener('touchend', onTouchEnd, { passive: true })
        document.addEventListener('touchcancel', onTouchCancel, { passive: true })
        return () => {
          document.removeEventListener('click', onClickCapture, true)
          document.removeEventListener('touchstart', onTouchStart)
          document.removeEventListener('touchmove', onTouchMove)
          document.removeEventListener('touchend', onTouchEnd)
          document.removeEventListener('touchcancel', onTouchCancel)
        }
      }, [live, state.view])

      useEffect(() => {
        // A horizontal swipe in the chat page returns to the list: the gesture
        // scrolls nothing, so it reads as "back" (both directions accepted).
        if (!live || state.view !== 'chat') return
        let startX = 0
        let startY = 0
        let tracking = false
        const excluded = (target) => target instanceof Element
          && (target.closest('input, textarea, [contenteditable="true"], [data-dwx-composer], pre, [class*="md-table"], [class*="tableScroll"]') !== null
            || target.closest('[data-dwx-zoom]') !== null)
        const onTouchStart = (event) => {
          if (event.touches.length !== 1 || excluded(event.target)) {
            tracking = false
            return
          }
          startX = event.touches[0].clientX
          startY = event.touches[0].clientY
          tracking = true
        }
        const onTouchEnd = (event) => {
          if (!tracking) return
          tracking = false
          const touch = event.changedTouches[0]
          if (touch === undefined) return
          const dx = touch.clientX - startX
          const dy = touch.clientY - startY
          const threshold = Math.max(110, Math.round(window.innerWidth * 0.3))
          if (Math.abs(dx) < threshold) return
          if (Math.abs(dx) < Math.abs(dy) * 1.6) return
          // A file preview pages back to the conversation first, like WeChat.
          if (store.get().previewOpen === true) {
            const toggle = document.querySelector('[data-sidebar-right-toggle]')
            if (toggle !== null) toggle.click()
            return
          }
          store.set({ view: 'tabs', tab: 'chats', sheet: null, autoDetail: null })
        }
        document.addEventListener('touchstart', onTouchStart, { passive: true })
        document.addEventListener('touchend', onTouchEnd, { passive: true })
        return () => {
          document.removeEventListener('touchstart', onTouchStart)
          document.removeEventListener('touchend', onTouchEnd)
        }
      }, [live, state.view])

      useEffect(() => {
        // An open swipe rail closes as soon as the user taps anywhere outside it
        // or scrolls the list — releasing the finger alone keeps it tappable.
        if (state.swipeId === null) return
        const onPointerDown = (event) => {
          const target = event.target
          if (target instanceof Element && target.closest('.dwx-swipe-row.open') !== null) return
          closeSwipe()
        }
        const scroller = document.querySelector('.dwx-scroll')
        const onScroll = () => closeSwipe()
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('touchstart', onPointerDown, true)
        if (scroller !== null) scroller.addEventListener('scroll', onScroll, { passive: true })
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('touchstart', onPointerDown, true)
          if (scroller !== null) scroller.removeEventListener('scroll', onScroll)
        }
      }, [state.swipeId])

      useEffect(() => {
        // Opening from the cached list can precede the live Session snapshot;
        // defer the real navigation until that snapshot is ready.
        const pending = state.pendingOpenId
        if (!live || pending === null || pending === undefined) return
        if (sessionState.phase !== 'ready') return
        store.set({ pendingOpenId: null })
        props.openSession(pending)
      }, [live, state.pendingOpenId, sessionState.phase])

      useEffect(() => {
        // While a tapped real Session is still opening (or the snapshot is not
        // ready yet), cover the empty hero page with an explicit loading view so
        // it never looks like a brand-new conversation.
        if (!live || state.view !== 'chat' || state.chatId === null) {
          if (store.get().conversationLoading) store.set({ conversationLoading: false })
          return
        }
        // A deferred open is known to be slow; normal opens only show the
        // placeholder when the hero is still on screen after ~400ms.
        const immediate = store.get().pendingOpenId !== null
        if (immediate && store.get().conversationLoading !== true) store.set({ conversationLoading: true })
        const startedAt = Date.now()
        const timer = window.setInterval(() => {
          const hero = document.querySelector('[data-dwx-conv] [class*="composerHero"]')
          if (hero === null) {
            window.clearInterval(timer)
            if (store.get().conversationLoading) store.set({ conversationLoading: false })
            return
          }
          if (Date.now() - startedAt > 400 && store.get().conversationLoading !== true) {
            store.set({ conversationLoading: true })
          }
        }, 200)
        return () => {
          window.clearInterval(timer)
          if (store.get().conversationLoading) store.set({ conversationLoading: false })
        }
      }, [live, state.view, state.chatId])

      useEffect(() => {
        // Safety net: a real Session must never stay on the empty hero page.
        if (!live || state.view !== 'chat' || state.chatId === null) return
        let attempts = 0
        const timer = window.setInterval(() => {
          const hero = document.querySelector('[data-dwx-conv] [class*="composerHero"]')
          if (hero === null) {
            window.clearInterval(timer)
            return
          }
          attempts += 1
          if (attempts > 15) {
            window.clearInterval(timer)
            return
          }
          props.openSession(state.chatId)
        }, 1200)
        return () => { window.clearInterval(timer) }
      }, [live, state.view, state.chatId])

      useEffect(() => {
        // Entering a conversation must not pop the keyboard: blur any autofocus
        // that lands in the composer right after the chat page mounts, and only
        // allow a focus the user starts later.
        if (!live || state.view !== 'chat') return
        const enteredAt = Date.now()
        let userPressed = false
        const onPressed = () => { userPressed = true }
        const dismiss = () => {
          if (userPressed || Date.now() - enteredAt > 1400) return
          const active = document.activeElement
          if (active instanceof HTMLElement && active.closest('[data-dwx-composer]') !== null) active.blur()
        }
        const timers = [80, 240, 600, 1000, 1400].map(delay => window.setTimeout(dismiss, delay))
        const onFocusIn = (event) => {
          if (userPressed || Date.now() - enteredAt > 700) return
          if (event.target instanceof HTMLElement && event.target.closest('[data-dwx-composer]') !== null) {
            window.setTimeout(() => { event.target.blur() }, 0)
          }
        }
        document.addEventListener('pointerdown', onPressed, true)
        document.addEventListener('touchstart', onPressed, true)
        document.addEventListener('focusin', onFocusIn, true)
        return () => {
          for (const timer of timers) window.clearTimeout(timer)
          document.removeEventListener('pointerdown', onPressed, true)
          document.removeEventListener('touchstart', onPressed, true)
          document.removeEventListener('focusin', onFocusIn, true)
        }
      }, [live, state.view, state.chatId])

      /** Pull-to-refresh gesture state; the ref keeps moves out of the store. */
      const pullGesture = useRef({ active: false, startY: 0 })

      const onPullStart = (event) => {
        if (state.tab !== 'chats' || state.refreshing) {
          pullGesture.current.active = false
          return
        }
        const scroller = event.currentTarget
        if (scroller.scrollTop > 0) {
          pullGesture.current.active = false
          return
        }
        pullGesture.current = { active: true, startY: event.touches[0].clientY }
      }

      const onPullMove = (event) => {
        if (!pullGesture.current.active) return
        if (event.currentTarget.scrollTop > 0) {
          pullGesture.current.active = false
          store.set({ pull: 0 })
          return
        }
        const dy = event.touches[0].clientY - pullGesture.current.startY
        if (dy <= 0) {
          if (store.get().pull !== 0) store.set({ pull: 0 })
          return
        }
        store.set({ pull: Math.min(86, dy * 0.55) })
      }

      const onPullEnd = () => {
        if (!pullGesture.current.active) return
        pullGesture.current.active = false
        const distance = store.get().pull
        if (distance < 52) {
          store.set({ pull: 0 })
          return
        }
        store.set({ refreshing: true, pull: 46 })
        // The rows are already live from the Session snapshot; only previews
        // need the slow Host read, so do not block the gesture on it.
        window.setTimeout(() => {
          store.set({ refreshing: false, pull: 0 })
          toast('已刷新')
        }, 500)
        if (state.tab === 'skills') {
          void loadSkills(store)
        } else if (state.tab === 'usage') {
          void loadUsage(store)
        } else {
          void loadSessionList(store)
          try { props.refreshSessions() } catch (error) { /* best effort */ }
        }
      }

      useEffect(() => {
        // Opening a conversation always lands on the newest records: keep
        // pinning the scroll container to the bottom while the first history
        // frame streams in, and stop as soon as the user scrolls by hand.
        if (!live || state.view !== 'chat') return
        let cancelled = false
        let userTouched = false
        const onTouch = () => { userTouched = true }
        document.addEventListener('touchstart', onTouch, { passive: true, capture: true })
        const scroller = () => document.querySelector('[data-dwx-scroll]')
        const toBottom = () => {
          if (cancelled || userTouched) return
          const target = scroller()
          if (target === null) return
          const bottom = target.scrollHeight
          if (Math.abs(target.scrollTop + target.clientHeight - bottom) > 4) target.scrollTop = bottom
        }
        const timer = window.setInterval(() => {
          toBottom()
          if (Date.now() - startedAt > 4000) window.clearInterval(timer)
        }, 180)
        const startedAt = Date.now()
        toBottom()
        return () => {
          cancelled = true
          window.clearInterval(timer)
          document.removeEventListener('touchstart', onTouch, true)
        }
      }, [live, state.view, state.chatId])

      useEffect(() => {
        // Reaching the top of a conversation loads older history automatically
        // instead of requiring a tap on the "Load earlier" button.
        if (!live || state.view !== 'chat') return
        let detach = null
        let retryTimer = 0
        let lastClick = 0
        let loads = 0
        const enteredAt = Date.now()
        const onScroll = () => {
          if (Date.now() - enteredAt < 700) return
          const scroller = document.querySelector('[data-dwx-scroll]')
          if (scroller === null) return
          if (scroller.scrollTop > 60) {
            loads = 0
            return
          }
          if (scroller.scrollTop > 8) return
          if (loads >= 40) return
          const now = Date.now()
          if (now - lastClick < 800) return
          const buttons = Array.from(scroller.querySelectorAll('button'))
          const button = buttons.find(candidate => /load earlier|加载更早|加载更多/iu.test((candidate.textContent || '').trim()))
          if (button === undefined) return
          lastClick = now
          loads += 1
          button.click()
          window.clearTimeout(retryTimer)
          retryTimer = window.setTimeout(onScroll, 850)
        }
        const attach = () => {
          const scroller = document.querySelector('[data-dwx-scroll]')
          if (scroller === null) {
            retryTimer = window.setTimeout(attach, 400)
            return
          }
          scroller.addEventListener('scroll', onScroll, { passive: true })
          detach = () => scroller.removeEventListener('scroll', onScroll)
        }
        attach()
        return () => {
          if (detach !== null) detach()
          window.clearTimeout(retryTimer)
        }
      }, [live, state.view, state.chatId])

      useEffect(() => {
        if (!state.toast) return
        const timer = window.setTimeout(() => store.set({ toast: null }), 1800)
        return () => { window.clearTimeout(timer) }
      }, [state.toast && state.toast.seq])

      const archived = useMemo(
        () => new Set(Array.isArray(workspaceState.archivedSessionIds) ? workspaceState.archivedSessionIds : []),
        [workspaceState.archivedSessionIds],
      )

      const rows = useMemo(() => {
        const ids = Array.isArray(sessionState.ids) ? sessionState.ids : []
        const byId = sessionState.byId || {}
        const previews = state.previewById || {}
        let base
        if (ids.length > 0) {
          // The live Session snapshot is the fast, always-fresh source: titles,
          // times and running state stream in over the session connection, so
          // the list never waits for the slow Host session/list read.
          base = ids.map(id => byId[id]).filter(Boolean).map(summaryRow).map(row => Object.assign({}, row, {
            preview: previews[row.id] || '',
            running: row.running === true,
          }))
        } else {
          base = state.sessions.map(row => Object.assign({}, row, {
            preview: previews[row.id] || row.preview || '',
            // A cached row never claims to be running on its own.
            running: row.cached ? false : row.running === true,
          }))
        }
        return base
          .filter(row => row.blank !== true && !archived.has(row.id))
          .sort((left, right) => right.updatedAt - left.updatedAt)
      }, [state.sessions, state.previewById, sessionState.ids, sessionState.byId, archived])

      // Task groups are the sessions' working directories; the Host workspace
      // registry only contributes nicer titles and a stable workspace id.
      const workspaces = useMemo(() => {
        const hostByPath = new Map()
        for (const item of Array.isArray(workspaceState.items) ? workspaceState.items : []) {
          hostByPath.set(item.path, item)
        }
        const groups = new Map()
        const ensure = (path) => {
          let group = groups.get(path)
          if (group) return group
          const host = hostByPath.get(path)
          group = {
            id: host ? host.workspaceId : 'cwd:' + path,
            workspaceId: host ? host.workspaceId : undefined,
            title: host ? (host.title || basename(path)) : (basename(path) || '未分组'),
            path,
            rows: [],
            latest: 0,
            count: 0,
          }
          groups.set(path, group)
          return group
        }
        for (const row of rows) {
          const group = ensure(row.cwd || '')
          group.rows.push(row)
          group.count += 1
          group.latest = Math.max(group.latest, row.updatedAt)
        }
        for (const [path, host] of hostByPath) {
          if (!groups.has(path)) ensure(path)
          const group = groups.get(path)
          group.id = host.workspaceId
          group.workspaceId = host.workspaceId
        }
        return [...groups.values()].sort((left, right) => right.latest - left.latest)
      }, [workspaceState.items, rows])

      const chatRow = state.chatId === null ? null : rows.find(row => row.id === state.chatId) || null
      const chatTitle = chatRow ? chatRow.title : (state.chatTitle || '对话')

      const toast = (text) => store.set({ toast: { text, seq: Date.now() } })

      const closeSwipe = () => store.set({ swipeId: null, swipeOffset: 0, swipeDragging: false })

      const openChat = (row) => {
        closeSwipe()
        // A pending New Session navigation (startSession) would otherwise win
        // the race and replace this row with the blank Session page.
        try { props.cancelNavigation() } catch (error) { /* best effort */ }
        const ready = sessionState.phase === 'ready'
          && Array.isArray(sessionState.ids)
          && sessionState.ids.length > 0
        store.set({
          view: 'chat',
          chatId: row.id,
          chatTitle: row.title,
          sheet: null,
          cwdFilter: null,
          pendingOpenId: ready ? null : row.id,
        })
        if (ready) props.openSession(row.id)
      }

      const armSwipe = (row) => store.set({ swipeId: row.id, swipeOffset: 0, swipeDragging: false })
      const moveSwipe = (row, offset) => store.set({ swipeId: row.id, swipeOffset: offset, swipeDragging: true })
      const endSwipe = (row, open) => store.set({
        swipeId: open ? row.id : null,
        swipeOffset: open ? 168 : 0,
        swipeDragging: false,
      })

      const requestRename = (row) => {
        closeSwipe()
        store.set({ rename: { id: row.id, title: row.title, value: row.title } })
      }

      const confirmRename = async () => {
        const rename = state.rename
        if (!rename) return
        const title = String(rename.value || '').trim()
        if (title === '') {
          toast('名称不能为空')
          return
        }
        try {
          await rpc('session/rename', { request: { sessionId: rename.id, title } })
          store.set({ rename: null })
          toast('已重命名')
          await loadSessionList(store)
        } catch (error) {
          toast('重命名失败：' + String(error && error.message ? error.message : error))
        }
      }

      const requestArchive = async (row) => {
        closeSwipe()
        try {
          await rpc('workspace/archiveSession', { request: { sessionId: row.id } })
          toast('已归档，可在桌面版恢复')
          if (state.chatId === row.id) store.set({ view: 'tabs', tab: 'chats', chatId: null })
          await loadSessionList(store)
        } catch (error) {
          toast('归档失败：' + String(error && error.message ? error.message : error))
        }
      }

      const renderChatRow = (row) => h(ChatRow, {
        key: row.id,
        row,
        swipeDisabled: state.cwdFilter !== null,
        swipeId: state.swipeId,
        swipeOffset: state.swipeOffset,
        swipeDragging: state.swipeDragging,
        onOpen: () => openChat(row),
        onCloseSwipe: closeSwipe,
        onArm: armSwipe,
        onSwipeMove: moveSwipe,
        onSwipeEnd: endSwipe,
        onRename: requestRename,
        onArchive: requestArchive,
      })

      const startNew = async (workspaceId, cwd) => {
        store.set({ sheet: null, busy: true })
        try {
          const created = await props.createSession(workspaceId, cwd)
          setTimeout(() => { void loadSessionList(store) }, 700)
          if (typeof created === 'string' && created !== '') {
            store.set({ view: 'chat', chatId: created, chatTitle: '新会话' })
          } else {
            store.set({ view: 'chat', chatId: null, chatTitle: '新会话' })
          }
        } catch (error) {
          toast('新建会话失败：' + String(error && error.message ? error.message : error))
        } finally {
          store.set({ busy: false })
        }
      }

      useEffect(() => {
        // The skills manager's cards only expose a tiny pencil/eye icon; on a
        // phone a tap anywhere on the card should open the same editor/view.
        if (!live) return
        const onClick = (event) => {
          if (event.defaultPrevented) return
          const target = event.target
          if (!(target instanceof Element)) return
          const card = target.closest('.dsm-card')
          if (card === null) return
          // Real controls inside the card (pencil/复制/导出/删除) keep their job.
          if (target.closest('button, a, input, textarea, select, label') !== null) return
          const action = Array.from(card.querySelectorAll('button[aria-label]'))
            .find(button => ['编辑', 'Edit', '查看', 'View'].includes((button.getAttribute('aria-label') || '').trim()))
          if (action === undefined) return
          event.preventDefault()
          action.click()
        }
        document.addEventListener('click', onClick, true)
        return () => document.removeEventListener('click', onClick, true)
      }, [live])

      useEffect(() => {
        // The 技能 tab is a live catalog: load on first entry and keep it
        // reasonably fresh when the user comes back to it.
        if (!live || state.tab !== 'skills') return
        if (state.skillsPhase === 'idle' || (state.skillsPhase !== 'loading' && Date.now() - state.skillsLoadedAt > 15000)) {
          void loadSkills(store)
        }
      }, [live, state.tab])

      useEffect(() => {
        // The 用量 tab reads a cached overview from the usage plugin; load it
        // on entry and keep it fresh while the tab stays visible.
        if (!live || state.tab !== 'usage') return
        if (state.usagePhase === 'idle' || (state.usagePhase !== 'loading' && Date.now() - state.usageLoadedAt > 15000)) {
          void loadUsage(store)
        }
      }, [live, state.tab])

      useEffect(() => {
        // Edits happen in the native skills editor; when its dialog closes the
        // tab's catalog may be stale, so re-read it.
        if (!live || state.tab !== 'skills') return
        let wasOpen = document.querySelector('[data-dwx-settings]') !== null
        const timer = window.setInterval(() => {
          const open = document.querySelector('[data-dwx-settings]') !== null
          if (wasOpen && !open) void loadSkills(store)
          wasOpen = open
        }, 400)
        return () => window.clearInterval(timer)
      }, [live, state.tab])

      useEffect(() => {
        // The underlay exposes an open resource preview through our marker; the
        // header mirrors it so the page names the file and can close it.
        if (!live) return
        const sync = () => {
          const html = document.documentElement
          const open = html.hasAttribute('data-dwx-preview')
          const title = (html.getAttribute('data-dwx-preview-title') || '').trim() || '文件预览'
          const current = store.get()
          if (current.previewOpen !== open || current.previewTitle !== title) {
            store.set({ previewOpen: open, previewTitle: title })
          }
        }
        sync()
        const observer = new MutationObserver(sync)
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-dwx-preview', 'data-dwx-preview-title'],
        })
        return () => observer.disconnect()
      }, [live])

      /** Close a full-screen file preview if one is open. @returns {boolean} whether the page was a preview. */
      const closePreview = () => {
        // The collapsed right sidebar stays mounted, so its toggle exists even
        // when no resource is open: the marker is what tells the two apart.
        if (!document.documentElement.hasAttribute('data-dwx-preview')) return false
        const toggle = document.querySelector('[data-sidebar-right-toggle]')
        if (toggle === null) return false
        toggle.click()
        return true
      }

      const goBack = () => {
        if (closePreview()) return
        try { props.cancelNavigation() } catch (error) { /* best effort */ }
        store.set({ view: 'tabs', tab: 'chats', sheet: null })
        void loadSessionList(store)
      }
      const switchChatTab = (label) => {
        store.set({ chatTab: label })
        if (label === '轨迹') props.showTrajectory()
        else props.showConversation()
      }
      const selectTab = (tab) => {
        try { props.cancelNavigation() } catch (error) { /* best effort */ }
        store.set({ tab, cwdFilter: null, sheet: null, autoDetail: null })
        if (tab === 'chats') void loadSessionList(store)
        if (tab === 'skills') {
          if (store.get().skillsPhase === 'idle' || Date.now() - store.get().skillsLoadedAt > 15000) {
            void loadSkills(store)
          }
        }
        if (tab === 'usage') {
          if (store.get().usagePhase === 'idle' || Date.now() - store.get().usageLoadedAt > 15000) {
            void loadUsage(store)
          }
        }
      }

      // Choice surfaces stay PC-identical: the header overflow menu, the New
      // Session action and the automation edit page are the real DSH surfaces.
      const openMenu = () => {
        const html = document.documentElement
        html.setAttribute('data-wx-menu', '')
        window.requestAnimationFrame(() => {
          const header = document.querySelector('[data-dwx-conv-header]')
          const buttons = header === null ? [] : Array.from(header.querySelectorAll('button'))
          // The header ends with the 对话/轨迹 tabs and the view switch; the
          // conversation menu is the button labelled 「更多操作」 (the shell once
          // guessed by class name and fell through to the view menu instead).
          const more = buttons.find(button => /^(更多操作|more actions)$/iu.test((button.getAttribute('aria-label') || '').trim()))
            ?? buttons.find(button => String(button.className).includes('headerMenuButton'))
            ?? buttons.find(button => String(button.className).includes('moreButton'))
          if (more === undefined) {
            html.removeAttribute('data-wx-menu')
            toast('当前会话没有更多菜单')
            return
          }
          const anchor = more.parentElement
          if (anchor !== null) anchor.setAttribute('data-dwx-menu-anchor', '')
          more.click()
          const startedAt = Date.now()
          const timer = window.setInterval(() => {
            const open = document.querySelector('[role="menu"]') !== null
            const elapsed = Date.now() - startedAt
            if ((!open && elapsed > 400) || elapsed > 10000) {
              window.clearInterval(timer)
              html.removeAttribute('data-wx-menu')
              if (anchor !== null) anchor.removeAttribute('data-dwx-menu-anchor')
            }
          }, 200)
        })
      }

      const startNativeNew = () => {
        store.set({ view: 'chat', chatId: null, chatTitle: '新会话', sheet: null })
        let started = false
        try {
          started = props.startNewSession() === true
        } catch (error) {
          started = false
        }
        if (!started) {
          const button = findButton(['new session', '新会话'])
          if (button !== null) button.click()
          else toast('新建会话失败，请先在桌面端选择工作区')
        } else {
          window.setTimeout(() => {
            const current = store.get()
            if (current.view !== 'chat' || current.chatId !== null) return
            if (document.querySelector('[class*="composerHero"]') !== null) return
            toast('新建会话失败，请先在桌面端选择工作区')
          }, 1500)
        }
        window.setTimeout(() => { void loadSessionList(store) }, 900)
      }

      const addTaskGroup = () => {
        store.set({ taskGroup: { value: '', error: '' } })
      }

      const createTaskGroup = async () => {
        const taskGroup = state.taskGroup
        if (!taskGroup) return
        const path = String(taskGroup.value || '').trim()
        if (path === '') {
          store.set({ taskGroup: Object.assign({}, taskGroup, { error: '请输入目录路径' }) })
          return
        }
        try {
          const value = await rpc('workspace/create', { request: { path } })
          store.set({ taskGroup: null })
          toast(value && value.created === false ? '工作区已存在' : '已创建工作区')
        } catch (error) {
          store.set({
            taskGroup: Object.assign({}, taskGroup, {
              error: '创建失败：' + String(error && error.message ? error.message : error),
            }),
          })
        }
      }

      const openAutomationTask = (entry) => {
        store.set({
          view: 'panel',
          panelKind: 'automation',
          panelReturnTab: 'automation',
          pendingAutoTitle: entry.title || '',
          sheet: null,
          autoDetail: null,
        })
        props.openPanel('automation')
      }

      if (!isMobile) return null

      if (state.hostDown === true) return null

      if (state.desktop) {
        return h('button', {
          type: 'button',
          className: 'dwx-return',
          onClick: () => store.set({ desktop: false }),
        }, Icons.chat(), '对话模式')
      }

      if (state.view === 'panel') {
        const label = state.panelKind === 'automation' ? '自动化任务' : '插件'
        return h(React.Fragment, null,
          h('button', {
            type: 'button',
            className: 'dwx-panel-return',
            onClick: () => store.set({ view: 'tabs', tab: state.panelReturnTab || 'me', sheet: null }),
          }, Icons.back(), h('span', null, label)),
          state.toast ? h('div', { className: 'dwx-toast' }, state.toast.text) : null)
      }

      if (state.view === 'chat') {
        return h(React.Fragment, null,
          h(ChatPage, {
            title: state.previewOpen === true ? state.previewTitle : chatTitle,
            preview: state.previewOpen === true,
            onBack: goBack,
            onMenu: openMenu,
            chatTab: state.chatTab || '对话',
            onSwitchTab: switchChatTab,
            loading: state.conversationLoading === true || state.pendingOpenId !== null,
          }),
          state.toast ? h('div', { className: 'dwx-toast' }, state.toast.text) : null)
      }

      return h(React.Fragment, null,
        h('div', { className: 'dwx-app' },
          renderNav(),
          h('div', { className: 'dwx-main' },
            h('div', {
              className: 'dwx-scroll',
              onTouchStart: onPullStart,
              onTouchMove: onPullMove,
              onTouchEnd: onPullEnd,
              onTouchCancel: onPullEnd,
            },
            h('div', {
              className: 'dwx-pull-indicator',
              style: { height: state.pull + 'px' },
              'aria-live': 'polite',
            }, state.pull > 0 || state.refreshing
              ? h('span', null, state.refreshing ? '正在刷新…' : (state.pull >= 52 ? '松开刷新' : '下拉刷新'))
              : null),
            renderTabBody()),
            h(TabBar, {
              tab: state.tab,
              skills: state.skillsEnabled !== false,
              usage: state.usageEnabled !== false,
              onSelect: selectTab,
            }))),
        state.taskGroup ? h(TaskGroupDialog, {
          value: state.taskGroup.value,
          error: state.taskGroup.error,
          onChange: (value) => store.set({ taskGroup: Object.assign({}, state.taskGroup, { value, error: '' }) }),
          onCancel: () => store.set({ taskGroup: null }),
          onConfirm: () => { void createTaskGroup() },
        }) : null,
        state.rename ? h(RenameDialog, {
          value: state.rename.value,
          onChange: (value) => store.set({ rename: Object.assign({}, state.rename, { value }) }),
          onCancel: () => store.set({ rename: null }),
          onConfirm: () => { void confirmRename() },
        }) : null,
        state.toast ? h('div', { className: 'dwx-toast' }, state.toast.text) : null)

      /** @returns {object | null} top nav for the active tab. */
      function renderNav () {
        if (state.tab === 'chats') {
          return h(NavBar, {
            title: '会话',
            sub: state.tab === 'chats' && rows.some(row => row.running) ? '有任务进行中' : '',
            right: h(React.Fragment, null,
              h(IconButton, { label: '搜索', icon: Icons.search, onClick: () => {
                store.set({ query: '' })
                const input = document.querySelector('.dwx-search input')
                if (input) input.focus()
              } }),
              h(IconButton, { label: '发起会话', icon: Icons.plus, onClick: startNativeNew })),
          })
        }
        if (state.tab === 'contacts') {
          return h(NavBar, {
            title: state.cwdFilter === null ? '工作区' : basename(state.cwdFilter),
            left: state.cwdFilter === null ? null : h(IconButton, {
              label: '返回工作区', icon: Icons.back, onClick: () => store.set({ cwdFilter: null }),
            }),
            right: state.cwdFilter === null
              ? h(IconButton, { label: '新建工作区', icon: Icons.plus, onClick: addTaskGroup })
              : null,
          })
        }
        if (state.tab === 'usage') {
          return h(NavBar, {
            title: '用量',
            sub: state.usage && state.usage.balance ? formatMoney(state.usage.balance.total) : '',
            right: h(React.Fragment, null,
              h(IconButton, { label: '刷新用量', icon: Icons.refresh, onClick: () => {
                void loadUsage(store)
                toast('已刷新')
              } }),
              h(IconButton, { label: '打开完整用量面板', icon: Icons.chart, onClick: () => props.openUsage() })),
          })
        }
        if (state.tab === 'skills') {
          return h(NavBar, {
            title: '技能',
            sub: state.skills.length > 0 ? state.skills.length + ' 个技能' : '',
            right: h(React.Fragment, null,
              h(IconButton, { label: '刷新技能', icon: Icons.refresh, onClick: () => {
                void loadSkills(store)
                toast('已刷新')
              } }),
              h(IconButton, { label: '新建技能', icon: Icons.plus, onClick: () => props.openSkills({ kind: 'new' }) })),
          })
        }
        if (state.tab === 'automation') {
          return h(NavBar, {
            title: '自动化',
            sub: state.automation.some(entry => entry.status === 'active') ? '有任务在运行' : '',
            right: h(React.Fragment, null,
              h(IconButton, { label: '刷新自动化', icon: Icons.refresh, onClick: () => {
                store.set({ reloadAt: Date.now() })
                void loadAutomation(store)
                toast('已刷新')
              } }),
              h(IconButton, { label: '打开自动化面板', icon: Icons.plus, onClick: () => props.openPanel('automation') })),
          })
        }
        return h(NavBar, { title: '设置' })
      }

      /** @returns {object | null} body for the active tab. */
      function renderTabBody () {
        if (state.tab === 'chats') {
          const query = state.query.trim().toLowerCase()
          const visible = query === ''
            ? rows
            : rows.filter(row => (row.title + ' ' + row.cwd + ' ' + row.preview).toLowerCase().includes(query))
          return h(React.Fragment, null,
            h('div', { className: 'dwx-search-wrap' },
              h('label', { className: 'dwx-search' }, Icons.search(),
                h('input', {
                  type: 'search',
                  value: state.query,
                  placeholder: '搜索',
                  onChange: (event) => store.set({ query: event.target.value }),
                }))),
            visible.length === 0
              ? (query !== ''
                ? h(Empty, { text: '没有找到相关会话' })
                : state.sessions.length === 0 && state.sessionsLoadedAt === 0
                  ? h('div', { className: 'dwx-empty' },
                    Icons.chat(),
                    h('div', null, state.sessionsError === null ? '正在同步会话列表…' : '会话列表同步失败'),
                    state.sessionsError === null
                      ? null
                      : h('button', {
                        type: 'button',
                        className: 'dwx-empty-btn',
                        onClick: () => { void loadSessionList(store) },
                      }, '重试'))
                  : h(Empty, { text: '还没有会话，点右上角 + 发起' }))
              : h('div', { className: 'dwx-group' }, visible.map(renderChatRow)))
        }
        if (state.tab === 'contacts') {
          if (state.cwdFilter !== null) {
            const list = rows.filter(row => row.cwd === state.cwdFilter)
            return list.length === 0
              ? h(Empty, { text: '这个工作区还没有会话' })
              : h('div', { className: 'dwx-group' }, list.map(renderChatRow))
          }
          if (workspaces.length === 0) {
            return h('div', { className: 'dwx-empty' },
              Icons.folder(),
              h('div', null, '还没有工作区'),
              h('button', { type: 'button', className: 'dwx-empty-btn', onClick: addTaskGroup }, '新建工作区'))
          }
          return h('div', null, workspaces.map((workspace) => {
            const head = h('button', {
              key: 'head',
              type: 'button',
              className: 'dwx-cell dwx-taskgroup-head',
              onClick: () => store.set({ cwdFilter: workspace.path }),
            },
            h('div', { className: 'dwx-avatar', style: { background: avatarColor(workspace.id) } }, Icons.folder()),
            h('div', { className: 'dwx-cell-main' },
              h('div', { className: 'dwx-cell-top' },
                h('span', { className: 'dwx-cell-title' }, workspace.title),
                h('span', { className: 'dwx-cell-time' }, workspace.count + ' 个会话')),
              h('div', { className: 'dwx-cell-sub' },
                h('span', { className: 'dwx-cell-preview' }, workspace.path || '未分组'))),
            h('span', { className: 'dwx-cell-arrow' }, Icons.chevron()))
            const tasks = workspace.rows.slice(0, 3).map(row => h('button', {
              key: row.id,
              type: 'button',
              className: 'dwx-subcell',
              onClick: () => openChat(row),
            },
            row.running ? h('span', { className: 'dwx-dot' }) : h('span', { className: 'dwx-subdot' }),
            h('span', { className: 'dwx-subcell-title' }, row.title),
            h('span', { className: 'dwx-subcell-time' }, formatTime(row.updatedAt))))
            return h('div', { key: workspace.id, className: 'dwx-taskgroup' }, head, tasks)
          }))
        }
        if (state.tab === 'usage') {
          if (state.usagePhase === 'error' && state.usage === null) {
            return h('div', { className: 'dwx-empty' },
              Icons.chart(),
              h('div', null, state.usageEnabled === false ? '用量插件未启用' : '用量读取失败'),
              h('button', {
                type: 'button',
                className: 'dwx-empty-btn',
                onClick: () => { void loadUsage(store) },
              }, '重试'))
          }
          if (state.usage === null) {
            return h('div', { className: 'dwx-empty' }, Icons.chart(), h('div', null, '正在读取用量…'))
          }
          const usage = state.usage
          const balance = usage.balance || {}
          const today = balance.today || {}
          const totals = (usage.usage && usage.usage.totals) || {}
          const models = Array.isArray(usage.usage && usage.usage.byModel) ? usage.usage.byModel.slice(0, 5) : []
          const rangeLabel = (USAGE_RANGES.find(item => state.usageRange === item.key) || USAGE_RANGES[0]).label
          return h('div', { className: 'dwx-usage' },
            h('div', { className: 'dwx-usage-hero' },
              h('div', { className: 'dwx-usage-hero-label' }, '账户余额'),
              h('div', { className: 'dwx-usage-hero-value' },
                formatMoney(balance.total),
                balance.stale === true ? h('span', { className: 'dwx-usage-stale' }, '缓存') : null),
              h('div', { className: 'dwx-usage-hero-sub' },
                h('span', null, '今日消费 ' + formatMoney(today.observedSpend)),
                h('span', null, '·'),
                h('span', null, formatCount(today.samples) + ' 次采样'))),
            h('div', { className: 'dwx-usage-ranges' }, USAGE_RANGES.map(item => h('button', {
              key: item.key,
              type: 'button',
              className: 'dwx-usage-chip' + (state.usageRange === item.key ? ' active' : ''),
              onClick: () => { void loadUsage(store, item.key) },
            }, item.label))),
            h('div', { className: 'dwx-usage-grid' },
              h('div', { className: 'dwx-usage-card' },
                h('span', { className: 'dwx-usage-card-label' }, '请求数'),
                h('span', { className: 'dwx-usage-card-value' }, formatCount(totals.requests))),
              h('div', { className: 'dwx-usage-card' },
                h('span', { className: 'dwx-usage-card-label' }, 'Token 总量'),
                h('span', { className: 'dwx-usage-card-value' }, formatTokens(totals.total))),
              h('div', { className: 'dwx-usage-card' },
                h('span', { className: 'dwx-usage-card-label' }, '估算成本'),
                h('span', { className: 'dwx-usage-card-value' }, formatMoney(totals.cost))),
              h('div', { className: 'dwx-usage-card' },
                h('span', { className: 'dwx-usage-card-label' }, '缓存命中'),
                h('span', { className: 'dwx-usage-card-value' }, formatPercent(totals.cacheHitRate)))),
            models.length === 0
              ? null
              : h('div', { className: 'dwx-usage-section' },
                h('div', { className: 'dwx-usage-section-title' }, '模型分布 · ' + rangeLabel),
                h('div', { className: 'dwx-group' }, models.map(model => h('div', {
                  key: String(model.model),
                  className: 'dwx-cell dwx-usage-model',
                },
                h('div', { className: 'dwx-avatar', style: { background: avatarColor(String(model.model)) } }, Icons.chart()),
                h('div', { className: 'dwx-cell-main' },
                  h('div', { className: 'dwx-cell-top' },
                    h('span', { className: 'dwx-cell-title' }, String(model.model)),
                    h('span', { className: 'dwx-cell-time' }, formatMoney(model.cost))),
                  h('div', { className: 'dwx-cell-sub' },
                    h('span', { className: 'dwx-cell-preview' },
                      formatCount(model.requests) + ' 次 · ' + formatTokens(model.total) + ' tokens'))))))),
            h('button', {
              type: 'button',
              className: 'dwx-usage-more',
              onClick: () => props.openUsage(),
            }, '打开完整用量面板'))
        }
        if (state.tab === 'skills') {
          if (state.skillsPhase === 'error' && state.skills.length === 0) {
            return h('div', { className: 'dwx-empty' },
              Icons.skills(),
              h('div', null, state.skillsEnabled === false ? '技能管理插件未启用' : '技能读取失败'),
              h('button', {
                type: 'button',
                className: 'dwx-empty-btn',
                onClick: () => { void loadSkills(store) },
              }, '重试'))
          }
          if (state.skillsPhase === 'loading' && state.skills.length === 0) {
            return h('div', { className: 'dwx-empty' }, Icons.skills(), h('div', null, '正在读取技能…'))
          }
          if (state.skills.length === 0) {
            return h('div', { className: 'dwx-empty' },
              Icons.skills(),
              h('div', null, '还没有技能'),
              h('button', {
                type: 'button',
                className: 'dwx-empty-btn',
                onClick: () => props.openSkills({ kind: 'new' }),
              }, '新建技能'))
          }
          return h('div', { className: 'dwx-group' }, state.skills.map(skill => h('button', {
            key: String(skill.id || skill.name),
            type: 'button',
            className: 'dwx-cell',
            onClick: () => props.openSkills({
              kind: skill.origin === 'provider' ? 'view' : 'edit',
              name: skill.name,
            }),
          },
          h('div', { className: 'dwx-avatar', style: { background: avatarColor(String(skill.name)) } }, Icons.skills()),
          h('div', { className: 'dwx-cell-main' },
            h('div', { className: 'dwx-cell-top' },
              h('span', { className: 'dwx-cell-title' }, String(skill.name || '未命名技能')),
              h('span', { className: 'dwx-cell-time' }, skillStateLabel(skill))),
            h('div', { className: 'dwx-cell-sub' },
              h('span', { className: 'dwx-cell-preview' }, String(skill.description || skill.path || '—')))))))
        }
        if (state.tab === 'automation') {
          if (state.automationPhase === 'error' && state.automation.length === 0) {
            return h('div', { className: 'dwx-empty' },
              Icons.clock(),
              h('div', null, '自动化任务读取失败'),
              h('button', {
                type: 'button',
                className: 'dwx-empty-btn',
                onClick: () => { void loadAutomation(store) },
              }, '重试'))
          }
          if (state.automationPhase === 'loading' && state.automation.length === 0) {
            return h('div', { className: 'dwx-empty' }, Icons.clock(), h('div', null, '正在读取自动化任务…'))
          }
          if (state.automation.length === 0) {
            return h('div', { className: 'dwx-empty' },
              Icons.clock(),
              h('div', null, '还没有自动化任务'),
              h('button', {
                type: 'button',
                className: 'dwx-empty-btn',
                onClick: () => props.openPanel('automation'),
              }, '打开自动化面板'))
          }
          return h('div', { className: 'dwx-group' }, state.automation.map(entry => h('button', {
            key: entry.id,
            type: 'button',
            className: 'dwx-cell',
            onClick: () => openAutomationTask(entry),
          },
          h('div', {
            className: 'dwx-avatar',
            style: { background: entry.status === 'active' ? '#07c160' : '#9aa0a6' },
          }, Icons.clock()),
          h('div', { className: 'dwx-cell-main' },
            h('div', { className: 'dwx-cell-top' },
              h('span', { className: 'dwx-cell-title' }, entry.title || '未命名任务'),
              h('span', { className: 'dwx-cell-time' },
                entry.status === 'active' ? (nextRunLabel(entry.scheduledAt) || '已启用') : '已停用')),
            h('div', { className: 'dwx-cell-sub' },
              h('span', { className: 'dwx-cell-preview' }, scheduleFrequency(entry)))))))
        }
        return h(React.Fragment, null,
          h('div', { className: 'dwx-me-head' },
            h('div', { className: 'dwx-me-avatar' }, FishLogo()),
            h('div', null,
              h('div', { className: 'dwx-me-name' }, 'DSH 助手'),
              h('div', { className: 'dwx-me-sub' }, '本地构建 · DSH 移动界面'))),
          h('div', { className: 'dwx-group' },
            entryRow('全部设置', '模型、外观、账户与插件设置', Icons.settings, () => props.openPanel('settings')),
            entryRow('插件', '已安装插件与运行状态', Icons.plug, () => props.openPanel('plugins')),
            entryRow('自动化任务', '定时提醒与后台作业', Icons.clock, () => props.openPanel('automation'))),
          h('div', { className: 'dwx-group' },
            entryRow('桌面模式', '切换回 DSH 桌面布局', Icons.desktop, () => store.set({ desktop: true })),
            entryRow('关于', 'DSH 移动界面 · 手机版', Icons.info, () => {
              toast('DSH 移动界面 · v' + VERSION)
            })),
          h('div', { className: 'dwx-me-foot' },
            'DSH 手机端 · 移动界面',
            h('br'),
            '仅手机屏幕生效，桌面端保持原样'))
      }

      /**
       * One settings-style entry row.
       * @param {string} title - label.
       * @param {string} hint - secondary line.
       * @param {Function} icon - icon factory.
       * @param {Function} onClick - handler.
       * @returns {object} React element.
       */
      function entryRow (title, hint, icon, onClick) {
        return h('button', { type: 'button', className: 'dwx-cell', onClick },
          h('div', { className: 'dwx-avatar', style: { background: avatarColor(title) } }, icon()),
          h('div', { className: 'dwx-cell-main' },
            h('div', { className: 'dwx-cell-top' }, h('span', { className: 'dwx-cell-title' }, title)),
            h('div', { className: 'dwx-cell-sub' }, h('span', { className: 'dwx-cell-preview' }, hint))),
          h('span', { className: 'dwx-cell-arrow' }, Icons.chevron()))
      }

    }

    /* ------------------------------------------------------------ plugin body */

    /**
     * Find a host button by one of its accessible labels.
     * @param {string[]} labels - candidate labels (any locale).
     * @returns {HTMLElement | null} matching button.
     */
    function findButton (labels) {
      const wanted = labels.map(label => label.toLowerCase())
      const buttons = document.querySelectorAll('button, [role="button"]')
      for (const button of buttons) {
        // Never match our own shell: the 「设置 / 插件」 rows and tabs carry the
        // same words as the desktop entries and would swallow every click.
        if (button.closest('.dwx-app, .dwx-panel-return, .dwx-dialog') !== null) continue
        const label = (button.getAttribute('aria-label') || button.getAttribute('title') || '').toLowerCase()
        const text = (button.textContent || '').trim().toLowerCase()
        if (wanted.some(candidate => label === candidate || text === candidate)) return button
      }
      return null
    }

    /**
     * Open the real DSH Settings dialog on a phone.
     *
     * The desktop entry is the account menu at the bottom of the sidebar. On the
     * mobile breakpoint that menu is rendered outside the viewport (or hidden),
     * so a DOM click can never reach it and `findButton` finds nothing. Ask the
     * account-menu React fiber for the shell's `openSettings` prop instead: it
     * works whether or not the trigger is visible, and the dialog it mounts is
     * the same one the desktop opens.
     * @returns {boolean} whether an open call was issued.
     */
    function openSettingsDialog () {
      const triggers = Array.from(document.querySelectorAll('button[aria-label]'))
        .filter(button => /^(账号菜单|account menu)$/iu.test((button.getAttribute('aria-label') || '').trim()))
      // The shell's openSettings prop is the one entry that works whether the
      // trigger is visible (desktop) or clipped (phone): call it through the
      // trigger fiber first.
      for (const trigger of triggers) {
        const key = Object.keys(trigger).find(name => name.startsWith('__reactFiber$'))
        let fiber = key === undefined ? null : trigger[key]
        let guard = 0
        while (fiber !== null && fiber !== undefined && guard < 100) {
          const props = fiber.memoizedProps
          if (props !== null && typeof props === 'object' && typeof props.openSettings === 'function') {
            try {
              props.openSettings()
              return true
            } catch (error) {
              return false
            }
          }
          fiber = fiber.return
          guard += 1
        }
      }
      // Fallback for shells without that prop: use a visible trigger's menu.
      for (const trigger of triggers) {
        const rect = trigger.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) continue
        trigger.click()
        const item = Array.from(document.querySelectorAll('[role="menuitem"]'))
          .find(node => /^(设置|settings)$/iu.test((node.textContent || '').trim()))
        if (item !== undefined) { item.click(); return true }
        trigger.click()
      }
      return false
    }

    /**
     * Open a session through the Workspace navigation service, falling back to
     * clicking the real sidebar row when the service is unavailable.
     * @param {object} ctx - plugin context.
     * @param {string} sessionId - session to open.
     * @returns {void}
     */
    function openSession (ctx, sessionId) {
      try {
        const navigation = ctx.get('uiWorkspace')
        if (navigation && typeof navigation.openSession === 'function') {
          navigation.openSession(sessionId)
          return
        }
      } catch (error) { /* fall through to DOM navigation */ }
      const row = document.querySelector('[data-row-key="session:' + sessionId + '"]')
      if (row !== null) {
        row.click()
        return
      }
      const opener = findButton(['open sidebar', '打开侧边栏'])
      if (opener !== null) opener.click()
      window.setTimeout(() => {
        const late = document.querySelector('[data-row-key="session:' + sessionId + '"]')
        if (late !== null) late.click()
      }, 700)
    }

    /**
     * Create a Session in a workspace and open it.
     * @param {object} ctx - plugin context.
     * @param {string | undefined} workspaceId - target workspace.
     * @returns {Promise<string | null>} created session id when known.
     */
    async function createSession (ctx, workspaceId, cwd) {
      let sessions
      let navigation
      try { sessions = ctx.get('sessions') } catch (error) { sessions = undefined }
      try { navigation = ctx.get('uiWorkspace') } catch (error) { navigation = undefined }
      if (sessions && typeof sessions.create === 'function') {
        const options = workspaceId !== undefined
          ? { workspaceId }
          : (typeof cwd === 'string' && cwd !== '' ? { cwd } : undefined)
        const id = await sessions.create(options)
        if (navigation && typeof navigation.openSession === 'function') navigation.openSession(id)
        else openSession(ctx, id)
        return id
      }
      if (navigation && typeof navigation.startSession === 'function') {
        navigation.startSession(workspaceId)
        return null
      }
      const newButton = findButton(['new session', '新会话'])
      if (newButton !== null) newButton.click()
      return null
    }

    /**
     * Click one of the conversation's own tabs (对话 / 轨迹) while its header
     * is hidden behind the mobile chrome.
     * @param {string} label - tab text to activate.
     * @returns {boolean} whether a matching tab was found.
     */
    function clickConversationTab (label) {
      const header = document.querySelector('[data-dwx-conv-header]')
      // 1) A view tab rendered inline (wide screens / older builds).
      const nodes = header === null ? [] : Array.from(header.querySelectorAll('button'))
      for (const node of nodes) {
        if ((node.textContent || '').trim() === label) {
          node.click()
          return true
        }
      }
      for (const tab of document.querySelectorAll('[role="tab"]')) {
        if ((tab.textContent || '').trim() === label) {
          tab.click()
          return true
        }
      }
      // 2) Narrow containers collapse the extra views into 「更多会话视图」, so
      // 轨迹 lives in that menu. The trigger is clipped by our chat header, so
      // open the menu through its own onClick and pick the matching item the
      // same way (synthetic DOM clicks inside the portalled list do not select;
      // showing the native header first would re-render the list mid-pick).
      const viewsMore = header === null
        ? null
        : (header.querySelector('[aria-label="更多会话视图"]') ?? header.querySelector('[class*="viewsMore"]'))
      if (viewsMore === null) return false
      const key = Object.keys(viewsMore).find(name => name.startsWith('__reactProps$'))
      const props = key === undefined ? null : viewsMore[key]
      /** Menu items only react to their own handlers here (a synthetic DOM click
       *  lands inside the portalled list without selecting), so invoke onClick. */
      const pickItem = (node) => {
        const itemKey = Object.keys(node).find(name => name.startsWith('__reactProps$'))
        const itemProps = itemKey === undefined ? null : node[itemKey]
        if (itemProps !== null && typeof itemProps.onClick === 'function') {
          try {
            itemProps.onClick({
              preventDefault () {},
              stopPropagation () {},
              currentTarget: node,
              target: node,
              nativeEvent: new MouseEvent('click'),
            })
            return
          } catch (error) { /* fall through to a DOM click */ }
        }
        node.click()
      }
      const openMenu = () => {
        if (props !== null && typeof props.onClick === 'function') {
          try {
            props.onClick({ preventDefault () {}, stopPropagation () {}, currentTarget: viewsMore, target: viewsMore })
            return
          } catch (error) { /* fall through to a DOM click */ }
        }
        viewsMore.click()
      }
      openMenu()
      let attempts = 0
      const timer = window.setInterval(() => {
        attempts += 1
        const item = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] button, [role="menuitem"]'))
          .find(node => {
            const text = (node.textContent || '').trim()
            return text === label || text.startsWith(label)
          })
        if (item !== undefined) {
          pickItem(item)
          window.clearInterval(timer)
          return
        }
        if (attempts > 25) window.clearInterval(timer)
      }, 80)
      return true
    }

    /**
     * Dismiss the on-screen keyboard right after the user sends or stops a
     * message, like WeChat does: the composer keeps PC behavior, only focus is
     * dropped once the send click or Enter submit has been handled.
     * @returns {() => void} disposer that removes the document listeners.
     */
    function installComposerDismissal () {
      const blurSoon = (delay) => {
        window.setTimeout(() => {
          const active = document.activeElement
          if (active !== null && typeof active.blur === 'function') active.blur()
        }, delay)
      }
      const onClick = (event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const button = target.closest('button')
        if (button === null || button.closest('[data-dwx-composer]') === null) return
        if (!String(button.className).includes('_primary')) return
        blurSoon(60)
        blurSoon(320)
      }
      const onKeyDown = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
        const target = event.target
        if (!(target instanceof Element) || target.getAttribute('data-composer-input') === null) return
        blurSoon(60)
      }
      document.addEventListener('click', onClick, true)
      document.addEventListener('keydown', onKeyDown, true)
      return () => {
        document.removeEventListener('click', onClick, true)
        document.removeEventListener('keydown', onKeyDown, true)
      }
    }

    /**
     * Click a host surface hidden behind the mobile shell.
     * @param {string} panel - settings | plugins | automation | usage.
     * @returns {void}
     */
    function openPanel (panel, show) {
      if (panel === 'usage') {
        const launcher = document.querySelector('.dsu-launcher')
        if (launcher !== null) launcher.click()
        return
      }
      if (panel === 'settings') {
        // The Settings dialog is a body portal that covers the shell, so the
        // phone stays on its own tab underneath and simply gets the real modal.
        if (!openSettingsDialog()) {
          const direct = findButton(['settings', '设置'])
          if (direct !== null) direct.click()
        }
        ensureSettingsTagged()
        return
      }
      const labels = panel === 'plugins'
        ? ['plugins', '插件']
        : ['automation tasks', '自动化任务']
      const button = findButton(labels)
      if (button !== null) button.click()
      ensureSettingsTagged()
      if (typeof show === 'function') show(panel)
    }

    /**
     * Tag the Settings dialog for the phone reflow as soon as it mounts, and
     * retry briefly: decoration alone can lag behind a slow first paint, which
     * used to leave the desktop two-column modal on a phone.
     * @returns {void}
     */
    function ensureSettingsTagged () {
      const tag = () => {
        let tagged = false
        for (const dialog of document.querySelectorAll('[role="dialog"]')) {
          if (dialog.querySelector('[class*="navList"]') === null) continue
          dialog.dataset.dwxSettings = ''
          tagged = true
        }
        return tagged
      }
      if (tag()) return
      let attempts = 0
      const timer = window.setInterval(() => {
        attempts += 1
        if (tag() || attempts >= 25) window.clearInterval(timer)
      }, 80)
    }

    /**
     * Open Settings and select the skills-manager page, so the 「我」 tab can
     * link straight to 技能 instead of making the user find it in the nav.
     * @returns {void}
     */
    function openSkillsPanel (action) {
      const select = () => {
        // Other plugins keep hidden dialogs mounted (e.g. the usage panel), so
        // prefer our tagged Settings dialog and only fall back to a visible one.
        const dialog = document.querySelector('[data-dwx-settings]')
          ?? Array.from(document.querySelectorAll('[role="dialog"]'))
            .find(candidate => candidate.getBoundingClientRect().width > 0)
          ?? null
        if (dialog === null) return false
        // Make sure the phone reflow applies even if this runs before the next
        // decoration pass (no conversation may be mounted at all).
        if (dialog.querySelector('[class*="navList"]') !== null) dialog.dataset.dwxSettings = ''
        const buttons = Array.from(dialog.querySelectorAll('button'))
        const target = buttons.find(button => {
          const text = (button.textContent || '').trim()
          return text === '技能' || text === 'Skills'
        })
        if (target === undefined) return false
        if (target.getAttribute('aria-current') !== 'true') target.click()
        return true
      }
      // Optional follow-up: open the "new skill" editor, or the editor/viewer
      // of one named skill, instead of stopping at the skills list.
      const runAction = () => {
        if (!action) return true
        const dialog = document.querySelector('[data-dwx-settings]')
        if (dialog === null) return false
        const buttons = Array.from(dialog.querySelectorAll('button'))
        const back = buttons.find(button => /^(返回列表|Back to list)$/u.test((button.textContent || '').trim()))
        if (back !== undefined) { back.click(); return false }
        if (action.kind === 'new') {
          const create = buttons.find(button => /^(新建技能|New skill)$/u.test((button.textContent || '').trim()))
          if (create === undefined) return false
          create.click()
          return true
        }
        const name = String(action.name || '')
        const card = Array.from(dialog.querySelectorAll('article[data-skill]'))
          .find(element => element.getAttribute('data-skill') === name)
        if (card === undefined || card === null) return false
        const labels = action.kind === 'view' ? ['查看', 'View'] : ['编辑', 'Edit']
        const control = Array.from(card.querySelectorAll('button[aria-label]'))
          .find(button => labels.includes((button.getAttribute('aria-label') || '').trim()))
        if (control === undefined) return false
        control.click()
        return true
      }
      if (select()) {
        if (runAction()) return
      } else {
        openPanel('settings')
      }
      let attempts = 0
      const timer = window.setInterval(() => {
        attempts += 1
        if (attempts > 60) { window.clearInterval(timer); return }
        if (!select()) return
        if (runAction()) window.clearInterval(timer)
      }, 100)
    }

    const plugin = {
      name: 'dsh-mobile-wechat',
      inject: ['slots'],
      apply (ctx) {
        ensureStyle()
        const store = createStore()
        ctx.effect(() => installComposerDismissal(), 'dsh-mobile-wechat: dismiss keyboard after send')
        ctx.effect(() => () => {
          clearChrome()
          const style = document.getElementById(STYLE_ID)
          if (style !== null) style.remove()
        }, 'dsh-mobile-wechat: mobile chrome lifetime')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'mobile-wechat',
          inject: () => ({
            store,
            openSession: (sessionId) => openSession(ctx, sessionId),
            refreshSessions: () => {
              try {
                const sessions = ctx.get('sessions')
                if (sessions && typeof sessions.refresh === 'function') { void sessions.refresh() }
                return true
              } catch (error) {
                return false
              }
            },
            cancelNavigation: () => {
              try {
                const layout = ctx.get('layout')
                if (layout && typeof layout.beginNavigation === 'function') layout.beginNavigation()
              } catch (error) { /* service absent in some compositions */ }
            },
            startNewSession: () => {
              try {
                const navigation = ctx.get('uiWorkspace')
                if (navigation && typeof navigation.startSession === 'function') {
                  navigation.startSession()
                  return true
                }
              } catch (error) {
                return false
              }
              return false
            },
            createSession: (workspaceId, cwd) => createSession(ctx, workspaceId, cwd),
            openPanel: (panel) => openPanel(panel, (kind) => store.set({
              view: 'panel',
              panelKind: kind,
              panelReturnTab: store.get().tab,
              sheet: null,
            })),
            openUsage: () => openPanel('usage'),
            openSkills: (action) => openSkillsPanel(action),
            showTrajectory: () => clickConversationTab('轨迹'),
            showConversation: () => clickConversationTab('对话'),
          }),
        }, MobileWechat))
      },
    }

    exports.name = plugin.name
    exports.inject = plugin.inject
    exports.apply = plugin.apply
    return module.exports
  },
})
