import { Progress, Typography, theme } from 'antd'
import type { Contract } from '../../../types/contract'
import { CurrencyDisplay } from '../../../components/CurrencyDisplay'
import { StatusTag } from '../../../components/DotTag'
import { COST_RECOVERY_BADGES } from '../../../constants/statusBadges'
import { useIsMobile } from '../../../components/useIsMobile'
import {
  getCollectedAmount, getCostRecovery, getNextDue, getOutstandingBalance, getPaymentProgress, isActivated, remainingDue,
} from '../../../utils/contract'

// Payment summary — everyone who can open the contract, Staff included:
// selling price, contract value, Total Collected, Outstanding Balance with
// the next due, and payment progress (Total Collected ÷ contract value).
export function PaymentSummary({ contract }: { contract: Contract }) {
  const { token } = theme.useToken()
  const collected = getCollectedAmount(contract)
  const progress = getPaymentProgress(contract)
  const outstanding = getOutstandingBalance(contract)
  const next = getNextDue(contract)
  // Nothing left on the schedule of an activated contract.
  const paidInFull = isActivated(contract) && outstanding === 0

  return (
    <SummaryPanel title="Payment Summary">
      <StatGrid>
        <Stat label="Selling Price" value={<CurrencyDisplay amount={contract.financing.devicePrice} />} />
        <Stat
          label="Contract Value"
          value={<CurrencyDisplay amount={contract.financing.totalContractValue} />}
          note="Down payment + installments"
        />
        <Stat label="Total Collected" value={<CurrencyDisplay amount={collected} />} note="Down payment + installment payments" />
        <Stat
          label="Outstanding Balance"
          value={<CurrencyDisplay amount={outstanding} />}
          note={paidInFull
            ? 'Paid in full'
            : next
              ? <>Next due {next.dueDate} · <CurrencyDisplay amount={remainingDue(next)} /></>
              : 'No payment due yet'}
        />
      </StatGrid>
      <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>Payment progress</Typography.Text>
          <Typography.Text strong style={{ fontSize: token.fontSizeSM }}>{progress}%</Typography.Text>
        </div>
        <Progress percent={progress} showInfo={false} strokeColor={paidInFull ? token.colorSuccess : token.colorPrimary} style={{ margin: 0 }} />
      </div>
    </SummaryPanel>
  )
}

// Cost recovery (คืนทุน) — Merchant Owner/Admin only (canViewCostRecovery):
// device cost, device profit, Net Position with the recovery %, installment
// profit, and the total profit once fully paid.
export function CostRecoveryPanel({ contract, costPrice }: { contract: Contract; costPrice: number }) {
  const { token } = theme.useToken()
  const r = getCostRecovery(contract, costPrice)

  return (
    <SummaryPanel
      title="Cost Recovery"
      status={r.recovered
        ? <StatusTag badge={COST_RECOVERY_BADGES.recovered} />
        : <Typography.Text type="secondary"><CurrencyDisplay amount={r.stillNeeded} /> still needed</Typography.Text>}
    >
      <StatGrid columns={3}>
        <Stat label="Device Cost" value={<CurrencyDisplay amount={r.costPrice} />} />
        <Stat label="Device Profit" value={<CurrencyDisplay amount={r.deviceProfit} />} note="Selling price − cost price" />
        <Stat
          label="Net Position"
          value={<span style={{ color: r.recovered ? token.colorSuccess : token.colorError }}><CurrencyDisplay amount={r.netPosition} /></span>}
          note={`${r.recoveredPercent}% of cost recovered`}
        />
        <Stat label="Installment Profit" value={<CurrencyDisplay amount={r.installmentProfit} />} note="Contract value − selling price" />
        <Stat label="Total Profit When Fully Paid" value={<CurrencyDisplay amount={r.totalProfit} />} note="Contract value − cost price" />
      </StatGrid>
    </SummaryPanel>
  )
}

// Detail-view panel: title left, status right, inside the panel's own 56px
// header row (see CLAUDE.md "Panel header actions").
function SummaryPanel({ title, status, children }: { title: string; status?: React.ReactNode; children: React.ReactNode }) {
  const { token } = theme.useToken()
  return (
    <div className="ifix-table-panel" style={{ marginBottom: 16 }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        height: 56,
        padding: '0 16px',
        boxShadow: `inset 0 -0.5px 0 0 ${token.colorBorderSecondary}`,
      }}>
        <Typography.Text strong style={{ fontSize: 15 }}>{title}</Typography.Text>
        {status}
      </div>
      <div style={{ padding: 16 }}>{children}</div>
    </div>
  )
}

function StatGrid({ columns = 4, children }: { columns?: number; children: React.ReactNode }) {
  const isMobile = useIsMobile()
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${isMobile ? 2 : columns}, minmax(0, 1fr))`, gap: 16 }}>
      {children}
    </div>
  )
}

// Same label/value treatment as the Penalty tab's figures.
function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  const { token } = theme.useToken()
  return (
    <div style={{ minWidth: 0 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>{label}</Typography.Text>
      <Typography.Text strong style={{ fontSize: 18, display: 'block' }}>{value}</Typography.Text>
      {note && <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM, display: 'block' }}>{note}</Typography.Text>}
    </div>
  )
}
