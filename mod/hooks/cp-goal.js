// /cp-goal and /cp-clear (2026-11-13): the pure parts, no $ here. register.js asks the daemon
// (POST /v1/stacks) and words what it said with goalReply.

const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim()
// "Stripe webhooks", “Stripe webhooks” or 'Stripe webhooks' -> Stripe webhooks
const unquote = (v) => { const s = oneLine(v); const m = /^(["“'‘])(.*)(["”'’])$/.exec(s); return m ? m[2].trim() : s }

// '' -> show; new <goal> -> new; done; reopen; anything else is a Stack's name to join.
export function parseGoalArgs(args) {
  const s = oneLine(args)
  if (!s) return { kind: 'show' }
  const low = s.toLowerCase()
  if (low === 'done') return { kind: 'done' }
  if (low === 'reopen') return { kind: 'reopen' }
  const m = /^new(?:\s+(.*))?$/i.exec(s)
  if (m) {
    const goal = unquote(m[1] || '')
    return goal ? { kind: 'new', goal } : { kind: 'show', usage: 'Usage: /cp-goal new <goal>' }
  }
  return { kind: 'join', name: unquote(s) }
}

// /cp-clear <new goal or a Stack's name>
export function parseClearArgs(args) {
  const goal = unquote(args)
  return goal ? { goal } : { usage: true }
}

// The session is in its Stack because it was put there (or came from a session that was), not only
// because its folder's home is that Stack: a home alone is "not for a goal yet".
const PUT = ['moved', 'started', 'landed', 'goal', 'done', 'parent']
// The board's own views, never a Stack you can join by name (/cp-goal unsorted is "No stack called …")
export function isViewName(name) { return ['unsorted', 'all', 'all sessions'].includes(oneLine(name).toLowerCase()) }

export function inStack(pub) { return !!(pub && pub.stack && PUT.includes(pub.stackSource)) }
// The Stack /cp-goal done and /cp-goal reopen act on: any Stack the board shows the session in, its folder's home
// included (the board's Goal done works there too). Only the show reply asks for inStack's stricter rule.
export function goalStackOf(pub) { return pub && pub.stack ? String(pub.stack) : null }

const stop = (t) => (/[.!?…]$/.test(t) ? t : t + '.')

export function goalReply(x = {}) {
  switch (x.kind) {
    case 'is': return x.goal ? 'This session is for **' + x.stack + '** — ' + stop(x.goal) : 'This session is for **' + x.stack + '** (no goal yet).'
    case 'suggest': return 'Not for a goal yet. Best match: ' + x.stack + ' (' + (x.from === 'ccGoal' ? 'from Claude\'s /goal' : 'from your first message') + '). /cp-goal ' + x.stack + ' to join · /cp-goal new <goal> to start one.'
    case 'nomatch': return 'No match. /cp-goal new <goal> starts one.'
    case 'unknown': return 'No stack called “' + x.name + '”. /cp-goal new ' + x.name + ' starts one.'
    case 'joined': return 'Joined **' + x.stack + '**' + (x.goal ? ' — ' + stop(x.goal) : '.') + (x.done ? ' (its goal is done: /cp-goal reopen to reopen)' : '')
    case 'created': return 'Started **' + x.stack + '** — ' + stop(x.goal)
    case 'done': return !(x.open > 0) ? '✓ ' + x.stack + ' done.' : '✓ ' + x.stack + ' done. ' + x.open + (x.open === 1 ? ' open session stays open' : ' open sessions stay open') + ' — mark them done on the board: ' + x.link
    case 'reopened': return '◐ ' + x.stack + ' is in progress again.'
    case 'notIn': return 'This session isn\'t in a stack. /cp-goal <stack> joins one · /cp-goal new <goal> starts one.'
    case 'down': return 'Leftoff\'s daemon isn\'t running; nothing changed.'
    case 'clearUsage': return 'Usage: /cp-clear <new goal> (plain /clear keeps this session\'s goal)'
    case 'clearFailed': return 'Couldn\'t run /clear here; nothing changed.'
    case 'error': return 'Leftoff: ' + (x.message || 'that didn\'t work') + '.'
    default: return ''
  }
}
