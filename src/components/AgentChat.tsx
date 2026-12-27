import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { useAccount, useConfig, useSwitchChain } from 'wagmi'
import { readContract, waitForTransactionReceipt, writeContract } from 'wagmi/actions'
import { erc20Abi, isAddress, parseEventLogs } from 'viem'
import { toast } from 'sonner'
import { Bot, Check, ExternalLink, Loader2, Send, ShieldCheck, Trash2, X } from 'lucide-react'
import { glass, spectral, springs, fadeUp } from '../lib/design'
import { FLOWPAY_ABI, FLOWPAY_ADDRESS, FREQUENCY_LABELS, USDC_ADDRESS } from '../lib/flowpay'
import { Amount, buildTxExplorerUrl, parseAmount } from '../lib/money'
import { arcMainnet } from '../config'
import {
  loadContacts,
  loadHistory,
  loadSchedules,
  saveContact,
  saveHistory,
  saveSchedule,
} from '../lib/storage'
import {
  addTicket,
  appendLog,
  clearChat,
  committedLast24h,
  loadChat,
  loadLog,
  loadPolicy,
  loadTickets,
  patchLog,
  patchTicket,
  saveChat,
  uid,
  type ChatMessage,
  type Proposal,
} from '../lib/agentStore'
import { HELP_TEXT, buildReport, classifyTicket, parseIntent } from '../lib/agent'
import AgentActivity from './AgentActivity'

const ARC_CHAIN_ID = arcMainnet.id

const SUGGESTIONS = [
  'What is my balance?',
  'Spending report this month',
  'Show my upcoming payments',
  'Complaint: my payment is still pending',
  'What can you do?',
]

const nowSeconds = (): bigint => BigInt(Math.floor(Date.now() / 1000))
const todayIso = (): string => new Date().toISOString().slice(0, 10)

function friendlyError(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string } | undefined
  const msg = (err?.shortMessage ?? err?.message ?? '').toLowerCase()
  if (msg.includes('user rejected') || msg.includes('user denied') || msg.includes('rejected the request')) return 'You cancelled the transaction in your wallet.'
  if (msg.includes('paused')) return 'Cirvia is paused right now.'
  if (msg.includes('insufficient')) return 'Not enough USDC (or gas) in your wallet.'
  return 'The transaction did not go through. Nothing was charged for the schedule itself.'
}

