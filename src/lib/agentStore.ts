/**
 * Cirvia agent storage: chat history, accountability log, spending policy and support tickets.
 * Everything is kept in this browser (localStorage); nothing here is sent to a server.
 */

export interface AgentPolicy {
  /** Largest single payment an agent may propose, in USDC. */
  perActionCap: number
  /** Largest total an agent may commit within 24 hours, in USDC. */
  dailyCap: number
}

export const DEFAULT_POLICY: AgentPolicy = { perActionCap: 50, dailyCap: 200 }

export type LogKind = 'finance' | 'schedule' | 'support' | 'contact' | 'info'
export type LogStatus = 'done' | 'pending' | 'approved' | 'rejected' | 'blocked' | 'failed' | 'unavailable'

export interface AgentLogEntry {
  id: string
  ts: number
  kind: LogKind
  summary: string
  status: LogStatus
  amount?: number
  txHash?: string
  detail?: string
}

export interface Ticket {
  id: string
  ref: string
  text: string
  category: 'billing' | 'payments' | 'technical' | 'account' | 'other'
  priority: 'normal' | 'urgent'
  status: 'open' | 'escalated' | 'resolved'
  suggestedReply: string
  createdAt: number
}

export interface Proposal {
  logId: string
  to: string
  toLabel: string
  amount: string
  frequency: 0 | 1 | 2
  label: string
  state: 'pending' | 'approved' | 'rejected' | 'done' | 'failed'
  txHash?: string
  error?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'agent'
  text: string
  ts: number
  proposal?: Proposal
}

const KEYS = {
  chat: 'cirvia:agent:chat',
  log: 'cirvia:agent:log',
  policy: 'cirvia:agent:policy',
  tickets: 'cirvia:agent:tickets',
} as const

const MAX_CHAT = 120
const MAX_LOG = 500

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function save<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or unavailable */
  }
}

export function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

// Chat
export const loadChat = (): ChatMessage[] => load<ChatMessage[]>(KEYS.chat, [])
export const saveChat = (messages: ChatMessage[]): void => save(KEYS.chat, messages.slice(-MAX_CHAT))
export const clearChat = (): void => save<ChatMessage[]>(KEYS.chat, [])

// Accountability log
export const loadLog = (): AgentLogEntry[] => load<AgentLogEntry[]>(KEYS.log, [])

export function appendLog(entry: Omit<AgentLogEntry, 'id' | 'ts'>): AgentLogEntry {
  const full: AgentLogEntry = { ...entry, id: uid(), ts: Date.now() }
  save(KEYS.log, [full, ...loadLog()].slice(0, MAX_LOG))
  return full
}

export function patchLog(id: string, patch: Partial<Omit<AgentLogEntry, 'id' | 'ts'>>): void {
  save(KEYS.log, loadLog().map((e) => (e.id === id ? { ...e, ...patch } : e)))
}

// Spending policy
export function loadPolicy(): AgentPolicy {
  const p = load<Partial<AgentPolicy>>(KEYS.policy, {})
  return {
    perActionCap: typeof p.perActionCap === 'number' && p.perActionCap > 0 ? p.perActionCap : DEFAULT_POLICY.perActionCap,
    dailyCap: typeof p.dailyCap === 'number' && p.dailyCap > 0 ? p.dailyCap : DEFAULT_POLICY.dailyCap,
  }
}
export const savePolicy = (policy: AgentPolicy): void => save(KEYS.policy, policy)

/** USDC the agent has committed through approved payments in the last 24 hours. */
export function committedLast24h(log: AgentLogEntry[], now = Date.now()): number {
  return log
    .filter((e) => e.kind === 'schedule' && e.status === 'done' && typeof e.amount === 'number' && now - e.ts < 86_400_000)
    .reduce((sum, e) => sum + (e.amount ?? 0), 0)
}

// Support tickets
export const loadTickets = (): Ticket[] => load<Ticket[]>(KEYS.tickets, [])

export function addTicket(input: Pick<Ticket, 'text' | 'category' | 'priority' | 'suggestedReply'>): Ticket {
  const all = loadTickets()
  const ticket: Ticket = {
    ...input,
    id: uid(),
    ref: `T-${String(all.length + 1).padStart(3, '0')}`,
    status: input.priority === 'urgent' ? 'escalated' : 'open',
    createdAt: Date.now(),
  }
  save(KEYS.tickets, [ticket, ...all])
  return ticket
}

export function patchTicket(id: string, status: Ticket['status']): void {
  save(KEYS.tickets, loadTickets().map((t) => (t.id === id ? { ...t, status } : t)))
}

export interface Performance {
  total: number
  done: number
  blocked: number
  rejected: number
  failed: number
  unavailable: number
  successRate: number | null
  usdcCommitted: number
}

export function computePerformance(log: AgentLogEntry[]): Performance {
  const count = (s: LogStatus) => log.filter((e) => e.status === s).length
  const done = count('done')
  const failed = count('failed')
  return {
    total: log.length,
    done,
    blocked: count('blocked'),
    rejected: count('rejected'),
    failed,
    unavailable: count('unavailable'),
    successRate: done + failed > 0 ? Math.round((done / (done + failed)) * 100) : null,
    usdcCommitted: log
      .filter((e) => e.kind === 'schedule' && e.status === 'done')
      .reduce((sum, e) => sum + (e.amount ?? 0), 0),
  }
}
