/**
 * Cirvia agent brain: turns plain-language instructions into actions and builds replies.
 * This is a rule-based interpreter (no external AI model), so what it can do is explicit and auditable.
 */
import type { Contact, HistoryRecord, ScheduleRecord } from './storage'
import type { Ticket } from './agentStore'

export type Period = 'today' | 'week' | 'month' | 'all'

export type Intent =
  | { kind: 'help' }
  | { kind: 'balance' }
  | { kind: 'report'; period: Period }
  | { kind: 'schedules' }
  | { kind: 'schedule'; amount: string; to: string; toLabel: string; frequency: 0 | 1 | 2 }
  | { kind: 'contacts' }
  | { kind: 'addContact'; name: string; address: string }
  | { kind: 'ticket'; text: string }
  | { kind: 'tickets' }
  | { kind: 'escalate'; ref: string }
  | { kind: 'website' }
  | { kind: 'research' }
  | { kind: 'error'; message: string }
  | { kind: 'unknown' }

const ADDRESS_RE = /0x[a-fA-F0-9]{40}/
const AMOUNT_RE = /(\d+(?:\.\d{1,6})?)\s*(?:usdc|usd|\$)?/i

function pickPeriod(t: string): Period {
  if (/\btoday\b/.test(t)) return 'today'
  if (/\bweek\b|7 days/.test(t)) return 'week'
  if (/\bmonth\b|30 days/.test(t)) return 'month'
  return 'all'
}

export function parseIntent(input: string, contacts: Contact[]): Intent {
  const raw = input.trim()
  const t = raw.toLowerCase()
  if (!t) return { kind: 'unknown' }

  const add = /\b(?:add|save)\s+(?:a\s+)?contact\s+(.+?)\s+(0x[a-fA-F0-9]{40})/i.exec(raw)
  if (add?.[1] && add[2]) return { kind: 'addContact', name: add[1].trim(), address: add[2] }

  const ticket = /^(?:log|file|create|open|new)?\s*(?:a\s+)?(?:complaint|ticket|support request|enquiry|inquiry)\s*[:\-]\s*(.+)$/i.exec(raw)
  if (ticket?.[1]) return { kind: 'ticket', text: ticket[1].trim() }

  const esc = /\bescalate\s+(?:ticket\s+)?(t-\d+)/i.exec(raw)
  if (esc?.[1]) return { kind: 'escalate', ref: esc[1].toUpperCase() }

  if (/\b(inbox|tickets|complaints|support queue)\b/.test(t)) return { kind: 'tickets' }

  if (/\b(schedule|pay|send|set up|setup|transfer)\b/.test(t) && /\bto\b/.test(t)) {
    const amountMatch = AMOUNT_RE.exec(raw)
    const addr = ADDRESS_RE.exec(raw)?.[0]
    let to = addr
    let toLabel = addr ?? ''
    if (!to) {
      const after = /\bto\s+([a-z0-9 _.-]+?)(?:\s+(?:every|weekly|monthly|once|each|per|on|for)\b|$)/i.exec(raw)
      const name = after?.[1]?.trim().toLowerCase()
      const hit = name ? contacts.find((c) => c.nickname.toLowerCase() === name) : undefined
      if (hit) {
        to = hit.address
        toLabel = hit.nickname
      } else if (name) {
        return { kind: 'error', message: `I don't have a contact called "${name}". Add one with "add contact ${name} 0x..." or paste the wallet address.` }
      }
    }
    if (!amountMatch?.[1]) return { kind: 'error', message: 'How much USDC should I send? For example: "Schedule 10 USDC to Mum monthly".' }
    if (!to) return { kind: 'error', message: 'Who should receive it? Paste a wallet address or use a saved contact name.' }
    const frequency: 0 | 1 | 2 = /\b(monthly|every month|each month)\b/.test(t) ? 2 : /\b(weekly|every week|each week)\b/.test(t) ? 1 : 0
    return { kind: 'schedule', amount: amountMatch[1], to, toLabel: toLabel || to, frequency }
  }

  if (/\b(report|spend|spending|expenses|summary|analy[sz]e|transactions?)\b/.test(t)) return { kind: 'report', period: pickPeriod(t) }
  if (/\b(balance|how much (?:usdc|money)|funds)\b/.test(t)) return { kind: 'balance' }
  if (/\b(schedules?|upcoming|due|recurring|automations?)\b/.test(t)) return { kind: 'schedules' }
  if (/\bcontacts?\b/.test(t)) return { kind: 'contacts' }
  if (/\b(website|web page|landing page|product|products|seo|store)\b/.test(t)) return { kind: 'website' }
  if (/\b(research|search|compare|find out|look up)\b/.test(t)) return { kind: 'research' }
  if (/\b(help|what can you do|capabilities|commands)\b/.test(t)) return { kind: 'help' }
  return { kind: 'unknown' }
}

