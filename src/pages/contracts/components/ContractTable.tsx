import { ConfigProvider, Progress, Table, theme } from 'antd'
import dayjs from 'dayjs'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ColumnsType } from 'antd/es/table'
import type { Contract } from '../../../types/contract'
import type { Product } from '../../../types/product'
import { CurrencyDisplay } from '../../../components/CurrencyDisplay'
import { TableEmptyState } from '../../../components/TableEmptyState'
import { MobileTableRow } from '../../../components/MobileTableRow'
import { getOutstandingBalance, getNextDue, getOverdueDays, getCostRecovery, isActivated, remainingDue } from '../../../utils/contract'
import { StatusTag } from '../../../components/DotTag'
import { COST_RECOVERY_BADGES } from '../../../constants/statusBadges'
import { ContractStatusTag } from './ContractStatusTag'
import { JUMP_PREV_ICON, JUMP_NEXT_ICON, DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGE_SIZE_CHANGER, MOBILE_PAGINATION } from '../../../constants/paginationIcons'
import { useIsMobile } from '../../../components/useIsMobile'
import { useColumnPicker } from '../../../components/useColumnPicker'
import { withColumnMinWidths } from '../../../components/tableColumns'
import { customerName } from '../../../utils/customer'

interface Props {
  contracts: Contract[]
  products: Product[]
  showBranchColumns: boolean
  // Merchant Owner/Admin only (canViewCostRecovery) — Staff never see it.
  showCostRecovery: boolean
  search: string
}

export function ContractTable({ contracts, products, showBranchColumns, showCostRecovery, search }: Props) {
  const isMobile = useIsMobile()
  const applyColumnPicker = useColumnPicker('contracts', ['contractNumber', 'status'])
  const { token } = theme.useToken()
  const navigate = useNavigate()

  const columns: ColumnsType<Contract> = [
    {
      title: <span style={{ color: token.colorText }}>Contract No.</span>,
      dataIndex: 'contractNumber',
      key: 'contractNumber',
      fixed: 'left',
      render: (val: string) => <span style={{ color: token.colorText }}>{val}</span>,
    },
    // When it was created, for every role. Right after the number, so it's
    // in view without scrolling the table sideways. Same date format as
    // Next Due.
    {
      title: 'Created',
      key: 'createdAt',
      render: (_, c) => dayjs(c.createdAt).format('YYYY-MM-DD'),
    },
    { title: 'Customer', key: 'customer', render: (_, c) => customerName(c.customer) },
    {
      title: 'Device',
      key: 'device',
      render: (_, c) => `${c.device.brand} ${c.device.model}${c.device.storage ? ` · ${c.device.storage}` : ''}`,
    },
    {
      title: 'Outstanding',
      key: 'outstanding',
      align: 'right',
      render: (_, c) => <CurrencyDisplay amount={getOutstandingBalance(c)} />,
    },
    {
      title: 'Next Due',
      key: 'nextDue',
      render: (_, c) => {
        const next = getNextDue(c)
        if (!next) return <span style={{ color: token.colorTextDisabled }}>—</span>
        const overdueDays = getOverdueDays(c)
        return (
          <span>
            {next.dueDate} · <CurrencyDisplay amount={remainingDue(next)} />
            {overdueDays > 0 && <span style={{ color: token.colorError }}> · {overdueDays}d overdue</span>}
          </span>
        )
      },
    },
    // Cost Recovery: Net Position = Total Collected − cost price. One line,
    // so rows keep their height: a fixed-width bar (so bars line up down the
    // column and compare at a glance), the recovery % (capped at 100) and
    // what's still needed; at or above cost, the green คืนทุนแล้ว label.
    // Before the down payment nothing has been collected, so it reads "—"
    // like Next Due. Sits with the other money columns.
    ...(showCostRecovery ? [{
      title: 'Cost Recovery',
      key: 'costRecovery',
      render: (_: unknown, c: Contract) => <CostRecoveryCell contract={c} products={products} />,
    }] : []),
    ...(showBranchColumns ? [
      { title: 'Branch', dataIndex: 'branch', key: 'branch' },
    ] : []),
    // Status pinned last + fixed right, matching every other list table in
    // the app (Branch/Merchant/Product/User) — this table was the one
    // outlier with Status buried mid-row, scrolling out of view once the
    // Admin variant's extra Branch/Cost Recovery columns are added.
    { title: 'Status', key: 'status', fixed: 'right', render: (_, c) => <ContractStatusTag status={c.status} /> },
  ]

  // Mobile: the same table, but one column laying each contract out as a
  // two-line row (see MobileTableRow) — the number and status on top, the
  // customer and device below with the outstanding balance, and overdue
  // days in red when there are any. No header row or column picker there;
  // the layout is fixed.
  const mobileColumns: ColumnsType<Contract> = [{
    key: 'mobile',
    render: (_, c) => {
      const overdueDays = getOverdueDays(c)
      const device = `${c.device.brand} ${c.device.model}`
      return (
        <MobileTableRow
          primary={c.contractNumber}
          trailing={<ContractStatusTag status={c.status} />}
          secondary={<>
            {customerName(c.customer)} · {device}
            {overdueDays > 0 && <span style={{ color: token.colorError }}> · {overdueDays}d overdue</span>}
          </>}
          trailingSecondary={<CurrencyDisplay amount={getOutstandingBalance(c)} />}
        />
      )
    },
  }]

  return (
    <ConfigProvider theme={{
      components: {
        Table: {
          colorText: token.colorTextTertiary,
          headerColor: token.colorTextTertiary,
        },
      },
    }}>
      <div className="ifix-table-panel">
        {/* No top padding on mobile: it sits above the column header on
            desktop, but mobile has no header row, so it only left an empty
            strip above the first item. */}
        <div style={{ padding: isMobile ? '0 16px 16px' : 16 }}>
          <div className="ifix-panel-table" style={{ margin: '0 -16px' }}>
            <Table
              rowKey="id"
              columns={isMobile ? mobileColumns : applyColumnPicker(withColumnMinWidths(columns, 'contractNumber'))}
              showHeader={!isMobile}
              className={isMobile ? 'ifix-mobile-rows' : undefined}
              // Fixed layout on mobile so the single column is the panel's
              // width and long values truncate instead of widening the row.
              tableLayout={isMobile ? 'fixed' : undefined}
              dataSource={contracts}
              scroll={contracts.length > 0 ? (isMobile ? { y: '100%' } : { x: 'max-content', y: '100%' }) : undefined}
              onRow={record => ({
                onClick: () => navigate(`/contracts/${record.id}`),
                style: { cursor: 'pointer' },
              })}
              locale={{
                emptyText: search ? (
                  <TableEmptyState icon={<FileText size={22} strokeWidth={2.25} />} title="No contracts found" description="Try a different contract number, customer name, or serial number." />
                ) : (
                  <TableEmptyState icon={<FileText size={22} strokeWidth={2.25} />} title="No contracts yet" description="Contracts you create will show up here." />
                ),
              }}
              pagination={{
                defaultPageSize: DEFAULT_PAGE_SIZE,
                size: 'small',
                showSizeChanger: PAGE_SIZE_CHANGER,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                prevIcon: <ChevronLeft size={14} strokeWidth={2.25} />,
                nextIcon: <ChevronRight size={14} strokeWidth={2.25} />,
                jumpPrevIcon: JUMP_PREV_ICON,
                jumpNextIcon: JUMP_NEXT_ICON,
                showTotal: (total, range) => (
                  <span style={{ color: token.colorTextTertiary }}>
                    {range[0]}–{range[1]} of {total}
                  </span>
                ),
                ...(isMobile ? MOBILE_PAGINATION : {}),
              }}
            />
          </div>
        </div>
      </div>
    </ConfigProvider>
  )
}

