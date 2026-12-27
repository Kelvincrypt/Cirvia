# Cirvia

> An AI agent for your USDC on Arc. Ask in plain language, approve what matters, and keep a record of every action.

[![Live App](https://img.shields.io/badge/Live%20App-Netlify-00C7B7?style=flat-square&logo=netlify&logoColor=white)](https://cirvia.netlify.app)
[![Chain](https://img.shields.io/badge/Chain-Arc%20Mainnet%205042-blue?style=flat-square)](https://explorer.arc.io)
[![Token](https://img.shields.io/badge/Token-USDC-2775CA?style=flat-square)](https://www.circle.com/usdc)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](#license)

Built with [Arc Studio](https://studio.arc.io)

---

## What is Cirvia?

Cirvia is an agent and USDC payments app built on [Arc Mainnet](https://arc.io), a blockchain where USDC is the native gas token. Fees are paid in the same dollar you send, so there is no second token to buy and no gas price swings.

You talk to the Cirvia agent in plain language. It checks balances, builds spending reports, sets up recurring payments and organises support requests. Anything that moves money waits for your approval, and every action is written to an accountability log.

---

## The Cirvia Agent

Open the **Agent** tab and type an instruction.

| Try saying | What happens |
|---|---|
| "What is my balance?" | Reads your USDC balance onchain |
| "Spending report this month" | Totals, top recipients, failed attempts and active schedules (also today, this week, all time) |
| "Schedule 10 USDC to Mum monthly" | Prepares a schedule and shows an approval card. Your wallet signs only after you tap **Approve and sign** |
| "Pay 5 USDC to 0x... weekly" | Same flow with a pasted wallet address |
| "Show my upcoming payments" | Lists your active schedules |
| "Add contact Mum 0x..." | Saves the contact |
| "Complaint: my payment is still pending" | Files a support ticket with a category, a priority and a suggested reply. Urgent messages are escalated automatically |
| "Show the support inbox" | Lists open and escalated tickets |
| "What can you do?" | Shows the full command list |

### Accountability

The **Accountability** view inside the Agent tab records what the agent does and keeps it inside limits you set.

- **Action log:** every action with its status (done, approved, rejected, blocked, failed, or not connected) and a link to the transaction when there is one.
- **Spending permissions:** a per-payment cap and a daily cap (defaults: 50 USDC and 200 USDC, editable). The agent blocks anything over a limit and logs it as blocked.
- **Approvals:** the agent never signs on its own. Every payment needs your tap and your wallet's confirmation.
- **Performance:** actions taken, success rate, approvals, USDC committed and open support tickets.
- **Support inbox:** escalate or resolve tickets.

### What the agent does not do yet

- It is a rule-based interpreter, not a language model, so it understands the commands above rather than free-form chat.
- **Website management** and **web research** are not connected. The agent says so and logs the request.
- Chat history, the action log and the support inbox are stored in your browser only.

---

## Features

| Feature | Description |
|---|---|
| **AI Agent** | Plain-language instructions that run real tasks, with approval cards for payments |
| **Accountability** | Action log, spending limits, performance stats and a support inbox |
| **Scheduled Transfers** | Recurring USDC payments (weekly, monthly or once) for rent, subscriptions and school fees |
| **Split Payment** | Divide a USDC amount across several recipient addresses |
| **QR Payment** | A scannable code from your wallet address with an optional amount and label |
| **Contacts** | Save wallet addresses with nicknames |
| **Transaction History** | View and filter past transfers |
| **Profile** | USDC balance, schedule count, dark mode, disconnect |

---

## Smart Contract

The contract source is in `contracts/FlowPay.sol` (design notes in `contracts/FlowPay-design.md`). The contract is deployed onchain under its original name, FlowPay.

- **Arc Mainnet:** [`0x30B2A9e0b1000376A1Fb993ab092eA6D2847eC68`](https://explorer.arc.io/address/0x30B2A9e0b1000376A1Fb993ab092eA6D2847eC68)
- **Arc Testnet (older version):** [`0x2c9d68b37654e097150abd78cdc3e4460ea7bc03`](https://explorer.testnet.arc.io/address/0x2c9d68b37654e097150abd78cdc3e4460ea7bc03)
- **Functions used by the app:** `createSchedule`, `executeSchedule`, `cancelSchedule`, `getSchedule`, `scheduleCount`
- **Security:** `ReentrancyGuard`, `SafeERC20`, pausable by a two-step owner, no upgrade path, no fees. The contract never holds user funds.
- **Testing:** 80 Foundry tests. This is automated testing and an internal review, not a third-party audit. Get an independent audit before relying on it with significant funds.

---

## Tech Stack

- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, Framer Motion
- **Web3:** wagmi v2, viem, Privy (email, embedded wallet and external wallets)
- **Chain:** Arc Mainnet (chain ID 5042)
- **Token:** USDC at `0x3600000000000000000000000000000000000000`
- **Storage:** browser localStorage (contacts, schedules, history, agent log)

---

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) v1.x
- A wallet with a little USDC on Arc Mainnet (USDC pays the gas)

### Install and run

```bash
git clone https://github.com/Kelvincrypt/Arcflowpays
cd Arcflowpays
bun install
bun run dev
```

Open [http://localhost:5173](http://localhost:5173).

### Environment variables

| Variable | Purpose |
|---|---|
| `VITE_PRIVY_APP_ID` | Your Privy app ID from [dashboard.privy.io](https://dashboard.privy.io) |

Create a `.env` file in the project root:

```env
VITE_PRIVY_APP_ID=your_privy_app_id_here
```

In the Privy dashboard, add every address that serves the app (for example `http://localhost:5173` and your live URL) under **Settings, then Basics, then Allowed origins**. Without this, the wallet button never finishes loading.

### Build for production

```bash
bun run build
```

Output goes to `dist/`.

### Contract tests

```bash
forge test
```

---

## Project Structure

```
src/
├── components/
│   ├── LandingPage.tsx        # Marketing page and comparison table
│   ├── AgentChat.tsx          # Agent chat with approval cards
│   ├── AgentActivity.tsx      # Action log, limits, performance, support inbox
│   ├── ScheduledTransfers.tsx # Recurring payments
│   ├── TxHistory.tsx          # Transaction history
│   ├── Contacts.tsx           # Address book
│   ├── QRPayment.tsx          # QR code generator
│   ├── SplitPayment.tsx       # Multi-recipient splits
│   └── Profile.tsx            # Wallet info and settings
├── lib/
│   ├── agent.ts               # Instruction parsing, reports, support triage
│   ├── agentStore.ts          # Agent log, limits, tickets and chat storage
│   ├── flowpay.ts             # Contract ABI and address
│   ├── storage.ts             # localStorage helpers
│   └── privy.ts               # Privy config
├── config.ts                  # wagmi and Arc Mainnet chain config
└── App.tsx                    # Tab navigation shell
contracts/
├── FlowPay.sol                # Schedule contract
├── FlowPay-design.md          # Design document
└── test/                      # Foundry tests
docs/
└── DOCUMENTATION.md           # Full documentation
```

---

## License

MIT. Built by [Kelvin](https://x.com/kelvinethh?s=11).