export function classifyTicket(text: string): Pick<Ticket, 'category' | 'priority' | 'suggestedReply'> {
  const t = text.toLowerCase()
  const urgent = /\b(urgent|asap|immediately|scam|stolen|hack|lost funds|fraud|angry|worst)\b/.test(t)
  let category: Ticket['category'] = 'other'
  let suggestedReply = 'Thanks for getting in touch. We have logged your request and will follow up shortly.'
  if (/\b(refund|charge|fee|invoice|billing)\b/.test(t)) {
    category = 'billing'
    suggestedReply = 'Cirvia does not charge a fee on payments. You only pay the network gas in USDC. If you were charged something else, please share the transaction link.'
  } else if (/\b(payment|transfer|pending|failed|schedule|not received|missing)\b/.test(t)) {
    category = 'payments'
    suggestedReply = 'A scheduled payment only goes out once it is due and you have approved enough USDC. Please check the Schedule tab for the status, and share the transaction link if it still looks wrong.'
  } else if (/\b(error|bug|crash|blank|loading|wallet|connect|login)\b/.test(t)) {
    category = 'technical'
    suggestedReply = 'Sorry about the trouble. Please reload the page, make sure your wallet is on Arc Mainnet, and tell us what you see on screen.'
  } else if (/\b(account|password|email|profile)\b/.test(t)) {
    category = 'account'
    suggestedReply = 'Your wallet is your account. Sign in again with the same email or wallet to see your data.'
  }
  return { category, priority: urgent ? 'urgent' : 'normal', suggestedReply }
}

function periodStart(period: Period, now: number): number {
  if (period === 'today') return now - 86_400_000
  if (period === 'week') return now - 7 * 86_400_000
  if (period === 'month') return now - 30 * 86_400_000
  return 0
}

const periodLabel: Record<Period, string> = { today: 'last 24 hours', week: 'last 7 days', month: 'last 30 days', all: 'all time' }

export function buildReport(
  period: Period,
  history: HistoryRecord[],
  schedules: ScheduleRecord[],
  balance: string | null,
  now = Date.now(),
): string {
  const since = periodStart(period, now)
  const rows = history.filter((h) => h.createdAt >= since && h.status === 'confirmed')
  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)
  const byType = new Map<string, number>()
  const byRecipient = new Map<string, number>()
  for (const r of rows) {
    byType.set(r.type, (byType.get(r.type) ?? 0) + (Number(r.amount) || 0))
    if (r.recipient) byRecipient.set(r.recipient, (byRecipient.get(r.recipient) ?? 0) + (Number(r.amount) || 0))
  }
  const top = [...byRecipient.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
  const failed = history.filter((h) => h.createdAt >= since && h.status === 'failed').length
  const active = schedules.filter((s) => s.status === 'active')
  const monthly = active.reduce((sum, s) => {
    const a = Number(s.amount) || 0
    return sum + (s.frequency === 1 ? a * 4.33 : s.frequency === 2 ? a : 0)
  }, 0)

  const lines = [`Spending report (${periodLabel[period]})`]
  if (balance !== null) lines.push(`Wallet balance: ${balance} USDC`)
  lines.push(`Payments recorded: ${rows.length}`, `Total sent: ${total.toFixed(2)} USDC`)
  for (const [type, amt] of byType) lines.push(`  ${type}: ${amt.toFixed(2)} USDC`)
  if (top.length > 0) {
    lines.push('Top recipients:')
    for (const [addr, amt] of top) lines.push(`  ${addr.slice(0, 6)}...${addr.slice(-4)}: ${amt.toFixed(2)} USDC`)
  }
  if (failed > 0) lines.push(`Failed attempts: ${failed}`)
  lines.push(`Active schedules: ${active.length}${monthly > 0 ? ` (about ${monthly.toFixed(2)} USDC per month)` : ''}`)
  lines.push('Based on payments made through Cirvia on this device.')
  return lines.join('\n')
}

export const HELP_TEXT = [
  'I run tasks, not just answer questions. Try:',
  '  "What is my balance?"',
  '  "Spending report this month"',
  '  "Schedule 10 USDC to Mum monthly"  (I ask you to approve before anything is signed)',
  '  "Show my upcoming payments"',
  '  "Add contact Mum 0x..."',
  '  "Complaint: my payment is still pending"  (I sort it, suggest a reply, and escalate urgent ones)',
  '  "Show the support inbox"',
  'Website management and web research need outside connections that are not set up yet. Every action is recorded in the Accountability tab.',
].join('\n')
