// Tests for `claude plugin test` (Claude Code's own mod test kit).
// Run with Claude Code's own test kit: `claude plugin test ./mod` (passes on
// 2.1.295). The same behavior is exercised in Node by test/mod-harness.mjs.
import { expect, mock, test } from 'claude-code/testing'

const SID = '7a1e0b55-0c1d-4e6f-8a9b-1c2d3e4f5a6b'

function stubBasics(on: any, posts: any[], { taken = [] as string[], logs = [] as string[], registered = [] as string[], env = {} as Record<string, string>, run = null as any, fetch = null as any, messages = null as any, toasts = null as any } = {}) {
  mock.env(on, { HOME: '/home/yourname', CHECKPOINTS_MACHINE: 'laptop', ...env })
  on('fs.read', (_$: any, e: any) => ({ value: String(e.path).endsWith('token') ? 'tok\n' : '{"port":7429}' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('process.run', run || (() => ({ value: { exitCode: 0, stdout: 'main\n', stderr: '' } })))
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/work/acme' }))
  on('session.repo', () => ({ value: { root: '/work/acme', remote: null, internal: false, name: null } }))
  on('session.model', () => ({ value: 'claude-opus-5' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.messages', () => ({ value: messages || [{ role: 'user', text: 'add /health', toolUses: [] }, { role: 'assistant', text: 'Done. Wire it into the LB?', toolUses: [] }] }))
  on('command.register', (_$: any, e: any) => {
    if (taken.includes(e.name)) return { deny: '"/' + e.name + '" refused: it is the built-in /' + e.name }
    registered.push(e.name)
    return { value: undefined }
  })
  const clock = mock.clock(on)
  on('store.set', () => ({ value: undefined }))
  on('ui.toast', (_$: any, e: any) => { if (toasts) toasts.push(typeof e === 'string' ? e : (e && e.text) || ''); return { value: undefined } })
  on('ui.log', (_$: any, e: any) => { logs.push(typeof e === 'string' ? e : (e && e.text) || JSON.stringify(e)); return { value: undefined } })
  on('ui.invalidate', () => ({ value: undefined }))
  on('http.fetch', fetch || ((_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    const body = url.endsWith('/checkpoints') ? JSON.stringify({ id: 'cp_1', next: 'YOU: decide on the LB check.', createdAt: '2026-10-09T12:00:00Z' }) : '{"ok":true}'
    return { value: { status: url.endsWith('/checkpoints') ? 201 : 200, ok: true, headers: {}, text: body } }
  }))
  on('session.start', () => ({ cwd: '/work/acme' }))
  return clock
}

test('session.start posts session.opened to the daemon', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const opened = posts.find((p) => String(p.url).endsWith('/v1/events'))
  expect(JSON.parse(opened.init.body).events[0].type).toBe('session.opened')
})

test('/cp asks the model and posts the checkpoint', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts)
  on('model.complete', () => ({ value: { isAnswered: true, text: 'Doing: Adding /health.\nStopped at: Tests pass.\nNext: YOU: decide on the LB check.' } }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const answer = await $.command.run({ command: 'cp', args: 'before lunch' })
  expect(answer).toEqual({})
  const cp = posts.find((p) => String(p.url).endsWith('/checkpoints'))
  const body = JSON.parse(cp.init.body)
  expect(body.trigger).toBe('manual')
  expect(body.userNote).toBe('before lunch')
  expect(body.next).toBe('YOU: decide on the LB check.')
})

test('commands: /cp, /cp-name, /leftoff (+ /checkpoints, its old name), /cp-catchup; a taken /cp falls back to /cp-save, and the result reaches the daemon', async ($, on) => {
  const posts: any[] = []
  const logs: string[] = []
  const registered: string[] = []
  stubBasics(on, posts, { taken: ['cp'], logs, registered })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  expect(registered).toEqual(['cp-save', 'cp-name', 'leftoff', 'checkpoints', 'cp-catchup', 'cp-todo', 'cp-park', 'cp-decisions', 'cp-done', 'cp-goal', 'cp-clear'])
  expect(logs.join('\n')).toContain('using /cp-save instead of /cp')
  const health = posts.find((p) => String(p.url).endsWith('/v1/mod/health'))
  const body = JSON.parse(health.init.body)
  expect(body.commands.map((c: any) => c.name)).toEqual(['cp-save', 'cp-name', 'leftoff', 'checkpoints', 'cp-catchup', 'cp-todo', 'cp-park', 'cp-decisions', 'cp-done', 'cp-goal', 'cp-clear'])
  expect(body.commands.every((c: any) => c.ok)).toBe(true)
})

test('session.start reports where it runs: Claude Code pid + tty from one sh probe, and the terminal from env', async ($, on) => {
  const posts: any[] = []
  const run = (_$: any, e: any) => {
    const argv = e.argv || []
    if (argv[0] === 'sh') return { value: { exitCode: 0, stdout: '4242 ttys003 01:00\n', stderr: '' } }
    return { value: { exitCode: 0, stdout: 'main\n', stderr: '' } }
  }
  stubBasics(on, posts, { env: { TERM_PROGRAM: 'ghostty', TERM: 'xterm-ghostty' }, run })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const opened = posts.find((p) => String(p.url).endsWith('/v1/events'))
  const data = JSON.parse(opened.init.body).events[0].data
  expect(data.proc.pid).toBe(4242)
  expect(data.proc.tty).toBe('/dev/ttys003')
  expect(data.term.kind).toBe('ghostty')
})


test('/cp-catchup (v0.5.0): prepare, then this session\'s model writes the summary, then the daemon saves it', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: (_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    if (url.endsWith('/v1/catchups/prepare')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ window: { from: '2026-10-09T13:00:00Z', to: '2026-10-10T13:00:00Z', label: 'Last 24 hours' }, sessions: 1, prompt: { system: 'You catch a developer up', prompt: 'Repo acme: ...', maxTokens: 600 } }) } }
    if (url.endsWith('/v1/catchups')) {
      const b = JSON.parse(e.init.body)
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ name: '2026-10-10T0800', path: 'catchups/2026-10-10T0800.md', summary: { bullets: b.summary ? b.summary.bullets : ['none'] }, recap: { window: { label: 'Last 24 hours' }, sessions: [{ title: 'Health endpoint', repo: 'acme', state: 'idle', next: 'Wire the LB check' }], repos: [{ label: 'acme' }], needsYou: [] } }) } }
    }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  } })
  on('model.complete', () => ({ value: { isAnswered: true, text: '- Health endpoint is done.\n- Next: the LB check.' } }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const answer: any = await $.command.run({ command: 'cp-catchup', args: '24h acme' })
  const prep = posts.find((p) => String(p.url).endsWith('/v1/catchups/prepare'))
  expect(JSON.parse(prep.init.body)).toEqual({ since: '24h', repos: ['acme'] })
  const made = posts.find((p) => String(p.url).endsWith('/v1/catchups'))
  const body = JSON.parse(made.init.body)
  expect(body.to).toBe('2026-10-10T13:00:00Z')
  expect(body.summary.bullets).toEqual(['Health endpoint is done.', 'Next: the LB check.'])
  expect(body.summary.provider).toBe('claude-in-session')
  expect(String(answer.text)).toContain('Saved catchups/2026-10-10T0800.md')
})

