import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { resolveWscSettings } from '../index.js'

// Invoke the actual bundle factory, settings slot, profile injection and Page.
// React hooks and host form are small in-memory test doubles; no model, network
// or browser. Never call write() or the resolver in lieu of firing a UI event.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const mapKey = 'nosigMapReasoningEffort', legacyKey = 'nosigReasoningEffort'
function makeForm(initial) {
  const writes = [], listeners = new Set()
  let value = { ...initial }
  return {
    writes, listeners, getSnapshot: () => ({ value }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    mutate(patch) {
      writes.push(JSON.parse(JSON.stringify(patch)))
      for (const { op, path, value: v } of patch) {
        assert.equal(op, 'set'); assert.equal(path.length, 1)
        value = { ...value, [path[0]]: v }
      }
      for (const fn of listeners) fn()
      return Promise.resolve()
    },
  }
}
function mount(initial, language = 'en') {
  let form = makeForm(initial), definition, section, dict, queued, dirty, tree, cursor
  const cells = []
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(init) {
      const i = cursor++
      if (!(i in cells)) cells[i] = typeof init === 'function' ? init() : init
      return [cells[i], v => { if (!Object.is(cells[i], v)) { cells[i] = v; dirty = true } }]
    },
    useRef(init) { const i = cursor++; return (cells[i] ??= { current: init }) },
    useEffect(fn, deps) {
      const i = cursor++, prev = cells[i]
      if (!prev || deps.some((d, j) => !Object.is(d, prev.deps[j]))) {
        queued.push(() => { prev?.cleanup?.(); cells[i] = { deps, cleanup: fn() } })
      }
    },
  }
  function render() {
    for (let i = 0; i < 8; i++) {
      cursor = 0; queued = []; dirty = false
      tree = section.component(section.spec.inject())
      for (const effect of queued) effect()
      if (!dirty) return
    }
    assert.fail('settings component did not settle')
  }
  const window = { __ModuleLoader__: { load(d) { definition = d } } }
  vm.runInNewContext(source, { window, setTimeout: () => 1, clearTimeout() {} })
  definition.factory(id => { assert.equal(id, 'react'); return react }).apply({
    effect(fn) { fn() }, locale: {
      register(ns, d) { assert.equal(ns, 'wsc'); dict = d },
      bind(ns) { assert.equal(ns, 'wsc'); return k => { assert.ok(dict[language][k], k); return dict[language][k] } },
    },
    slots: { inject(_, fn) { fn() }, register(spec, component) {
      if (spec.name === 'settings.section') { assert.equal(spec.id, 'wsc'); section = { spec, component } }
    } },
    configForms: { get(k) { assert.equal(k, 'wsc-config'); return form } },
  })
  function* nodes(n) {
    if (Array.isArray(n)) { for (const v of n) yield* nodes(v); return }
    if (!n || typeof n !== 'object') return
    yield n
    for (const child of n.children) yield* nodes(child)
  }
  const got = k => [...nodes(tree)].find(n => n.type === 'select' && n.props['aria-label'] === dict[language][k])
  render()
  return {
    get form() { return form }, get words() { return dict[language] }, got, render,
    row: k => [...nodes(tree)].find(n => n.props.label === dict[language][k]),
    options: k => [...nodes(got(k))].filter(n => n.type === 'option'),
    async choose(k, v) {
      assert.ok(this.options(k).some(n => n.props.value === v && !n.props.disabled))
      got(k).props.onChange({ target: { value: v } })
      await Promise.resolve(); render()
    },
    changeProfile(f) { form = f; render() },
    close() { for (const c of cells) c?.cleanup?.() },
  }
}
for (const lang of ['en', 'zh']) {
  test('Writer selector binds the map field and never migrates old profiles: '+lang, async () => {
    const page = mount({ [legacyKey]: 'high' }, lang)
    try {
      const { form, words } = page
      assert.equal(page.got('effort').props.value, 'low')
      assert.deepEqual(page.options('effort').map(o => o.props.value), ['off','low','high','max'])
      assert.match(words.effortLow, /default|默认/); assert.match(page.row('effort').props.desc, /host model|宿主模型/)
      assert.match(words.effortDesc, /does not guarantee zero|不保证零/); assert.match(words.effortDesc, /rejected|拒绝/)
      assert.equal(form.listeners.size, 1)
      page.render(); for (const fn of form.listeners) fn(); page.render()
      assert.deepEqual(form.writes, []); assert.equal(Object.hasOwn(form.getSnapshot().value, mapKey), false)
      await page.choose('mode', 'shadow')
      assert.deepEqual(form.writes, [[{ op: 'set', path: ['mode'], value: 'shadow' }]])
      assert.equal(Object.hasOwn(form.getSnapshot().value, mapKey), false)
      for (const value of ['high','off','low','max','low']) {
        await page.choose('effort', value)
        assert.deepEqual(form.writes.at(-1), [{ op: 'set', path: [mapKey], value }])
        const saved = form.getSnapshot().value, resolved = resolveWscSettings(saved)
        assert.equal(page.got('effort').props.value, value)
        assert.equal(resolved[mapKey], value); assert.equal(saved[legacyKey], 'high'); assert.equal(resolved[legacyKey], 'high')
      }
      assert.equal(form.writes.length, 6)
    } finally { page.close() }
  })
}
test('invalid saved map values explicitly show the fallback and survive read, unrelated save and profile reload', async () => {
  const page = mount({}), initial = page.form
  try {
    for (const raw of ['medium', '', ' high ', null, ['high']]) {
      const form = makeForm({ [mapKey]: raw, [legacyKey]: 'medium' })
      page.changeProfile(form); assert.equal(initial.listeners.size, 0)
      const option = page.options('effort').find(o => o.props.value === page.got('effort').props.value)
      assert.equal(option.props.disabled, true); assert.match(option.children[0], /unsupported; uses Low/)
      if (typeof raw === 'string' && raw) assert.ok(option.children[0].includes(raw))
      assert.equal(resolveWscSettings(form.getSnapshot().value)[mapKey], 'low')
      await page.choose('verify', 'quote'); page.render()
      assert.deepEqual(form.writes, [[{ op: 'set', path: ['nosigVerification'], value: 'quote' }]])
      assert.deepEqual(form.getSnapshot().value[mapKey], raw)
      const reopened = makeForm(form.getSnapshot().value)
      page.changeProfile(reopened); assert.equal(form.listeners.size, 0)
      assert.deepEqual(reopened.writes, []); assert.deepEqual(reopened.getSnapshot().value[mapKey], raw)
      await page.choose('effort', 'low')
      assert.equal(reopened.getSnapshot().value[legacyKey], 'medium')
      assert.deepEqual(reopened.writes, [[{ op: 'set', path: [mapKey], value: 'low' }]])
    }
  } finally { page.close() }
})
test('selection hides the unused map selector without changing either setting; profile switch binds the new form', () => {
  const page = mount({ strategy: 'selection', [mapKey]: 'high', [legacyKey]: 'off' }, 'zh')
  const prev = page.form
  try {
    assert.equal(page.got('effort'), undefined)
    const other = makeForm({ mode: 'off', [legacyKey]: 'off' })
    page.changeProfile(other)
    assert.deepEqual(prev.writes, []); assert.equal(prev.listeners.size, 0)
    assert.equal(page.got('effort').props.value, 'low')
    assert.deepEqual(other.writes, [])
  } finally { page.close() }
})
