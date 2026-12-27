import { useState } from 'react'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { ExternalLink, Gauge, Inbox, ListChecks, ShieldCheck } from 'lucide-react'
import { glass, fadeUp, formatTime, formatDate } from '../lib/design'
import { buildTxExplorerUrl } from '../lib/money'
import { arcMainnet } from '../config'
import {
  DEFAULT_POLICY,
  committedLast24h,
  computePerformance,
  loadLog,
  loadPolicy,
  loadTickets,
  patchTicket,
  savePolicy,
  type AgentLogEntry,
  type LogStatus,
  type Ticket,
} from '../lib/agentStore'

const STATUS_STYLE: Record<LogStatus, { label: string; color: string }> = {
  done: { label: 'Done', color: 'var(--success)' },
  approved: { label: 'Approved', color: 'var(--accent-hover)' },
  pending: { label: 'Waiting', color: 'var(--muted)' },
  rejected: { label: 'Rejected', color: 'var(--muted)' },
  blocked: { label: 'Blocked', color: 'var(--danger)' },
  failed: { label: 'Failed', color: 'var(--danger)' },
  unavailable: { label: 'Not connected', color: 'var(--muted)' },
}

function SectionTitle({ Icon, children }: { Icon: typeof Gauge; children: string }) {
  return (
    <h3 className="mb-3 mt-6 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>
      <Icon className="size-4" style={{ color: 'var(--accent-hover)' }} /> {children}
    </h3>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl p-3" style={glass.inner}>
      <div className="display text-lg font-bold tabular-nums" style={{ color: 'var(--ink)' }}>{value}</div>
      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>{label}</div>
    </div>
  )
}