test('/cp-todo (v0.5.1): saves the checklist Claude just wrote, named from its heading', async ($, on) => {
  const posts: any[] = []
  const LIST = 'Here are the next steps to submit to the App Store:\n\n1. Create the app record\n2. Fill in the privacy label\n3. Upload the build'
  let saved: any = null
  stubBasics(on, posts, { fetch: (_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    const item = (n: number, text: string) => ({ n, text, done: false })
    const list = { ref: 'acme/next-steps-to-submit-to-the-app-store', name: 'Next steps to submit to the App Store', total: 3, done: 0, progress: '0/3', items: [item(1, 'Create the app record'), item(2, 'Fill in the privacy label'), item(3, 'Upload the build')] }
    if (url.endsWith('/v1/lists') && e.init.method === 'POST') { saved = JSON.parse(e.init.body); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ ok: true, list }) } } }
    if (url.endsWith('/lists')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ lists: saved ? [list] : [], signature: saved ? 'sig1' : null, context: saved ? 'Leftoff is tracking a checklist … run: leftoff todo done acme/next-steps-to-submit-to-the-app-store <n>' : '' }) } }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  }, messages: [{ role: 'user', text: 'next steps?', toolUses: [] }, { role: 'assistant', text: LIST, toolUses: [] }] })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const answer: any = await $.command.run({ command: 'cp-todo', args: '' })
  expect(saved.items.length).toBe(3)
  expect(saved.name).toBe('Next steps to submit to the App Store')
  expect(String(answer.text)).toContain('Saved "Next steps to submit to the App Store" (3 items)')
})

