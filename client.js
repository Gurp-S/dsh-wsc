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
        modeDesc: 'Shadow logs context pressure. Automatic compaction uses DSH rather than a WSC checkpoint; it can change context and incur model charges.',
        modeActive: 'Active',
        modeShadow: 'Shadow (log pressure)',
        modeOff: 'Off',
        warn: 'Warning threshold (%)',
        warnDesc: 'At this point the model is asked to compact at a natural break',
        force: 'Forced threshold (%)',
        forceDesc: 'At this point compaction happens immediately, no more waiting',
        effort: 'Writer / extraction reasoning',
        effortDesc: 'Requests a level; the host model decides how it is mapped. Off does not guarantee zero reasoning. If the model does not support the requested level, the compaction request can be rejected.',
        effortFallback: 'unsupported; uses Low without changing the profile',
        effortOff: 'Off',
        effortLow: 'Low (default)',
        effortHigh: 'High',
        effortMax: 'Maximum',
        advanced: 'Advanced settings',
        effectiveWindow: 'Working window (tokens)',
        effectiveWindowDesc: '0 = model window; only smaller-window models need this changed',
        verify: 'Entry verification',
        verifyLiteral: 'Source matching (default)',
        verifyCite: 'Citation only',
        verifyQuote: 'Verbatim quote',
        verifyHint: 'Source matching looks for a recognized anchor and may relocate the citation within the segment. It also checks recognized decimals and --flags, not every number, path or identifier. Citation mode checks references; quote mode checks for matching text. Neither a source match nor a quote proves a conclusion, its applicability or permission to act.',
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
        unknownValue: 'not in list',
        thresholdHint: 'Warning is above forced; saving either threshold adjusts the other so warning never exceeds forced.',
        feedback: 'Something off, or an idea? ',
        feedbackLink: 'Tell me on GitHub',
      },
      zh: {
        nav: '上下文压缩',
        title: '上下文压缩',
        intro: 'WSC 替换当前 preset 的摘要器，修改即时生效。默认已经调好，一般不用动。',
        mode: '模式',
        modeDesc: '影子模式记录上下文压力。自动压缩时用 DSH 原生摘要，不用 WSC 检查点；仍可能改写上下文并产生模型费用。',
        modeActive: '启用',
        modeShadow: '影子（记录压力）',
        modeOff: '关闭',
        warn: '提醒阈值（%）',
        warnDesc: '到这里提醒模型找自然断点压缩',
        force: '强制阈值（%）',
        forceDesc: '到这里不再等，直接压缩',
        effort: 'Writer / 提取推理档位',
        effortDesc: '这里只设置请求档位，实际映射由宿主模型决定。「关闭」不保证零推理；若模型不支持所选档位，压缩请求可能被拒绝。',
        effortFallback: '不支持，实际按低档使用；保留已存配置',
        effortOff: '关闭',
        effortLow: '低（默认）',
        effortHigh: '高',
        effortMax: '最高',
        advanced: '高级设置',
        effectiveWindow: '有效窗口（token）',
        effectiveWindowDesc: '0 = 模型窗口；小窗口模型才需要改',
        verify: '条目校验',
        verifyLiteral: '来源匹配（默认）',
        verifyCite: '仅校验引用',
        verifyQuote: '逐字引文',
        verifyHint: '来源匹配查找可识别的锚点，必要时可在段内重新定位引用。另核对可识别的小数和 --flag，不会逐一核实所有数字、路径或标识符。引用模式检查来源，逐字引文模式检查原文是否匹配。来源或引文匹配，不代表结论、适用范围或操作授权正确。',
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
        unknownValue: '不在列表中',
        thresholdHint: '提醒阈值高于强制阈值；保存任一阈值时会自动调整另一个，保证提醒不高于强制。',
        feedback: '用得不顺手或有想法？',
        feedbackLink: '到 GitHub 反馈',
      },
    }

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

    const readSnapshot = (form) => {
      try {
        const snapshot = form === undefined || form === null ? undefined : form.getSnapshot()
        return snapshot === null ? undefined : snapshot
      } catch {
        return undefined
      }
    }

    const styles = {
      page: { padding: '8px 0 24px', display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 640 },
      title: { color: 'var(--dsw-alias-label-primary, inherit)', fontSize: 16, fontWeight: 500, margin: '0 0 4px' },
      intro: { color: 'var(--dsw-alias-label-secondary, inherit)', fontSize: 13, lineHeight: '20px', margin: '0 0 12px' },
      row: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        padding: '10px 0',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.18))',
      },
      label: { color: 'var(--dsw-alias-label-primary, inherit)', fontSize: 14 },
      desc: { color: 'var(--dsw-alias-label-secondary, inherit)', fontSize: 12, marginTop: 2 },
      details: { marginTop: 14 },
      summary: {
        color: 'var(--dsw-alias-label-primary, inherit)',
        fontSize: 13,
        fontWeight: 600,
        cursor: 'pointer',
        padding: '6px 0',
      },
      hint: { color: 'var(--dsw-alias-label-secondary, inherit)', fontSize: 12, lineHeight: '18px', marginTop: 12 },
      control: {
        color: 'var(--dsw-alias-label-primary, inherit)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.12))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.3))',
        borderRadius: 6,
        padding: '4px 8px',
        fontSize: 13,
        minWidth: 160,
      },
      srOnly: {
        position: 'absolute', width: 1, height: 1, overflow: 'hidden',
        clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
      },
      number: {
        color: 'var(--dsw-alias-label-primary, inherit)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.12))',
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

    // Controlled number input: the draft follows the saved value whenever
    // it changes elsewhere, clearing the box writes nothing, and blur
    // always echoes the clamped value that was actually committed (or
    // reverts to the saved value when the write fails).
    function NumberField(props) {
      const [draft, setDraft] = React.useState(String(props.value))
      const focused = React.useRef(false)
      const draftAtFocus = React.useRef(undefined)
      React.useEffect(() => {
        if (!focused.current) setDraft(String(props.value))
      }, [props.value])
      return h('input', {
        style: styles.number,
        type: 'number',
        min: props.min,
        max: Number.isFinite(props.max) ? props.max : undefined,
        step: props.step,
        'aria-label': props.ariaLabel,
        value: draft,
        onFocus: (event) => {
          focused.current = true
          draftAtFocus.current = event.target.value
        },
        onChange: (event) => setDraft(event.target.value),
        onBlur: (event) => {
          focused.current = false
          const raw = event.target.value.trim()
          // Untouched on blur writes nothing: the displayed percent is
          // rounded (0.805 shows 81), so committing it back would drift
          // the stored ratio, and a value changed elsewhere while the
          // field was focused must not be overwritten by the stale draft.
          if (event.target.value === draftAtFocus.current) {
            setDraft(String(props.value))
            return
          }
          const parsed = raw === '' ? NaN : Number(raw)
          if (!Number.isFinite(parsed)) {
            setDraft(String(props.value))
            return
          }
          const committed = clamp(Math.round(parsed), props.min, props.max)
          setDraft(String(committed))
          if (committed === props.value) return
          Promise.resolve(props.onCommit(committed))
            .catch(() => setDraft(String(props.value)))
        },
      })
    }

    function Page(props) {
      const t = props.t
      // The form may not exist when the section first registers (profile
      // still loading); keep re-asking instead of showing "unavailable"
      // forever.
      const [form, setForm] = React.useState(props.form)
      const [snapshot, setSnapshot] = React.useState(() => readSnapshot(props.form))
      const [status, setStatus] = React.useState('')
      const statusTimer = React.useRef(undefined)
      const writeToken = React.useRef(0)

      // Follow the form the host hands us: a profile switch or a late
      // registration replaces props.form, and the page must not keep
      // reading or writing the previous profile's form.
      React.useEffect(() => {
        if (props.form !== undefined) setForm(props.form)
      }, [props.form])

      React.useEffect(() => {
        if (form !== undefined || typeof props.getForm !== 'function') return undefined
        const retry = () => {
          const found = props.getForm()
          if (found !== undefined) setForm(found)
        }
        retry()
        const timer = setInterval(retry, 2000)
        return () => clearInterval(timer)
      }, [form, props.getForm])

      React.useEffect(() => {
        setSnapshot(readSnapshot(form))
        if (form === undefined || typeof form.subscribe !== 'function') return undefined
        return form.subscribe(() => setSnapshot(readSnapshot(form)))
      }, [form])

      React.useEffect(() => () => clearTimeout(statusTimer.current), [])

      const feedback = h('p', { style: styles.hint }, t('feedback'),
        h('a', {
          href: 'https://github.com/Gurp-S/dsh-wsc/issues',
          target: '_blank',
          rel: 'noreferrer',
          style: { color: 'inherit' },
        }, t('feedbackLink')))

      if (snapshot === undefined || snapshot === null || snapshot.value === undefined || snapshot.value === null) {
        return h('div', { style: styles.page },
          h('div', { style: styles.intro }, t('unavailable')),
          feedback)
      }

      const value = snapshot.value
      const showStatus = (next) => {
        setStatus(next)
        clearTimeout(statusTimer.current)
        statusTimer.current = setTimeout(() => setStatus(''), 3000)
      }
      // Accepts one [key, value] pair or a list of them (threshold pairs
      // are written together). A synchronous throw from mutate is a
      // failed save, not a crash; the returned promise rejects so inputs
      // can revert to the saved value.
      const write = (entries) => {
        const list = Array.isArray(entries[0]) ? entries : [entries]
        if (form === undefined || typeof form.mutate !== 'function') {
          showStatus('failed')
          return Promise.reject(new Error('form unavailable'))
        }
        const token = ++writeToken.current
        setStatus('')
        let result
        try {
          result = form.mutate(list.map(([key, next]) => ({ op: 'set', path: [key], value: next })))
        } catch (error) {
          showStatus('failed')
          return Promise.reject(error)
        }
        return Promise.resolve(result).then(
          () => { if (writeToken.current === token) showStatus('saved') },
          (error) => {
            if (writeToken.current === token) showStatus('failed')
            throw error
          },
        )
      }

      // A stored value outside the option list (hand-edited profile) is
      // shown as itself instead of a blank select, so the user can see
      // what is actually configured before changing it.
      const selectField = (key, actual, options, ariaLabel, fallbackHint) => {
        const known = options.some(([optionValue]) => optionValue === actual)
        return h(
          'select',
          {
            style: styles.control,
            'aria-label': ariaLabel,
            value: actual,
            onChange: (event) => { write([key, event.target.value]).catch(() => {}) },
          },
          known ? null : h('option', { value: actual, disabled: fallbackHint !== undefined },
            `${actual} (${fallbackHint ?? t('unknownValue')})`),
          options.map(([optionValue, label]) => h('option', { value: optionValue }, label)),
        )
      }

      const mode = selectField('mode', String(value.mode ?? 'active'), [
        ['active', t('modeActive')],
        ['shadow', t('modeShadow')],
        ['off', t('modeOff')],
      ], t('mode'))

      const verification = selectField('nosigVerification', String(value.nosigVerification ?? 'literal'), [
        ['literal', t('verifyLiteral')],
        ['cite', t('verifyCite')],
        ['quote', t('verifyQuote')],
      ], t('verify'))

      // Use the extraction setting the engine consumes. Invalid stored values
      // are display-only; never migrate the separate legacy reducer option.
      const map = value.nosigMapReasoningEffort
      const mapDisplay = map === undefined ? 'low' : (typeof map === 'string' ? map : '')
      const effort = selectField('nosigMapReasoningEffort', mapDisplay, [
        ['off', t('effortOff')],
        ['low', t('effortLow')],
        ['high', t('effortHigh')],
        ['max', t('effortMax')],
      ], t('effort'), t('effortFallback'))

      const warnPercent = Math.round((value.warnRatio ?? 0.8) * 100)
      const forcePercent = Math.round((value.forceRatio ?? 0.85) * 100)
      // Warning above forced is meaningless (the engine raises forced to
      // warning); saving either threshold pulls the other along so the
      // pair the user sees is the pair that runs.
      const warnField = h(NumberField, {
        value: warnPercent, min: 50, max: 95, step: 1, ariaLabel: t('warn'),
        onCommit: (percent) => write(percent > forcePercent
          ? [['warnRatio', percent / 100], ['forceRatio', Math.min(99, percent) / 100]]
          : [['warnRatio', percent / 100]]),
      })
      const forceField = h(NumberField, {
        value: forcePercent, min: 50, max: 99, step: 1, ariaLabel: t('force'),
        onCommit: (percent) => write(percent < warnPercent
          ? [['forceRatio', percent / 100], ['warnRatio', percent / 100]]
          : [['forceRatio', percent / 100]]),
      })

      return h(
        'div',
        { style: styles.page },
        h('h2', { style: styles.title }, t('title')),
        h('p', { style: styles.intro }, t('intro')),
        h(Row, { label: t('mode'), desc: t('modeDesc') }, mode),
        h(Row, { label: t('warn'), desc: t('warnDesc') }, warnField),
        h(Row, { label: t('force'), desc: t('forceDesc') }, forceField),
        warnPercent > forcePercent
          ? h('p', { style: styles.hint }, t('thresholdHint'))
          : null,
        value.strategy === 'selection' ? null : h(Row, { label: t('effort'), desc: t('effortDesc') }, effort),
        h('details', { style: styles.details },
          h('summary', { style: styles.summary }, t('advanced')),
          h(Row, { label: t('effectiveWindow'), desc: t('effectiveWindowDesc') },
            // No upper bound: the schema is min(0) with no max, so the
            // input must not invent a cap the engine does not have.
            h(NumberField, {
              value: value.effectiveWindowTokens ?? 512000,
              min: 0, max: Infinity, step: 1000, ariaLabel: t('effectiveWindow'),
              onCommit: (tokens) => write([['effectiveWindowTokens', tokens]]),
            })),
          h(Row, { label: t('verify') }, verification),
          h('p', { style: styles.hint }, t('verifyHint'))),
        status === '' ? null : h('p', { style: styles.hint, role: 'status' }, t(status)),
        feedback,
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
    // A live strip older than this is a stuck record, not a compaction:
    // hide it instead of pulsing forever.
    const STATUS_LIVE_MAX_MS = 2 * 60 * 60 * 1000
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
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.12))',
        color: 'var(--dsw-alias-label-secondary, inherit)',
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

    const formatElapsed = (seconds) => seconds < 60
      ? `${seconds}s`
      : `${Math.floor(seconds / 60)}m ${seconds % 60}s`

    function StatusLine(props) {
      const sessionId = props.sessionId
      const t = props.t
      const [status, setStatus] = React.useState(null)
      const [now, setNow] = React.useState(() => Date.now())
      const live = status?.phase === 'running' || status?.phase === 'prepared'

      // Tick only while the strip can still change: live seconds move,
      // a terminal strip disappears after its hold, and a live record
      // past the cap hides. After that the ticker stops instead of
      // re-rendering every second forever.
      const phase = status?.phase
      const atMs = Date.parse(status?.at ?? '')
      const startedMs = Date.parse(status?.startedAt ?? '')
      React.useEffect(() => {
        if (phase === undefined || !Number.isFinite(atMs)) return undefined
        const isLive = phase === 'running' || phase === 'prepared'
        const capAt = isLive
          ? Math.min(atMs + STATUS_LIVE_MAX_MS,
              Number.isFinite(startedMs) ? startedMs + STATUS_LIVE_MAX_MS : Infinity)
          : atMs + STATUS_HOLD_MS
        setNow(Date.now())
        if (Date.now() > capAt) return undefined
        const timer = setInterval(() => setNow(Date.now()), 1000)
        const stop = setTimeout(() => {
          setNow(Date.now())
          clearInterval(timer)
        }, Math.max(0, capAt - Date.now()) + 50)
        return () => { clearInterval(timer); clearTimeout(stop) }
      }, [phase, atMs, startedMs])

      React.useEffect(() => {
        // Never carry the previous session's strip into a new session.
        setStatus(null)
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        let stopped = false
        let timer
        let phase = null
        let failures = 0
        let controller = null
        // Exactly one poll chain: a visibility refresh during an
        // in-flight load queues one extra pass instead of spawning a
        // second chain, and an intentional abort never counts as a
        // failure (only a fetch timeout does).
        let inFlight = false
        let refreshQueued = false
        const load = async () => {
          controller = typeof AbortController !== 'undefined' ? new AbortController() : null
          let timedOut = false
          const timeout = controller === null
            ? undefined
            : setTimeout(() => { timedOut = true; controller.abort() }, STATUS_FETCH_TIMEOUT_MS)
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
          } catch (error) {
            if (stopped) return
            if (!timedOut && error?.name === 'AbortError') return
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
          clearTimeout(timer)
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
          if (stopped) return
          if (inFlight) { refreshQueued = true; return }
          inFlight = true
          await load()
          inFlight = false
          if (stopped) return
          if (refreshQueued) {
            refreshQueued = false
            loop()
            return
          }
          schedule()
        }
        const onVisible = () => {
          if (stopped || document.hidden) return
          // Returning to the tab refreshes at once instead of waiting out
          // the hidden-page poll interval with a stale strip. The single
          // chain absorbs this; nothing is aborted.
          setNow(Date.now())
          if (inFlight) { refreshQueued = true; return }
          clearTimeout(timer)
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
      const startedAtMs = Date.parse(status.startedAt ?? '')
      if (live && (age > STATUS_LIVE_MAX_MS
          || (Number.isFinite(startedAtMs) && now - startedAtMs > STATUS_LIVE_MAX_MS))) return null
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
      if (elapsedSeconds !== undefined) parts.push(formatElapsed(elapsedSeconds))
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
        },
          // Screen readers hear phase changes only, not the per-second
          // text churn of the visible strip.
          h('span', { style: styles.srOnly, role: 'status', 'aria-live': 'polite' }, label),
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
                const getForm = () => {
                  try {
                    return ctx.configForms.get(ENTRY)
                  } catch {
                    return undefined
                  }
                }
                return { form: getForm(), getForm, t }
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