export default function AgentActivity() {
  const [log, setLog] = useState<AgentLogEntry[]>(loadLog)
  const [tickets, setTickets] = useState<Ticket[]>(loadTickets)
  const [policy, setPolicy] = useState(loadPolicy)
  const [perAction, setPerAction] = useState(String(policy.perActionCap))
  const [daily, setDaily] = useState(String(policy.dailyCap))

  const perf = computePerformance(log)
  const used = committedLast24h(log)

  const saveLimits = () => {
    const a = Number(perAction)
    const d = Number(daily)
    if (!(a > 0) || !(d > 0)) {
      toast.error('Enter limits greater than zero.')
      return
    }
    if (a > d) {
      toast.error('The per-payment limit cannot be higher than the daily limit.')
      return
    }
    const next = { perActionCap: a, dailyCap: d }
    savePolicy(next)
    setPolicy(next)
    toast.success('Spending limits updated.')
  }

  const setStatus = (t: Ticket, status: Ticket['status']) => {
    patchTicket(t.id, status)
    setTickets(loadTickets())
  }

  const fieldClass = 'min-h-11 w-full rounded-xl px-3 text-base outline-none'
  const limitsChanged = policy.perActionCap !== Number(perAction) || policy.dailyCap !== Number(daily)

  return (
    <motion.div {...fadeUp}>
      <SectionTitle Icon={Gauge}>Performance</SectionTitle>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Actions" value={String(perf.total)} />
        <Stat label="Success rate" value={perf.successRate === null ? 'n/a' : `${perf.successRate}%`} />
        <Stat label="USDC committed" value={perf.usdcCommitted.toFixed(2)} />
        <Stat label="Completed" value={String(perf.done)} />
        <Stat label="Blocked" value={String(perf.blocked)} />
        <Stat label="Rejected" value={String(perf.rejected)} />
      </div>

      <SectionTitle Icon={ShieldCheck}>Spending permissions</SectionTitle>
      <div className="rounded-2xl p-4" style={glass.card}>
        <p className="mb-3 text-xs" style={{ color: 'var(--muted)' }}>
          The agent can never sign a payment without your approval. These limits decide what it is even allowed to propose.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
            Per payment (USDC)
            <input inputMode="decimal" value={perAction} onChange={(e) => setPerAction(e.target.value)} className={`${fieldClass} mt-1`} style={{ ...glass.inner, color: 'var(--ink)' }} />
          </label>
          <label className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
            Per day (USDC)
            <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} className={`${fieldClass} mt-1`} style={{ ...glass.inner, color: 'var(--ink)' }} />
          </label>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
            Used today: {used.toFixed(2)} of {policy.dailyCap} USDC
          </p>
          <div className="flex gap-2">
            <button onClick={() => { setPerAction(String(DEFAULT_POLICY.perActionCap)); setDaily(String(DEFAULT_POLICY.dailyCap)) }} className="min-h-11 rounded-xl px-3 text-xs font-semibold" style={{ ...glass.inner, color: 'var(--ink)' }}>
              Reset
            </button>
            <button onClick={saveLimits} disabled={!limitsChanged} className="min-h-11 rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-40" style={{ background: 'var(--accent)' }}>
              Save
            </button>
          </div>
        </div>
      </div>

      <SectionTitle Icon={Inbox}>Support inbox</SectionTitle>
      {tickets.length === 0 ? (
        <p className="rounded-2xl p-4 text-sm" style={{ ...glass.card, color: 'var(--muted)' }}>
          No requests yet. Tell the agent: "Complaint: my payment is still pending".
        </p>
      ) : (
        <div className="space-y-2">
          {tickets.slice(0, 8).map((t) => (
            <div key={t.id} className="rounded-2xl p-4" style={glass.card}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: 'var(--ink)' }}>{t.ref} · {t.category}</span>
                <span className="font-semibold" style={{ color: t.status === 'escalated' ? 'var(--danger)' : t.status === 'resolved' ? 'var(--success)' : 'var(--muted)' }}>
                  {t.status}
                </span>
              </div>
              <p className="mt-1 break-words text-sm" style={{ color: 'var(--ink)' }}>{t.text}</p>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>Suggested reply: {t.suggestedReply}</p>
              {t.status !== 'resolved' && (
                <div className="mt-3 flex gap-2">
                  {t.status === 'open' && (
                    <button onClick={() => setStatus(t, 'escalated')} className="min-h-11 rounded-xl px-3 text-xs font-semibold" style={{ ...glass.inner, color: 'var(--ink)' }}>
                      Escalate
                    </button>
                  )}
                  <button onClick={() => setStatus(t, 'resolved')} className="min-h-11 rounded-xl px-3 text-xs font-semibold text-white" style={{ background: 'var(--accent)' }}>
                    Mark resolved
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <SectionTitle Icon={ListChecks}>Action log</SectionTitle>
      {log.length === 0 ? (
        <p className="rounded-2xl p-4 text-sm" style={{ ...glass.card, color: 'var(--muted)' }}>
          Nothing recorded yet. Every action the agent takes, and who approved it, will appear here.
        </p>
      ) : (
        <div className="space-y-2">
          {log.slice(0, 40).map((e) => {
            const s = STATUS_STYLE[e.status]
            return (
              <div key={e.id} className="rounded-2xl p-3" style={glass.card}>
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 break-words text-sm font-medium" style={{ color: 'var(--ink)' }}>{e.summary}</p>
                  <span className="shrink-0 text-xs font-semibold" style={{ color: s.color }}>{s.label}</span>
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  {formatDate(e.ts)} {formatTime(e.ts)}{e.detail ? ` · ${e.detail}` : ''}
                </p>
                {e.txHash && (
                  <a href={buildTxExplorerUrl(arcMainnet.id, e.txHash)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--accent-hover)' }}>
                    View transaction <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            )
          })}
        </div>
      )}
      <button onClick={() => setLog(loadLog())} className="mt-3 min-h-11 w-full rounded-xl text-xs font-semibold" style={{ ...glass.inner, color: 'var(--muted)' }}>
        Refresh
      </button>
    </motion.div>
  )
}