// 2026-11-03 (1a): classic.SessionStart's answer is ClassicResultOf['classic.SessionStart'],
// whose additionalContext is string[] ("one entry per hook"). The test's own hook sits
// beneath the mod, standing for your settings hooks: its context must stay, first, and the
// repo's decisions are added after it.
const DEC_TEXT = 'Decisions already made in this repo (accepted in Leftoff\'s decision log, newest first). Follow them unless the developer changes one:\n- D-7f3a: Use Postgres\nFull log: the Leftoff board'
function decFetch(posts: any[], answer: any) {
  return (_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    if (url.includes('/v1/decisions/context')) {
      if (answer === 'down') return { value: { status: 503, ok: false, headers: {}, text: '{}' } }
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(answer) } }
    }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  }
}

test('SessionStart (1a): the decisions reach Claude as additionalContext, after your own hook\'s context', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: decFetch(posts, { context: DEC_TEXT, count: 1 }) })
  on('classic.SessionStart', () => ({ additionalContext: ['your own hook said this'] }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const r: any = await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  expect(r.additionalContext).toEqual(['your own hook said this', DEC_TEXT])
  expect(posts.some((p) => String(p.url).includes('/v1/decisions/context'))).toBe(true)
})

test('SessionStart (1a): nothing is added when the repo has none or the daemon is down; your context is kept as is', async ($, on) => {
  const posts: any[] = []
  let answer: any = { context: null }
  stubBasics(on, posts, { fetch: (x: any, e: any) => decFetch(posts, answer)(x, e) })
  on('classic.SessionStart', () => ({ additionalContext: ['mine'] }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  let r: any = await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  expect(r.additionalContext).toEqual(['mine'])
  answer = 'down'
  r = await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  expect(r.additionalContext).toEqual(['mine'])
})

test('SessionStart (1a): Leftoff\'s own runs and board-run headless sessions get no decisions', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { env: { LEFTOFF_HEADLESS: 'aaaaaaaa-0000-4000-8000-000000000001' }, fetch: decFetch(posts, { context: DEC_TEXT, count: 1 }) })
  on('classic.SessionStart', () => ({}))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const r: any = await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  expect(r.additionalContext === undefined || r.additionalContext.length === 0).toBe(true)
  expect(posts.some((p) => String(p.url).includes('/v1/decisions/context'))).toBe(false)
})

test('/cp-decisions (1b): the repo\'s decisions as the command\'s context for Claude, and shown to you', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: decFetch(posts, { context: DEC_TEXT, count: 1, repo: 'gh:acme/web' }) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  const r: any = await $.command.run({ command: 'cp-decisions', args: '' })
  expect(r.context).toEqual([DEC_TEXT])
  expect(String(r.text)).toContain('D-7f3a: Use Postgres')
  expect(posts.some((p) => String(p.url).includes('/v1/decisions/context?via=command'))).toBe(true)
})

// 2026-11-13 /cp-clear: the goal is kept in the mod, the built-in /clear is run through
// $.command.run, and the next SessionStart (source clear, a new session id) sends it with
// session.started. The kit models command.run as an event this test answers for 'clear'; it
// does not run Claude Code's own /clear, so that part needs a check by hand.
const NEW_SID = '9b9b9b9b-0000-4000-8000-000000000009'
// the board's reply long-poll answers at once from a stub; a 503 ends it, so the clock can move
function quietFetch(posts: any[]) {
  return (_$: any, e: any) => {
    posts.push(e)
    if (String(e.url || '').includes('/replies/next')) return { value: { status: 503, ok: false, headers: {}, text: '{}' } }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  }
}
test('/cp-clear (2026-11-13): runs /clear, and the next SessionStart (source clear) carries the goal', async ($, on) => {
  const posts: any[] = []
  const ran: any[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'clear' || e.command === 'rename') { ran.push(e); return { value: {} } } return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const r: any = await $.command.run({ command: 'cp-clear', args: 'Stripe webhooks' })
  expect(String(r && r.text || '')).not.toContain('Couldn')
  expect(ran.filter((x) => x.command === 'clear').length).toBe(0) // not from inside the command.run hook: Claude Code refuses that
  await clock.advance(500)
  expect(ran.some((x) => x.command === 'clear')).toBe(true)
  await $.classic.SessionStart({ source: 'clear', session_id: NEW_SID, cwd: '/work/acme' } as any)
  const started = posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === 'session.started' && x.sessionId === NEW_SID)
  expect(started.length).toBe(1)
  expect(started[0].data.goal).toEqual({ name: 'Stripe webhooks' })
  expect(started[0].data.parentSessionId).toBe(SID)
  // the new session is named after its goal through /rename, and the board hears it isn't a name you gave
  expect(ran.some((x) => x.command === 'rename' && String(x.args).startsWith('Stripe webhooks'))).toBe(true)
  const named = posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === 'title_changed' && x.sessionId === NEW_SID)
  expect(named[0].data).toEqual({ title: 'Stripe webhooks', titleSource: 'goal' })
  // taken once: a later /clear starts without it
  await $.classic.SessionStart({ source: 'clear', session_id: 'aaaaaaaa-0000-4000-8000-00000000000a', cwd: '/work/acme' } as any)
  const later = posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === 'session.started' && x.sessionId === 'aaaaaaaa-0000-4000-8000-00000000000a')
  expect(later[0].data.goal).toBe(undefined)
})