// One contract's Cost Recovery, for the desktop column. Not on the mobile
// rows: a phone list is for finding a contract, and the contract's own Cost
// Recovery panel is a tap away. Net Position = Total Collected − cost price: below cost,
// a fixed-width bar, the recovery % (capped at 100) and what's still needed;
// at or above, the green คืนทุนแล้ว label; "—" before the down payment.
function CostRecoveryCell({ contract, products }: { contract: Contract; products: Product[] }) {
  const { token } = theme.useToken()
  if (!isActivated(contract)) return <span style={{ color: token.colorTextDisabled }}>—</span>
  const cost = products.find(p => p.id === contract.device.productId)?.costPrice ?? 0
  const r = getCostRecovery(contract, cost)
  if (r.recovered) return <StatusTag badge={COST_RECOVERY_BADGES.recovered} />
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap', minWidth: 0 }}>
      {/* Pinned width, so every bar in the column is the same length and
          they compare at a glance. */}
      <span style={{ width: 64, flex: 'none', display: 'flex' }}>
        <Progress percent={r.recoveredPercent} showInfo={false} size={[64, 6]} style={{ margin: 0, lineHeight: 0 }} />
      </span>
      <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 32, textAlign: 'right' }}>{r.recoveredPercent}%</span>
      <span style={{ color: token.colorTextSecondary, overflow: 'hidden', textOverflow: 'ellipsis' }}>· <CurrencyDisplay amount={r.stillNeeded} /> still needed</span>
    </span>
  )
}