export default function AgentChat() {
  const config = useConfig()
  const { address, chainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const [view, setView] = useState<'chat' | 'activity'>('chat')
  const [messages, setMessages] = useState<ChatMessage[]>(loadChat)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const policy = loadPolicy()

  useEffect(() => {
    saveChat(messages)
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages])

  const push = (role: ChatMessage['role'], text: string, proposal?: Proposal) =>
    setMessages((m) => [...m, { id: uid(), role, text, ts: Date.now(), proposal }])

  const updateProposal = (msgId: string, patch: Partial<Proposal>) =>
    setMessages((m) => m.map((x) => (x.id === msgId && x.proposal ? { ...x, proposal: { ...x.proposal, ...patch } } : x)))

  const readBalance = async (): Promise<string | null> => {
    if (!address) return null
    try {
      const raw = await readContract(config, {
        address: USDC_ADDRESS,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [address],
        chainId: ARC_CHAIN_ID,
      })
      return Amount.fromRaw(raw).toFixed(2)
    } catch {
      return null
    }
  }

  const mine = () => {
    const owner = address?.toLowerCase()
    return loadSchedules().filter((s) => s.status === 'active' && (!s.owner || !owner || s.owner.toLowerCase() === owner))
  }

  const handle = async (text: string) => {
    const contacts = loadContacts()
    const intent = parseIntent(text, contacts)

    switch (intent.kind) {
      case 'help':
        push('agent', HELP_TEXT)
        return
      case 'balance': {
        if (!address) {
          push('agent', 'Connect your wallet first, then ask again.')
          return
        }
        const bal = await readBalance()
        if (bal === null) {
          appendLog({ kind: 'finance', summary: 'Checked wallet balance', status: 'failed', detail: 'Could not reach the network' })
          push('agent', 'I could not read your balance right now. Please try again in a moment.')
          return
        }
        appendLog({ kind: 'finance', summary: `Checked wallet balance: ${bal} USDC`, status: 'done' })
        push('agent', `Your wallet holds ${bal} USDC on Arc Mainnet.`)
        return
      }
      case 'report': {
        const bal = await readBalance()
        const report = buildReport(intent.period, loadHistory(), loadSchedules(), bal)
        appendLog({ kind: 'finance', summary: `Generated spending report (${intent.period})`, status: 'done' })
        push('agent', report)
        return
      }
      case 'schedules': {
        const list = mine()
        appendLog({ kind: 'schedule', summary: `Listed ${list.length} active schedule(s)`, status: 'done' })
        push(
          'agent',
          list.length === 0
            ? 'You have no active schedules. Try "Schedule 10 USDC to Mum monthly".'
            : ['Your active schedules:', ...list.map((s) => `  ${s.label}: ${s.amount} USDC, ${FREQUENCY_LABELS[s.frequency] ?? 'once'}`)].join('\n'),
        )
        return
      }
      case 'schedule': {
        let amountNum = 0
        try {
          amountNum = Number(parseAmount(ARC_CHAIN_ID, intent.amount).raw) / 1_000_000
        } catch {
          amountNum = 0
        }
        if (amountNum <= 0 || !isAddress(intent.to)) {
          push('agent', 'I need a valid amount and recipient address.')
          return
        }
        if (amountNum > policy.perActionCap) {
          appendLog({ kind: 'schedule', summary: `Blocked: ${amountNum} USDC to ${intent.toLabel}`, status: 'blocked', amount: amountNum, detail: `Over the ${policy.perActionCap} USDC per-payment limit` })
          push('agent', `I blocked that. ${amountNum} USDC is over your ${policy.perActionCap} USDC per-payment limit. You can change the limit in the Accountability tab.`)
          return
        }
        const used = committedLast24h(loadLog())
        if (used + amountNum > policy.dailyCap) {
          appendLog({ kind: 'schedule', summary: `Blocked: ${amountNum} USDC to ${intent.toLabel}`, status: 'blocked', amount: amountNum, detail: `Would pass the ${policy.dailyCap} USDC daily limit` })
          push('agent', `I blocked that. It would take today's total to ${(used + amountNum).toFixed(2)} USDC, over your ${policy.dailyCap} USDC daily limit.`)
          return
        }
        const label = `Agent: ${intent.toLabel.length > 20 ? `${intent.toLabel.slice(0, 6)}...${intent.toLabel.slice(-4)}` : intent.toLabel}`
        const entry = appendLog({ kind: 'schedule', summary: `Proposed ${amountNum} USDC ${FREQUENCY_LABELS[intent.frequency] ?? ''} to ${intent.toLabel}`, status: 'pending', amount: amountNum })
        push('agent', 'I can set this up. Nothing is signed until you approve it.', {
          logId: entry.id,
          to: intent.to,
          toLabel: intent.toLabel,
          amount: intent.amount,
          frequency: intent.frequency,
          label,
          state: 'pending',
        })
        return
      }
      case 'contacts':
        appendLog({ kind: 'contact', summary: `Listed ${contacts.length} contact(s)`, status: 'done' })
        push('agent', contacts.length === 0 ? 'No saved contacts yet. Try "Add contact Mum 0x...".' : ['Your contacts:', ...contacts.map((c) => `  ${c.nickname}: ${c.address.slice(0, 6)}...${c.address.slice(-4)}`)].join('\n'))
        return
      case 'addContact':
        if (!isAddress(intent.address)) {
          push('agent', 'That does not look like a valid wallet address.')
          return
        }
        saveContact({ nickname: intent.name, address: intent.address })
        appendLog({ kind: 'contact', summary: `Saved contact ${intent.name}`, status: 'done' })
        push('agent', `Saved ${intent.name} to your contacts.`)
        return
      case 'ticket': {
        const c = classifyTicket(intent.text)
        const t = addTicket({ text: intent.text, ...c })
        appendLog({ kind: 'support', summary: `Logged ${t.ref} (${t.category}, ${t.priority})`, status: 'done', detail: t.status === 'escalated' ? 'Escalated automatically' : undefined })
        push('agent', [`Logged ${t.ref}: ${t.category}, ${t.priority} priority${t.status === 'escalated' ? ', escalated to a human' : ''}.`, `Suggested reply: ${t.suggestedReply}`].join('\n'))
        return
      }
      case 'tickets': {
        const list = loadTickets().slice(0, 5)
        push('agent', list.length === 0 ? 'The support inbox is empty.' : ['Latest support tickets:', ...list.map((t) => `  ${t.ref} [${t.status}] ${t.category}: ${t.text.slice(0, 60)}`)].join('\n'))
        return
      }
      case 'escalate': {
        const t = loadTickets().find((x) => x.ref === intent.ref)
        if (!t) {
          push('agent', `I could not find ${intent.ref}.`)
          return
        }
        patchTicket(t.id, 'escalated')
        appendLog({ kind: 'support', summary: `Escalated ${t.ref}`, status: 'done' })
        push('agent', `${t.ref} is now escalated for a human to handle.`)
        return
      }
      case 'website':
        appendLog({ kind: 'info', summary: 'Website management requested', status: 'unavailable', detail: 'No website or CMS is connected' })
        push('agent', 'Website management needs a connection to your site or CMS, which is not set up yet. I have recorded the request. Once connected, I can create pages, update products and read performance.')
        return
      case 'research':
        appendLog({ kind: 'info', summary: 'Web research requested', status: 'unavailable', detail: 'No search provider is connected' })
        push('agent', 'Web research needs a search provider, which is not connected yet. I have recorded the request so you can see what was asked.')
        return
      case 'error':
        push('agent', intent.message)
        return
      default:
        push('agent', 'I did not understand that. Say "what can you do?" to see my commands.')
    }
  }

  const send = async (raw: string) => {
    const text = raw.trim()
    if (!text || busy) return
    setInput('')
    push('user', text)
    setBusy(true)
    try {
      await handle(text)
    } catch {
      push('agent', 'Something went wrong while running that. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const approve = async (msg: ChatMessage) => {
    const p = msg.proposal
    if (!p || p.state !== 'pending') return
    if (!address) {
      toast.error('Connect your wallet first.')
      return
    }
    updateProposal(msg.id, { state: 'approved' })
    patchLog(p.logId, { status: 'approved', detail: 'Approved by you, waiting for your wallet' })
    try {
      if (chainId !== ARC_CHAIN_ID) await switchChainAsync({ chainId: ARC_CHAIN_ID })
      const raw = parseAmount(ARC_CHAIN_ID, p.amount).raw
      const hash = await writeContract(config, {
        address: FLOWPAY_ADDRESS,
        abi: FLOWPAY_ABI,
        functionName: 'createSchedule',
        args: [p.to as `0x${string}`, raw, p.frequency, nowSeconds(), p.label, 'Agent'],
        chainId: ARC_CHAIN_ID,
      })
      const receipt = await waitForTransactionReceipt(config, { hash })
      if (receipt.status !== 'success') throw new Error('reverted')
      const created = parseEventLogs({ abi: FLOWPAY_ABI, eventName: 'ScheduleCreated', logs: receipt.logs }).find(
        (l) => l.address.toLowerCase() === FLOWPAY_ADDRESS.toLowerCase(),
      )
      saveSchedule({
        label: p.label,
        category: 'Agent',
        recipient: p.to,
        amount: p.amount,
        frequency: p.frequency,
        startDate: todayIso(),
        txHash: hash,
        scheduleId: created?.args.scheduleId.toString(),
        owner: address,
        status: 'active',
      })
      saveHistory({ type: 'schedule', label: p.label, recipient: p.to, amount: p.amount, txHash: hash, status: 'confirmed' })
      patchLog(p.logId, { status: 'done', txHash: hash, detail: 'Signed by you and confirmed onchain' })
      updateProposal(msg.id, { state: 'done', txHash: hash })
      push('agent', `Done. The schedule is live onchain. Approve USDC on the Schedule tab before the first payment is due.`)
    } catch (e) {
      const reason = friendlyError(e)
      patchLog(p.logId, { status: 'failed', detail: reason })
      updateProposal(msg.id, { state: 'failed', error: reason })
      push('agent', reason)
    }
  }

  const reject = (msg: ChatMessage) => {
    const p = msg.proposal
    if (!p || p.state !== 'pending') return
    patchLog(p.logId, { status: 'rejected', detail: 'Rejected by you' })
    updateProposal(msg.id, { state: 'rejected' })
    push('agent', 'Okay, I cancelled that. Nothing was signed.')
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl text-white" style={{ background: 'var(--accent)' }}>
            <Bot className="size-5" />
          </div>
          <div>
            <h2 className="display text-xl font-bold" style={{ color: 'var(--ink)' }}>Cirvia Agent</h2>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>Limits: {policy.perActionCap} USDC per payment, {policy.dailyCap} per day</p>
          </div>
        </div>
        {view === 'chat' && messages.length > 0 && (
          <button
            onClick={() => { clearChat(); setMessages([]) }}
            aria-label="Clear conversation"
            className="grid size-11 place-items-center rounded-xl transition-colors hover:bg-[var(--chip-bg)]"
            style={{ color: 'var(--muted)' }}
          >
            <Trash2 className="size-4" />
          </button>
        )}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl p-1" style={glass.pill} role="tablist">
        {(['chat', 'activity'] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className="min-h-10 rounded-xl text-sm font-semibold transition-colors"
            style={view === v ? { background: 'var(--accent)', color: '#fff' } : { color: 'var(--muted)' }}
          >
            {v === 'chat' ? 'Chat' : 'Accountability'}
          </button>
        ))}
      </div>

      {view === 'activity' ? (
        <AgentActivity />
      ) : (
        <>
          <div className="flex min-h-[38dvh] flex-col gap-3">
            {messages.length === 0 && (
              <motion.div {...fadeUp} className="rounded-2xl p-5" style={glass.card}>
                <div className="mb-2 h-0.5 w-10 rounded-full" style={{ backgroundImage: spectral }} />
                <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Tell me what to do.</p>
                <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                  I check balances, build spending reports, set up recurring USDC payments and organise support requests. Anything that moves money waits for your approval, and every action is recorded.
                </p>
              </motion.div>
            )}
            {messages.map((m) => (
              <motion.div key={m.id} {...fadeUp} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className="max-w-[88%] rounded-2xl px-4 py-3 text-sm"
                  style={m.role === 'user' ? { background: 'var(--accent)', color: '#fff' } : { ...glass.card, color: 'var(--ink)' }}
                >
                  <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>
                  {m.proposal && (
                    <div className="mt-3 rounded-xl p-3" style={glass.inner}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-hover)' }}>
                        <ShieldCheck className="size-3.5" /> Needs your approval
                      </div>
                      <p className="mt-1 text-sm font-semibold tabular-nums">{m.proposal.amount} USDC, {FREQUENCY_LABELS[m.proposal.frequency] ?? 'once'}</p>
                      <p className="break-all text-xs" style={{ color: 'var(--muted)' }}>to {m.proposal.toLabel}</p>
                      {m.proposal.state === 'pending' && (
                        <div className="mt-3 flex gap-2">
                          <button onClick={() => void approve(m)} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold text-white" style={{ background: 'var(--accent)' }}>
                            <Check className="size-4" /> Approve and sign
                          </button>
                          <button onClick={() => reject(m)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold" style={{ ...glass.inner, color: 'var(--ink)' }}>
                            <X className="size-4" /> Reject
                          </button>
                        </div>
                      )}
                      {m.proposal.state === 'approved' && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted)' }}>
                          <Loader2 className="size-3.5 animate-spin" /> Waiting for your wallet and the network...
                        </p>
                      )}
                      {m.proposal.state === 'done' && m.proposal.txHash && (
                        <a href={buildTxExplorerUrl(ARC_CHAIN_ID, m.proposal.txHash)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--accent-hover)' }}>
                          Confirmed <ExternalLink className="size-3" />
                        </a>
                      )}
                      {m.proposal.state === 'rejected' && <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>Rejected</p>}
                      {m.proposal.state === 'failed' && <p className="mt-2 text-xs" style={{ color: 'var(--danger)' }}>{m.proposal.error ?? 'Failed'}</p>}
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <Loader2 className="size-3.5 animate-spin" /> Working on it...
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => void send(s)} disabled={busy} className="min-h-9 shrink-0 rounded-full px-3 text-xs font-medium" style={{ ...glass.pill, color: 'var(--ink)' }}>
                {s}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); void send(input) }}
            className="sticky bottom-24 z-10 mt-3 flex items-center gap-2 rounded-2xl p-2"
            style={glass.card}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Cirvia to do something..."
              aria-label="Message the agent"
              className="min-h-11 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-[var(--subtle)]"
            />
            <motion.button
              whileTap={{ scale: 0.94 }}
              transition={springs.snappy}
              type="submit"
              disabled={busy || input.trim() === ''}
              aria-label="Send"
              className="grid size-11 place-items-center rounded-xl text-white disabled:opacity-40"
              style={{ background: 'var(--accent)' }}
            >
              <Send className="size-4" />
            </motion.button>
          </form>
        </>
      )}
    </div>
  )
}