test('/cp-clear without words: the usage line, and nothing is cleared', async ($, on) => {
  const posts: any[] = []
  const ran: any[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'clear') { ran.push(e); return { value: {} } } return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const r: any = await $.command.run({ command: 'cp-clear', args: '' })
  expect(r.text).toBe('Usage: /cp-clear <new goal> (plain /clear keeps this session\'s goal)')
  await clock.advance(1000)
  expect(ran.length).toBe(0)
})

test('/cp-goal (2026-11-13): no daemon, nothing changed', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: (_$: any, e: any) => { posts.push(e); return { value: { status: 503, ok: false, headers: {}, text: '{}' } } } })
  on('classic.SessionStart', () => ({}))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const r: any = await $.command.run({ command: 'cp-goal', args: '' })
  expect(r.text).toBe('Leftoff\'s daemon isn\'t running; nothing changed.')
})

// Review round 1: a /cp-clear goal doesn't outlive its /clear.
function startedFor(posts: any[], sid: string) {
  return posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === 'session.started' && x.sessionId === sid)
}
test('/cp-clear: a goal still waiting after 15 s is dropped (no SessionStart came), so a later /clear starts without it', async ($, on) => {
  const posts: any[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'clear' || e.command === 'rename') return { value: {} }; return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  await $.command.run({ command: 'cp-clear', args: 'Stripe webhooks' })
  await clock.advance(16000)
  await $.classic.SessionStart({ source: 'clear', session_id: NEW_SID, cwd: '/work/acme' } as any)
  expect(startedFor(posts, NEW_SID)[0].data.goal).toBe(undefined)
})

test('/cp-clear: a prompt you type before the /clear comes drops its goal', async ($, on) => {
  const posts: any[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'clear' || e.command === 'rename') return { value: {} }; return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  await $.command.run({ command: 'cp-clear', args: 'Stripe webhooks' })
  await clock.advance(500)
  await $.classic.UserPromptSubmit({ session_id: SID, prompt: 'actually, one more thing' } as any)
  await $.classic.SessionStart({ source: 'clear', session_id: NEW_SID, cwd: '/work/acme' } as any)
  expect(startedFor(posts, NEW_SID)[0].data.goal).toBe(undefined)
})

test('/cp-clear: a refused /rename means the board is not told the session got the goal\'s name', async ($, on) => {
  const posts: any[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => {
    if (e.command === 'clear') return { value: {} }
    if (e.command === 'rename') throw new Error('refused here')
    return next(e)
  })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  await $.command.run({ command: 'cp-clear', args: 'Stripe webhooks' })
  await clock.advance(500)
  await $.classic.SessionStart({ source: 'clear', session_id: NEW_SID, cwd: '/work/acme' } as any)
  expect(startedFor(posts, NEW_SID)[0].data.goal).toEqual({ name: 'Stripe webhooks' })
  const named = posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === 'title_changed')
  expect(named.length).toBe(0)
})

