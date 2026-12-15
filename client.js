window.__ModuleLoader__.load({
  id: '@gurp-s/dsh-wsc',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'wsc'
    const ENTRY = 'wsc-config'

    const DICT = {
      en: {
        nav: 'Context compaction',
        title: 'Context compaction',
        intro: 'WSC replaces the shipped summarizer inside the active agent preset. Changes apply immediately. The defaults are already tuned; most people never need to touch this.',
        mode: 'Mode',
        modeDesc: 'Shadow mode only measures, never compacts',
        modeActive: 'Active',
        modeShadow: 'Shadow (measure only)',
        modeOff: 'Off',
        warn: 'Warning threshold (%)',
        warnDesc: 'At this point the model is asked to compact at a natural break',
        force: 'Forced threshold (%)',
        forceDesc: 'At this point compaction happens immediately, no more waiting',
        effort: 'Compression model thinking level',
        effortDesc: 'The biggest cost lever. Choosing Off may invalidate the cache on some models',
        effortInherit: 'Inherit session',
        effortOff: 'Off',
        effortLow: 'Low',
        effortMedium: 'Medium',
        effortHigh: 'High',
        advanced: 'Advanced settings',
        effectiveWindow: 'Working window (tokens)',
        effectiveWindowDesc: '0 = model window; only smaller-window models need this changed',
        verify: 'Entry verification',
        verifyLiteral: 'Literal anchors (default)',
        verifyCite: 'Citation only',
        verifyQuote: 'Verbatim quote',
        verifyHint: 'Literal anchors (default): numbers, paths and identifiers in an entry must appear in the cited message, otherwise the entry is rejected. Blocks fabricated values at moderate cost. Citation only: only checks that the cited message exists; cheapest, but fabricated values may slip in. Verbatim quote: the model must supply exact supporting text and the engine checks it word for word; most trustworthy, but more output and more expensive.',
        unavailable: 'This profile does not serve the WSC configuration.',
        saved: 'Saved',
        failed: 'Not saved',
        statusRunning: 'WSC compacting',
        statusPrepared: 'WSC finalizing',
        statusDone: 'WSC compacted',
        statusDeclined: 'WSC skipped (history kept)',
        statusCancelled: 'WSC cancelled (history kept)',
        statusSeg: 'seg',
        statusEntries: 'entries',
        statusRetry: 'retry',
        statusWaiting: 'waiting for the model',
        feedback: 'Something off, or an idea? ',
        feedbackLink: 'Tell me on GitHub',
      },
      zh: {
        nav: '上下文压缩',
        title: '上下文压缩',
        intro: 'WSC 替换当前 preset 的摘要器，修改即时生效。默认已经调好，一般不用动。',
        mode: '模式',
        modeDesc: '影子模式只测量不压缩',
        modeActive: '启用',
        modeShadow: '影子（只测量）',
        modeOff: '关闭',
        warn: '提醒阈值（%）',
        warnDesc: '到这里提醒模型找自然断点压缩',
        force: '强制阈值（%）',
        forceDesc: '到这里不再等，直接压缩',
        effort: '压缩模型思考档位',
        effortDesc: '成本最大杠杆；选「关闭」在部分模型上可能让缓存失效',
        effortInherit: '继承会话',
        effortOff: '关闭',
        effortLow: '低',
        effortMedium: '中',
        effortHigh: '高',
        advanced: '高级设置',
        effectiveWindow: '有效窗口（token）',
        effectiveWindowDesc: '0 = 模型窗口；小窗口模型才需要改',
        verify: '条目校验',
        verifyLiteral: '字面锚点（默认）',
        verifyCite: '仅校验引用',
        verifyQuote: '逐字引文',
        verifyHint: '字面锚点（默认）：条目里的数字、路径、标识符必须出现在被引用的消息里，否则丢弃；挡得住编造值，成本适中。仅校验引用：只要求引用存在，最便宜，但编造值可能混进来。逐字引文：模型必须给出原文，引擎逐字核对，最可信，但输出更多、更贵。',
        unavailable: '当前 profile 没有提供 WSC 配置。',
        saved: '已保存',
        failed: '未保存',
        statusRunning: 'WSC 压缩中',
        statusPrepared: 'WSC 收尾中',
        statusDone: 'WSC 压缩完成',
        statusDeclined: 'WSC 未执行（历史保留）',
        statusCancelled: 'WSC 已取消（历史保留）',
        statusSeg: '段',
        statusEntries: '条',
        statusRetry: '重试',
        statusWaiting: '等待模型返回',
        feedback: '用得不顺手或有想法？',
        feedbackLink: '到 GitHub 反馈',
      },
    }

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

    const readSnapshot = (form) => {
      try {
        return form === undefined ? undefined : form.getSnapshot()
      } catch {
        return undefined
      }
    }

    const styles = {
      page: { padding: '8px 0 24px', display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 640 },
      title: { color: 'var(--dsw-alias-label-primary)', fontSize: 16, fontWeight: 500, margin: '0 0 4px' },
      intro: { color: 'var(--dsw-alias-label-secondary)', fontSize: 13, lineHeight: '20px', margin: '0 0 12px' },
      row: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        padding: '10px 0',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.18))',
      },
      label: { color: 'var(--dsw-alias-label-primary)', fontSize: 14 },
      desc: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, marginTop: 2 },
      details: { marginTop: 14 },
      summary: {
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        fontWeight: 600,
        cursor: 'pointer',
        padding: '6px 0',
      },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, lineHeight: '18px', marginTop: 12 },
      control: {
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
        borderRadius: 6,
        padding: '4px 8px',
        fontSize: 13,
        minWidth: 160,
      },
      number: {
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
        borderRadius: 6,
        padding: '4px 8px',
        fontSize: 13,
        width: 96,
        textAlign: 'right',
      },
    }

    function Row({ label, desc, children }) {
      return h('div', { style: styles.row },
        h('span', null,
          h('span', { style: styles.label }, label),
          desc === undefined ? null : h('div', { style: styles.desc }, desc)),
        children)
    }

    function Page(props) {
      const form = props.form
      const t = props.t
      const [snapshot, setSnapshot] = React.useState(() => readSnapshot(form))
      const [status, setStatus] = React.useState('')

      React.useEffect(() => {
        if (form === undefined || typeof form.subscribe !== 'function') return undefined
        return form.subscribe(() => setSnapshot(readSnapshot(form)))
      }, [form])

      if (snapshot === undefined || snapshot.value === undefined) {
        return h('div', { style: styles.page }, h('div', { style: styles.intro }, t('unavailable')))
      }

      const value = snapshot.value
      const write = (key, next) => {
        if (form === undefined || typeof form.mutate !== 'function') return
        setStatus('')
        Promise.resolve(form.mutate([{ op: 'set', path: [key], value: next }]))
          .then(() => setStatus('saved'))
          .catch(() => setStatus('failed'))
      }

      const mode = h(
        'select',
        { style: styles.control, value: value.mode ?? 'active', onChange: (event) => write('mode', event.target.value) },
        h('option', { value: 'active' }, t('modeActive')),
        h('option', { value: 'shadow' }, t('modeShadow')),
        h('option', { value: 'off' }, t('modeOff')),
      )

      const verification = h(
        'select',
        {
          style: styles.control,
          value: value.nosigVerification ?? 'literal',
          onChange: (event) => write('nosigVerification', event.target.value),
        },
        h('option', { value: 'literal' }, t('verifyLiteral')),
        h('option', { value: 'cite' }, t('verifyCite')),
        h('option', { value: 'quote' }, t('verifyQuote')),
      )

      const number = (key, min, max, step = 0.01, disabled = false) =>
        h('input', {
          style: styles.number,
          type: 'number',
          min,
          max,
          step,
          disabled,
          defaultValue: value[key],
          onBlur: (event) => {
            const parsed = Number(event.target.value)
            if (Number.isFinite(parsed)) write(key, clamp(parsed, min, max))
          },
        })

      const percent = (key, fallback, min = 0, max = 100) =>
        h('input', {
          style: styles.number,
          type: 'number',
          min,
          max,
          step: 1,
          defaultValue: Math.round((value[key] ?? fallback) * 100),
          onBlur: (event) => {
            const parsed = Number(event.target.value)
            if (Number.isFinite(parsed)) write(key, clamp(parsed, min, max) / 100)
          },
        })

      const effort = h(
        'select',
        {
          style: styles.control,
          value: value.nosigReasoningEffort ?? '',
          onChange: (event) => write('nosigReasoningEffort', event.target.value),
        },
        h('option', { value: '' }, t('effortInherit')),
        h('option', { value: 'off' }, t('effortOff')),
        h('option', { value: 'low' }, t('effortLow')),
        h('option', { value: 'medium' }, t('effortMedium')),
        h('option', { value: 'high' }, t('effortHigh')),
      )

      return h(
        'div',
        { style: styles.page },
        h('h2', { style: styles.title }, t('title')),
        h('p', { style: styles.intro }, t('intro')),
        h(Row, { label: t('mode'), desc: t('modeDesc') }, mode),
        h(Row, { label: t('warn'), desc: t('warnDesc') }, percent('warnRatio', 0.8, 50, 95)),
        h(Row, { label: t('force'), desc: t('forceDesc') }, percent('forceRatio', 0.85, 50, 99)),
        h(Row, { label: t('effort'), desc: t('effortDesc') }, effort),
        h('details', { style: styles.details },
          h('summary', { style: styles.summary }, t('advanced')),
          h(Row, { label: t('effectiveWindow'), desc: t('effectiveWindowDesc') },
            number('effectiveWindowTokens', 0, 1000000, 1000)),
          h(Row, { label: t('verify') }, verification),
          h('p', { style: styles.hint }, t('verifyHint'))),
        status === '' ? null : h('p', { style: styles.hint }, t(status)),
        h('p', { style: styles.hint }, t('feedback'),
          h('a', { href: 'https://github.com/Gurp-S/dsh-wsc/issues', target: '_blank', rel: 'noreferrer', style: { color: 'inherit' } }, t('feedbackLink'))),
      )
    }

    const STATUS_URL = '/plugins/dsh-wsc/status'
    const STATUS_POLL_MS = 1500
    const STATUS_POLL_IDLE_MS = 10 * 1000
    const STATUS_POLL_HIDDEN_MS = 30 * 1000
    const STATUS_HOLD_MS = 12 * 1000
    const STATUS_FETCH_TIMEOUT_MS = 5 * 1000
    const STATUS_FAIL_LIMIT = 3
    // A segment call can legitimately take a minute; only past this point does
    // the line say the model has not answered yet.
    const STATUS_STALL_MS = 90 * 1000
    const statusStyles = {
      // Same width and centering as the goal bar and the todo panel, so the
      // left edge lines up with the composer column instead of the window.
      wrap: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 4,
        boxSizing: 'border-box',
        width: 'calc(100% - 2 * var(--dsh-composer-side-clearance, 16px)'
          + ' - 4 * var(--dsh-composer-dock-inset, 8px))',
        maxWidth: 'calc(var(--dsh-composer-card-max-width, 952px)'
          + ' - 4 * var(--dsh-composer-dock-inset, 8px))',
        margin: '0 auto',
      },
      bar: {
        display: 'flex',
        flexDirection: 'column',
        alignSelf: 'flex-start',
        boxSizing: 'border-box',
        maxWidth: '100%',
        padding: '2px 10px 4px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '18px',
        textAlign: 'left',
        overflow: 'hidden',
      },
      row: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
      dot: { width: 6, height: 6, borderRadius: '50%', flex: 'none' },
      text: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      track: {
        position: 'relative',
        height: 2,
        marginTop: 2,
        borderRadius: 1,
        overflow: 'hidden',
        background: 'rgba(128,128,128,0.25)',
      },
      fill: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        borderRadius: 1,
        transition: 'width 300ms ease-out',
      },
      sweep: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: '35%',
        opacity: 0.5,
        animation: 'wsc-status-sweep 0.9s linear infinite',
      },
    }

    const formatTokens = (value) => {
      if (!Number.isFinite(value) || value < 0) return undefined
      if (value < 1000) return String(Math.round(value))
      const thousands = value / 1000
      return `${thousands >= 100 ? thousands.toFixed(0) : thousands.toFixed(1)}k`
    }

    function StatusLine(props) {
      const sessionId = props.sessionId
      const t = props.t
      const [status, setStatus] = React.useState(null)
      const [now, setNow] = React.useState(() => Date.now())
      const live = status?.phase === 'running' || status?.phase === 'prepared'

      // Tick while anything is shown: live seconds move, and a terminal
      // strip must still disappear after its hold even though polls stop
      // mattering once the phase is final (now would otherwise freeze).
      const hasStatus = status !== null
      React.useEffect(() => {
        if (!hasStatus) return undefined
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [hasStatus])

      React.useEffect(() => {
        // Never carry the previous session's strip into a new session.
        setStatus(null)
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        let stopped = false
        let timer
        let phase = null
        let failures = 0
        let controller = null
        const load = async () => {
          controller = typeof AbortController !== 'undefined' ? new AbortController() : null
          const timeout = controller === null
            ? undefined
            : setTimeout(() => controller.abort(), STATUS_FETCH_TIMEOUT_MS)
          try {
            const response = await fetch(
              `${STATUS_URL}?sessionId=${encodeURIComponent(sessionId)}`,
              { cache: 'no-store', signal: controller?.signal },
            )
            if (!response.ok) throw new Error(`status ${response.status}`)
            const body = await response.json()
            if (stopped) return
            failures = 0
            phase = body?.status?.phase ?? null
            setStatus(body?.status ?? null)
            setNow(Date.now())
          } catch {
            if (stopped) return
            failures += 1
            phase = null
            // Repeated failure (route gone, host down): hide the strip
            // instead of showing a frozen phase, and back off below.
            if (failures >= STATUS_FAIL_LIMIT) setStatus(null)
          } finally {
            clearTimeout(timeout)
            controller = null
          }
        }
        const schedule = () => {
          if (stopped) return
          // Fast only while a compaction is live; an idle or hidden page
          // does not need a request every 1.5s forever.
          const delay = failures >= STATUS_FAIL_LIMIT
            ? STATUS_POLL_HIDDEN_MS
            : typeof document !== 'undefined' && document.hidden
              ? STATUS_POLL_HIDDEN_MS
              : phase === 'running' || phase === 'prepared'
                ? STATUS_POLL_MS
                : STATUS_POLL_IDLE_MS
          timer = setTimeout(loop, delay)
        }
        const loop = async () => {
          await load()
          schedule()
        }
        const onVisible = () => {
          if (stopped || document.hidden) return
          // Returning to the tab refreshes at once instead of waiting out
          // the hidden-page poll interval with a stale strip.
          clearTimeout(timer)
          controller?.abort()
          setNow(Date.now())
          loop()
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('visibilitychange', onVisible)
        }
        loop()
        return () => {
          stopped = true
          clearTimeout(timer)
          controller?.abort()
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('visibilitychange', onVisible)
          }
        }
      }, [sessionId])

      if (status === null || status.sessionId !== sessionId) return null
      const labels = {
        running: t('statusRunning'),
        prepared: t('statusPrepared'),
        done: t('statusDone'),
        declined: t('statusDeclined'),
        cancelled: t('statusCancelled'),
      }
      if (!Object.prototype.hasOwnProperty.call(labels, status.phase)) return null
      const label = labels[status.phase]
      const at = Date.parse(status.at ?? '')
      // A corrupt timestamp cannot prove freshness: treat as expired.
      if (!Number.isFinite(at)) return null
      const age = Math.max(0, now - at)
      if (!live && age > STATUS_HOLD_MS) return null
      // A live phase never vanishes just for being old; past the stall
      // point it says it is waiting for the model instead.

      const stalled = live && age > STATUS_STALL_MS
      const startedAt = Date.parse(status.startedAt ?? '')
      const elapsedSeconds = live && Number.isFinite(startedAt)
        ? Math.floor(Math.max(0, now - startedAt) / 1000)
        : undefined
      const from = formatTokens(status.fromTokens)
      const to = formatTokens(status.toTokens)
      const total = Number.isInteger(status.segmentsTotal) && status.segmentsTotal > 0
        ? status.segmentsTotal
        : 0
      const done = total > 0 && Number.isInteger(status.segmentsDone)
        ? Math.min(total, Math.max(0, status.segmentsDone))
        : 0
      const percent = status.phase === 'prepared' || status.phase === 'done'
        ? 100
        : total > 0
          ? Math.min(100, Math.max(0, Math.round((done / total) * 100)))
          : 0

      const parts = [label]
      if (status.phase === 'running' && from !== undefined) parts.push(`${from} → …`)
      else if ((status.phase === 'prepared' || status.phase === 'done')
          && from !== undefined && to !== undefined) {
        parts.push(`${from} → ${to}`)
        if (status.phase === 'done'
            && status.fromTokens > 0 && status.toTokens < status.fromTokens) {
          parts.push(`-${Math.round((1 - status.toTokens / status.fromTokens) * 100)}%`)
        }
      }
      if (live && total > 0) parts.push(`${t('statusSeg')} ${done}/${total}`)
      if (live && Number.isInteger(status.retried) && status.retried > 0) {
        parts.push(`${t('statusRetry')} ${status.retried}`)
      }
      if (elapsedSeconds !== undefined) parts.push(`${elapsedSeconds}s`)
      if (stalled) parts.push(t('statusWaiting'))
      if (status.phase === 'done'
          && Number.isInteger(status.accepted) && status.accepted > 0) {
        parts.push(`${status.accepted} ${t('statusEntries')}`)
      }
      if (!live && status.phase !== 'done'
          && typeof status.message === 'string' && status.message !== '') {
        parts.push(status.message.length > 60 ? `${status.message.slice(0, 60)}…` : status.message)
      }

      const dotColor = live ? '#d9822b' : (status.phase === 'done' ? '#2f9e5f' : '#9a9a9a')
      const track = live || status.phase === 'done'
        ? h('div', { style: statusStyles.track },
            h('div', {
              style: {
                ...statusStyles.fill,
                width: `${percent}%`,
                background: dotColor,
              },
            }),
            live
              ? h('div', {
                  style: {
                    ...statusStyles.sweep,
                    background: `linear-gradient(90deg, transparent, ${dotColor}, transparent)`,
                    animationDuration: stalled ? '1.8s' : '0.9s',
                  },
                })
              : null,
          )
        : null

      return h('div', { style: statusStyles.wrap, 'data-wsc-status': status.phase },
        h('div', {
          style: statusStyles.bar,
          title: parts.join(' · '),
          role: 'status',
          'aria-live': 'polite',
        },
          h('div', { style: statusStyles.row },
            h('span', {
              style: {
                ...statusStyles.dot,
                background: dotColor,
                ...(live ? { animation: 'wsc-status-pulse 1.2s ease-in-out infinite' } : {}),
              },
            }),
            h('span', { style: statusStyles.text }, parts.join(' · ')),
          ),
          track))
    }

    // The package is loaded through both its bundle entry and its engine
    // insert; each instance runs this client, which rendered the status line
    // and the settings page twice. One process registers once.
    const REGISTERED = '__dshWscClientRegistered'

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        if (typeof window !== 'undefined') {
          if (window[REGISTERED] === true) return
          window[REGISTERED] = true
        }
        ctx.effect(() => ctx.locale.register(NS, DICT), 'wsc: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'wsc',
              order: 25,
              label: () => t('nav'),
              locale: NS,
              inject: () => {
                let form
                try {
                  form = ctx.configForms.get(ENTRY)
                } catch {
                  form = undefined
                }
                return { form, t }
              },
            },
            Page,
          ),
        )

        // One line above the composer: compaction is a long pause, and without
        // a visible phase it looks like the model stopped responding. The dock
        // orders entries ascending; 0 puts the line on the same level as the
        // todo panel, above the goal banner (10).
        ctx.effect(() => {
          if (typeof document === 'undefined') return () => {}
          const id = 'wsc-status-keyframes'
          if (document.getElementById(id) !== null) return () => {}
          const tag = document.createElement('style')
          tag.id = id
          tag.textContent = '@keyframes wsc-status-pulse{0%,100%{opacity:.35}50%{opacity:1}}'
            + '@keyframes wsc-status-sweep{0%{transform:translateX(-110%)}'
            + '100%{transform:translateX(320%)}}'
            + '@media (prefers-reduced-motion: reduce){[data-wsc-status] *{animation:none!important;transition:none!important}}'
          document.head.appendChild(tag)
          return () => { try { tag.remove() } catch { /* already gone */ } }
        }, 'wsc: status keyframes')

        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'wsc-status',
              order: 0,
              locale: NS,
              inject: (sessionId) => ({ sessionId, t }),
            },
            StatusLine,
          ),
        )
      },
    }
  },
})
