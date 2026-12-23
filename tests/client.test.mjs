import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('client: registers the settings page and the one-line status dock', async () => {
  let definition
  globalThis.window = {
    __ModuleLoader__: {
      load(value) { definition = value },
    },
  }
  const React = {
    createElement() { return null },
    useState() { return [undefined, () => {}] },
    useEffect() {},
  }
  await import(`../client.js?test=${Date.now()}`)
  assert.equal(definition?.id, '@gurp-s/dsh-wsc')

  const slots = []
  const injected = []
  const ctx = {
    effect(fn) { fn() },
    locale: {
      register() {},
      bind() { return (key) => key },
    },
    configForms: { get() { return undefined } },
    slots: {
      inject(name, register) {
        injected.push(name)
        register()
      },
      register(spec) {
        slots.push(spec)
        return () => {}
      },
    },
  }
  const module = definition.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected module ${id}`)
  })
  module.apply(ctx)

  assert.deepEqual(injected.sort(), ['conversation.input.dock', 'settings.section'])
  assert.deepEqual(slots.map((slot) => slot.name).sort(), ['conversation.input.dock', 'settings.section'])
  const status = slots.find((slot) => slot.name === 'conversation.input.dock')
  assert.equal(status.id, 'wsc-status')
  assert.equal(typeof status.inject, 'function')
  // Same level as the todo panel, above the goal banner (order 10).
  assert.equal(status.order, 0)
})

test('client: the status line is a simple strip with a live progress sweep', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /wsc-status-sweep/)
  assert.doesNotMatch(source, /aria-expanded/)
  assert.doesNotMatch(source, /chevron/)
  assert.match(source, /prefers-reduced-motion/)
  assert.match(source, /statusWaiting/)
  // Review fixes: terminal strip expires on its own ticker, tab return
  // refreshes immediately, fetches time out and cancel on session switch,
  // elapsed seconds come from startedAt, and the strip is a status region.
  assert.match(source, /visibilitychange/)
  assert.match(source, /AbortController/)
  assert.match(source, /status\.startedAt/)
  assert.match(source, /role: 'status'/)
  assert.match(source, /transition:none!important/)
  assert.doesNotMatch(source, /STATUS_STALE_MS/)
  // Frontend review round: single poll chain (visibility refresh queues
  // instead of spawning, intentional aborts are not failures), terminal
  // ticker stops, live strip caps at two hours, aria-live hears only the
  // phase, elapsed rolls into minutes.
  assert.match(source, /refreshQueued/)
  assert.match(source, /AbortError/)
  assert.match(source, /STATUS_LIVE_MAX_MS/)
  assert.match(source, /formatElapsed/)
  assert.match(source, /srOnly/)
  // Settings: clearing a number writes nothing, inputs are controlled,
  // unknown enum values show as themselves, warning/forced stay ordered,
  // the form is re-asked for, and a synchronous mutate throw is caught.
  assert.match(source, /raw === ''/)
  assert.match(source, /unknownValue/)
  assert.match(source, /thresholdHint/)
  assert.match(source, /getForm/)
  assert.match(source, /aria-label/)
  // Three-review round: blur without editing writes nothing (no percent
  // drift, no overwriting external changes), a null snapshot is guarded,
  // and the page follows a replaced props.form.
  assert.match(source, /draftAtFocus/)
  assert.match(source, /snapshot === null/)
  assert.match(source, /\[props\.form\]/)
})

test('engine: inject inherits every host service the parent declares', () => {
  const source = readFileSync(new URL('../engine.js', import.meta.url), 'utf8')
  // Spreading the parent list keeps 0.2 and 0.3 (sessionProjections) both
  // loadable and follows future host additions automatically.
  assert.match(source, /static inject = \[\.\.\.BasicCompactionEngine\.inject, 'tools', 'wscConfig'\]/)
})

test('engine: recent changes and checks share the configured receipt numbering', () => {
  const source = readFileSync(new URL('../engine.js', import.meta.url), 'utf8')
  assert.match(source, /const receipts = recentReceipts\(receiptRows\)/)
  assert.match(source, /recentChanges\(receiptRows\)/)
  assert.doesNotMatch(source, /recentChanges\(mechanical\)/)
})