// /cp-name: like /cp-clear, the /rename runs after the command returns (Claude Code refuses command.run from
// inside a command.run hook), and the board and the toast hear of the name only when it was applied.
function eventsOf(posts: any[], type: string) {
  return posts.map((p) => String(p.url).endsWith('/v1/events') ? JSON.parse(p.init.body).events[0] : null).filter((x) => x && x.type === type)
}
test('/cp-name <title>: the /rename runs after the command returns, then the board hears the name', async ($, on) => {
  const posts: any[] = []
  const ran: any[] = []
  const toasts: string[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts), toasts })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'rename') { ran.push(e); return { value: {} } } return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const before = ran.length
  const named = eventsOf(posts, 'title_changed').length
  const r: any = await $.command.run({ command: 'cp-name', args: 'Foo bar' })
  expect(r).toEqual({})
  expect(ran.length).toBe(before) // not from inside the command.run hook: Claude Code refuses that
  expect(eventsOf(posts, 'title_changed').length).toBe(named)
  expect(toasts.some((x) => x.startsWith('Named this session'))).toBe(false)
  await clock.advance(500)
  expect(ran.length).toBe(before + 1)
  expect(String(ran[ran.length - 1].args)).toContain('Foo bar')
  const t = eventsOf(posts, 'title_changed')
  expect(t[t.length - 1].data).toEqual({ title: 'Foo bar', titleSource: 'custom' })
  expect(toasts[toasts.length - 1]).toBe('Named this session “Foo bar”')
})

test('/cp-name <title>: a refused /rename says so, and the board is not told the name', async ($, on) => {
  const posts: any[] = []
  const toasts: string[] = []
  const clock = stubBasics(on, posts, { fetch: quietFetch(posts), toasts })
  on('classic.SessionStart', () => ({}))
  on('command.run', (_$: any, e: any, next: any) => { if (e.command === 'rename') throw new Error('refused here'); return next(e) })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const named = eventsOf(posts, 'title_changed').length
  await $.command.run({ command: 'cp-name', args: 'Foo bar' })
  await clock.advance(500)
  expect(eventsOf(posts, 'title_changed').length).toBe(named)
  expect(toasts.some((x) => x.startsWith('Named this session'))).toBe(false)
  expect(toasts[toasts.length - 1]).toMatch(/^Couldn’t rename this session/)
})

test('/cp-goal unsorted: the board\'s own view is not a Stack ("No stack called …"), and nothing is moved', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: quietFetch(posts) })
  on('classic.SessionStart', () => ({}))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const r: any = await $.command.run({ command: 'cp-goal', args: 'unsorted' })
  expect(r.text).toBe('No stack called “unsorted”. /cp-goal new unsorted starts one.')
  expect(posts.some((p) => String(p.url).endsWith('/v1/stacks'))).toBe(false)
})

test('/cp-goal <name> of a Stack whose goal is done joins it and says so', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: (_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    if (url.includes('/replies/next')) return { value: { status: 503, ok: false, headers: {}, text: '{}' } }
    if (url.endsWith('/v1/stacks')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ moved: [{ session: SID, stack: 'sw' }], stacks: [{ id: 'sw', name: 'Stripe webhooks', goal: 'Ship it', status: 'done' }] }) } }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  } })
  on('classic.SessionStart', () => ({}))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const r: any = await $.command.run({ command: 'cp-goal', args: 'Stripe webhooks' })
  expect(r.text).toBe('Joined **Stripe webhooks** — Ship it. (its goal is done: /cp-goal reopen to reopen)')
})

test('/cp-goal done and reopen act on a Stack the session is in only by its folder\'s home', async ($, on) => {
  const posts: any[] = []
  stubBasics(on, posts, { fetch: (_$: any, e: any) => {
    posts.push(e)
    const url = String(e.url || '')
    if (url.includes('/replies/next')) return { value: { status: 503, ok: false, headers: {}, text: '{}' } }
    if (url.includes('/v1/sessions?')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ sessions: [{ id: SID, stack: 'lp', stackSource: 'home' }] }) } }
    if (url.endsWith('/v1/stacks')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ stacks: [{ id: 'lp', name: 'Launch page', goal: 'Ship the launch page', status: 'done' }], open: 0 }) } }
    return { value: { status: 200, ok: true, headers: {}, text: '{"ok":true}' } }
  } })
  on('classic.SessionStart', () => ({}))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work/acme' })
  await $.classic.SessionStart({ source: 'startup', session_id: SID, cwd: '/work/acme' } as any)
  const d: any = await $.command.run({ command: 'cp-goal', args: 'done' })
  expect(d.text).toBe('✓ Launch page done.')
  const r: any = await $.command.run({ command: 'cp-goal', args: 'reopen' })
  expect(String(r.text)).toContain('Launch page')
  const ops = posts.filter((p) => String(p.url).endsWith('/v1/stacks')).map((p) => JSON.parse((p.init && p.init.body) || '{}'))
  expect(ops.map((o) => o.op + ':' + o.id)).toEqual(['goal-done:lp', 'goal-reopen:lp'])
})
