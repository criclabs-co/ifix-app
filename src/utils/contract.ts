import dayjs from 'dayjs'
import type { Contract, ContractPaymentRecord, FinancingTerms, ScheduleItem, CollectionFeeRecord, PenaltyAdjustment, UnboxingPhotos, DevicePhotos } from '../types/contract'
import type { Merchant } from '../types/merchant'
import type { PenaltyRule } from '../types/contractTemplate'
import { MOCK_USER_ACCOUNTS } from '../constants/mockUsers'
import { MAX_OTHER_UNBOXING_PHOTOS, unboxingPhotoCount } from '../constants/unboxingPhotos'
import { toSatang } from './calculator'

// Derived, not stored — the doc's List Contract columns (outstanding
// balance, next due, overdue days, net position) are all computable from
// `schedule`/`payments`, so there's nothing to keep in sync by hand.

// Shared "submit for approval" transition — used both by CreateContractPage
// (fresh contract, actor === creator by construction) and EditContractPage
// (Draft/Rejected edit-and-resubmit). Staff submissions go to Pending
// Approval; BM/Admin/Owner submissions auto-approve, per the doc — but only
// on a contract a manager created. A Staff-created contract always goes
// back to Pending Approval for review, even when a manager edits and
// resubmits it (see needsReview). Mutates the contract in place, matching
// how LifecycleActions' other transitions work.
export function submitContractForApproval(contract: Contract, actorId: string, actorRole: string): void {
  const now = new Date().toISOString()
  contract.submittedBy = actorId
  contract.submittedAt = now
  if (needsReview(contract, actorRole)) {
    contract.status = 'pending_approval'
  } else {
    contract.status = 'approved'
    contract.approvedBy = actorId
    contract.approvedAt = now
  }
}

// Whether submitting this contract routes it to review rather than
// approving it outright: when Staff submits it, or when Staff created it
// (a manager resubmitting a Staff contract still sends it for review).
export function needsReview(contract: Pick<Contract, 'createdBy'>, actorRole: string): boolean {
  if (actorRole === 'staff') return true
  return MOCK_USER_ACCOUNTS.find(u => u.id === contract.createdBy)?.role === 'staff'
}

// What's still owed on one schedule item — its amount less any partial
// payment or overpayment credit already applied to it (0 once paid).
export function remainingDue(item: ScheduleItem): number {
  if (item.status === 'paid' || item.status === 'paid_late') return 0
  return Math.max(0, item.amount - (item.paidAmount ?? 0) - (item.creditAmount ?? 0))
}

// Merges post-unboxing photos into the contract at activation — a slot
// that already has a photo keeps it. Extras are
// capped so the total stays within MAX_UNBOXING_PHOTOS.
export function addUnboxingPhotos(contract: Contract, photos: UnboxingPhotos, actorId: string): void {
  if (unboxingPhotoCount(photos) === 0) return
  const current = contract.unboxingPhotos ?? {}
  contract.unboxingPhotos = {
    frontScreen: current.frontScreen ?? photos.frontScreen,
    backCover: current.backCover ?? photos.backCover,
    idScreen: current.idScreen ?? photos.idScreen,
    boxContents: current.boxContents ?? photos.boxContents,
    other: [...(current.other ?? []), ...(photos.other ?? [])].slice(0, MAX_OTHER_UNBOXING_PHOTOS),
  }
  contract.unboxingPhotosUpdatedBy = actorId
  contract.unboxingPhotosUpdatedAt = new Date().toISOString()
}

// Box photos changed after creation (Device Photos tab) — added, replaced
// or removed. Optional, so any slot can change while the contract is open.
export function setBoxPhotos(contract: Contract, photos: DevicePhotos): void {
  contract.devicePhotos = { ...photos }
}

// Unboxing photos changed from the Device Photos tab — added, replaced or
// removed (activation uses addUnboxingPhotos above).
export function setUnboxingPhotos(contract: Contract, photos: UnboxingPhotos, actorId: string): void {
  contract.unboxingPhotos = { ...photos, other: photos.other?.slice(0, MAX_OTHER_UNBOXING_PHOTOS) }
  contract.unboxingPhotosUpdatedBy = actorId
  contract.unboxingPhotosUpdatedAt = new Date().toISOString()
}

// Rejected → Closed. The unit was already released back to available when
// the contract was rejected (LifecycleActions' handleReject), so there's
// nothing else to undo.
export function closeContract(contract: Contract, actorId: string): void {
  contract.status = 'closed'
  contract.closedBy = actorId
  contract.closedAt = new Date().toISOString()
}

export function getOutstandingBalance(contract: Contract): number {
  // Nothing is owed until activation, though the schedule exists earlier.
  if (!isActivated(contract)) return 0
  return contract.schedule.reduce((sum, s) => sum + remainingDue(s), 0)
}

// Total Collected: the down payment plus installment payments received.
// A voided record stays in the history but was never really collected.
export function getCollectedAmount(contract: Contract): number {
  return toSatang(contract.payments.reduce((sum, p) => sum + (p.voided ? 0 : p.amount), 0))
}

// Whole-number share of `part` in `whole`, capped at 100% — rounded down,
// so 100% only ever means the whole amount is in.
function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0
  return Math.min(100, Math.max(0, Math.floor(part / whole * 100 + 1e-9)))
}

// Payment progress: Total Collected ÷ contract value.
export function getPaymentProgress(contract: Contract): number {
  return percentOf(getCollectedAmount(contract), contract.financing.totalContractValue)
}

// Cost recovery (คืนทุน) — Merchant Owner/Admin only. Net Position =
// Total Collected − cost price decides it: below zero the shortfall is still
// needed; zero or above, the cost is recovered.
export interface CostRecovery {
  costPrice: number
  netPosition: number
  // Total Collected ÷ cost price, capped at 100%.
  recoveredPercent: number
  recovered: boolean
  // What's still needed to recover the cost (0 once recovered).
  stillNeeded: number
  // Selling price − cost price.
  deviceProfit: number
  // Contract value − selling price.
  installmentProfit: number
  // Contract value − cost price: the profit once the contract is fully paid.
  totalProfit: number
}

export function getCostRecovery(contract: Contract, costPrice: number): CostRecovery {
  const collected = getCollectedAmount(contract)
  const { devicePrice, totalContractValue } = contract.financing
  const netPosition = toSatang(collected - costPrice)
  return {
    costPrice,
    netPosition,
    recoveredPercent: percentOf(collected, costPrice),
    recovered: netPosition >= 0,
    stillNeeded: Math.max(0, -netPosition),
    deviceProfit: toSatang(devicePrice - costPrice),
    installmentProfit: toSatang(totalContractValue - devicePrice),
    totalProfit: toSatang(totalContractValue - costPrice),
  }
}

export function getNextDue(contract: Contract): ScheduleItem | undefined {
  return contract.schedule.find(s => s.status === 'due' || s.status === 'overdue')
}

// "today − the due date of the oldest unpaid item" per the doc.
export function getOverdueDays(contract: Contract): number {
  const oldestUnpaid = contract.schedule.find(s => s.status === 'overdue')
  if (!oldestUnpaid) return 0
  return Math.max(0, dayjs().diff(dayjs(oldestUnpaid.dueDate), 'day'))
}

// Real contract-number generation, per the merchant's own contractFormat/
// contractPrefix (set up in the Merchant module — see mockMerchants.ts's
// previewContractNumber, which shows what this would look like before any
// contracts exist). auto_running resets its sequence every month; random
// is a non-traceable UUID, same rule previewContractNumber documents.
export function generateContractNumber(
  merchant: Pick<Merchant, 'contractFormat' | 'contractPrefix'>,
  existingContracts: Contract[],
): string {
  if (merchant.contractFormat === 'random') {
    const uuid = crypto.randomUUID().toUpperCase()
    return merchant.contractPrefix ? `${merchant.contractPrefix}-${uuid}` : uuid
  }
  const now = dayjs()
  const yyyy = now.format('YYYY')
  const mm = now.format('MM')
  const dd = now.format('DD')
  const createdThisMonth = existingContracts.filter(c => dayjs(c.createdAt).format('YYYY-MM') === now.format('YYYY-MM')).length
  const seq = String(createdThisMonth + 1).padStart(6, '0')
  return merchant.contractPrefix ? `${merchant.contractPrefix}-${yyyy}${mm}${dd}-${seq}` : `${yyyy}${mm}${dd}-${seq}`
}

// The default First Payment Date: the 1st of the month after the contract
// is created (created 15 Dec → due 1 Jan).
export function defaultFirstPaymentDate(createdOn: dayjs.ConfigType = undefined): string {
  return dayjs(createdOn).add(1, 'month').startOf('month').format('YYYY-MM-DD')
}

// Installment due dates, monthly on the first payment date's day. A month
// without that day uses its last day, and later months go back to the
// chosen day (31 Jan → 28/29 Feb → 31 Mar → 30 Apr). Each date is counted
// from the first one, never from the month before, so a short month can't
// drag every later date earlier.
export function installmentDueDates(firstPaymentDate: string, count: number): string[] {
  const first = dayjs(firstPaymentDate)
  return Array.from({ length: count }, (_, i) => first.add(i, 'month').format('YYYY-MM-DD'))
}

function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

// The line under the First Payment Date field: how the rest follow from it.
export function firstPaymentDateHint(firstPaymentDate: string | undefined): string {
  const day = firstPaymentDate ? dayjs(firstPaymentDate).date() : 1
  return day > 28
    ? `Later installments are due on the ${ordinal(day)} of each month, or the last day of a shorter month.`
    : `Later installments are due on the ${ordinal(day)} of each month.`
}

// Whether the contract has been activated (down payment recorded). Its
// schedule exists from creation, but nothing on it is due — and nothing is
// owed — until then.
export function isActivated(contract: Pick<Contract, 'activatedAt'>): boolean {
  return !!contract.activatedAt
}

// The payment schedule as soon as the contract is created: the down
// payment (its own row, paid on the day the contract is activated) and
// then each installment on its due date. Every row is Upcoming until
// activation (buildActivationSchedule), so nothing reads as due or owed
// before the contract is live.
export function buildPlannedSchedule(financing: FinancingTerms, firstPaymentDate: string, createdOn?: string): ScheduleItem[] {
  const schedule: ScheduleItem[] = [
    { period: 0, label: 'Down Payment', dueDate: dayjs(createdOn).format('YYYY-MM-DD'), amount: financing.downPaymentAmount, paidDate: null, status: 'future' },
  ]
  installmentDueDates(firstPaymentDate, financing.paymentTermMonths).forEach((dueDate, i) => {
    schedule.push({ period: i + 1, label: `Installment ${i + 1}`, dueDate, amount: financing.installmentAmount, paidDate: null, status: 'future' })
  })
  return schedule
}

// Activation, per the doc: recording the down payment makes the contract
// live. The schedule built at creation is kept — its installment dates
// came from the First Payment Date chosen then — with the down payment
// marked paid today and the first installment now Due. (A contract with no
// schedule yet, from before schedules were built at creation, gets one
// here from the default first payment date.)
export function buildActivationSchedule(
  contract: Pick<Contract, 'financing' | 'schedule' | 'firstPaymentDate'>,
  downPaymentReceivedBy: string,
): { schedule: ScheduleItem[]; payments: ContractPaymentRecord[] } {
  const today = dayjs().format('YYYY-MM-DD')
  const planned = contract.schedule.some(s => s.period > 0)
    ? contract.schedule
    : buildPlannedSchedule(contract.financing, contract.firstPaymentDate ?? defaultFirstPaymentDate())
  const schedule: ScheduleItem[] = planned.map(item => item.period === 0
    ? { ...item, dueDate: today, paidDate: today, status: 'paid' }
    : { ...item, paidDate: null, status: item.period === 1 ? 'due' : 'future' })
  const payments: ContractPaymentRecord[] = [
    { id: `pay-${Date.now()}`, period: 0, paymentDate: today, amount: contract.financing.downPaymentAmount, method: 'transfer', receivedBy: downPaymentReceivedBy, note: 'Down payment' },
  ]
  return { schedule, payments }
}

// The single source of truth for every installment item's status and the
// contract's own status — derived fresh from the (non-voided) payment
// records each time, rather than hand-patching individual items as each
// payment/void happens. This is what makes voiding simple: mark the record
// voided and call this again, and its effect just isn't there anymore,
// with every downstream cascade (excess carryover, Settled) recomputed
// correctly instead of needing its own reversal logic.
//
// Per the doc: full/over payment → item Paid (or Paid (Late) if the
// payment date is after the due date) with any excess carrying over to
// the next item(s); a partial payment is logged but leaves the item
// Due/Overdue; the contract becomes Overdue once an unpaid item's due
// date has passed, Settled once every installment is paid, Active
// otherwise. Period 0 (the down payment) is untouched here — it's always
// paid at activation and isn't part of this recalculation.
// Fresh, deterministic penalty accrual for one schedule item — a pure
// function of "how many days past its grace period has this item's due
// date been," never a hand-incremented running total. This is what the
// Penalty doc's own non-functional requirement ("the same input data must
// always produce the same calculation result") calls for, and it's also
// what keeps voiding a payment trivially correct: nothing was ever added
// that now needs subtracting, it just gets recomputed from whatever
// payment history remains. Capped at the template snapshot's own maxCap.
export function calcAccruedPenalty(item: ScheduleItem | undefined, penalty: PenaltyRule): number {
  if (!item) return 0
  const graceEnd = dayjs(item.dueDate).add(penalty.graceDays, 'day')
  const today = dayjs()
  if (!today.isAfter(graceEnd, 'day')) return 0
  const daysOverdue = today.diff(graceEnd, 'day')
  const monthsOverdue = daysOverdue / 30
  const raw = penalty.type === 'fixed_rate'
    ? item.amount * ((penalty.ratePercent ?? 0) / 100) * monthsOverdue
    // A flat fee is charged per month (or partial month) overdue, so a
    // fee that just started its first day still owes one full month's fee.
    : Math.ceil(daysOverdue / 30) * (penalty.flatFeeAmount ?? 0)
  return Math.min(Math.round(raw), penalty.maxCap)
}

export function getActiveCollectionFeeTotal(contract: Contract): number {
  return contract.collectionFees
    .filter(f => !f.voided && !f.waived)
    .reduce((sum, f) => sum + f.amount, 0)
}

function getPenaltyDiscountTotal(contract: Contract): number {
  return contract.penaltyAdjustments
    .filter(a => !a.voided)
    .reduce((sum, a) => sum + a.amount, 0)
}

export function recalculateSchedule(contract: Contract): void {
  // No-op before activation (schedule is only ever generated at that
  // point — see buildActivationSchedule) — calling this defensively on
  // every page load, say, must never invent an "active" status for a
  // Draft/Approved/etc. contract that simply has no installments yet.
  if (!isActivated(contract) || !contract.schedule.some(s => s.period > 0)) return

  const orderedPayments = contract.payments
    .filter(p => p.period > 0 && !p.voided)
    .slice()
    .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.id.localeCompare(b.id))

  contract.schedule.forEach(item => {
    if (item.period > 0) {
      item.status = 'future'
      item.paidDate = null
      delete item.paidAmount
      delete item.creditAmount
    }
  })

  // Penalty/collection-fee targets, fixed once per call against the
  // schedule's first still-open installment — i.e. the one a fresh replay
  // would treat as "the" overdue item before any of this contract's own
  // payments are applied. A deliberate simplification for a prototype with
  // no real day-by-day ledger: only one installment is ever genuinely "the"
  // overdue one at a time in the scenarios this app needs to handle, so
  // using its due date as the basis is stable in every realistic case.
  const firstOpenIdx = contract.schedule.findIndex(s => s.period === 1)
  const penaltyBasisItem = firstOpenIdx !== -1 ? contract.schedule[firstOpenIdx] : undefined
  const penaltyTarget = calcAccruedPenalty(penaltyBasisItem, contract.template.penalty)
  const collectionFeeTarget = getActiveCollectionFeeTotal(contract)

  // Applies money to installments in order, from `idx`, partially when it
  // runs out mid-item. `dueOnly` stops at the first item that wasn't yet due
  // on the payment date (other than the one the payment started on — the
  // current Due item counts even when paid ahead of its date). Money landing
  // on an item after the same payment already settled an earlier one is
  // overflow, so it's tracked as credit rather than a direct partial payment.
  let idx = firstOpenIdx
  function applyToInstallments(amount: number, payment: ContractPaymentRecord, dueOnly: boolean, settledEarlier: boolean): { left: number; settled: boolean } {
    let left = amount
    let settled = settledEarlier
    const startIdx = idx
    while (left > 0 && idx !== -1 && idx < contract.schedule.length) {
      const item = contract.schedule[idx]
      if (dueOnly && idx !== startIdx && item.dueDate > payment.paymentDate) break
      const owed = remainingDue(item)
      const applied = Math.min(left, owed)
      left -= applied
      if (applied === owed) {
        item.status = dayjs(payment.paymentDate).isAfter(dayjs(item.dueDate), 'day') ? 'paid_late' : 'paid'
        item.paidDate = payment.paymentDate
        delete item.paidAmount
        delete item.creditAmount
        settled = true
        idx++
      } else if (settled) {
        item.creditAmount = (item.creditAmount ?? 0) + applied
      } else {
        item.paidAmount = (item.paidAmount ?? 0) + applied
      }
    }
    return { left, settled }
  }

  let penaltyPaidTotal = 0
  let collectionFeePaidTotal = 0
  for (const payment of orderedPayments) {
    // Payment Waterfall, per the Penalty doc: installment first, then
    // penalty, then collection fee — only once both of those are satisfied
    // does anything left over go forward to pre-pay future installments.
    const first = applyToInstallments(payment.amount, payment, true, false)
    let remaining = first.left
    if (remaining > 0) {
      const penaltyPayoff = Math.min(remaining, Math.max(0, penaltyTarget - penaltyPaidTotal))
      penaltyPaidTotal += penaltyPayoff
      remaining -= penaltyPayoff
    }
    if (remaining > 0) {
      const feePayoff = Math.min(remaining, Math.max(0, collectionFeeTarget - collectionFeePaidTotal))
      collectionFeePaidTotal += feePayoff
      remaining -= feePayoff
    }
    if (remaining > 0) applyToInstallments(remaining, payment, false, first.settled)
  }

  const today = dayjs().format('YYYY-MM-DD')
  let contractHasOverdue = false
  let nextUnpaidFound = false
  for (const item of contract.schedule) {
    if (item.period === 0 || item.status === 'paid' || item.status === 'paid_late') continue
    if (!nextUnpaidFound) {
      nextUnpaidFound = true
      if (item.dueDate < today) {
        item.status = 'overdue'
        contractHasOverdue = true
      } else {
        item.status = 'due'
      }
    } else {
      item.status = 'future'
    }
  }

  contract.penaltyChargedTotal = penaltyTarget
  contract.penaltyBalance = Math.max(0, penaltyTarget - penaltyPaidTotal - getPenaltyDiscountTotal(contract))
  contract.collectionFeeBalance = Math.max(0, collectionFeeTarget - collectionFeePaidTotal)

  const installments = contract.schedule.filter(s => s.period > 0)
  const allSettled = installments.length > 0 && installments.every(s => s.status === 'paid' || s.status === 'paid_late')
  if (allSettled) {
    contract.status = 'settled'
    if (!contract.settledAt) contract.settledAt = new Date().toISOString()
  } else if (contractHasOverdue) {
    contract.status = 'overdue'
  } else {
    contract.status = 'active'
  }
}

// Add a Collection Fee — per the doc, manually added by Admin/Owner against
// an overdue contract, kept as its own balance (never counted toward the
// Max Penalty Cap — see recalculateSchedule, which sums this into its own
// target entirely separately from the penalty one).
export function addCollectionFee(contract: Contract, amount: number, reason: string | undefined, actorId: string): void {
  const record: CollectionFeeRecord = {
    id: `cfee-${Date.now()}`,
    amount,
    reason,
    addedBy: actorId,
    addedAt: new Date().toISOString(),
    waived: false,
    waivedBy: null,
    waivedAt: null,
    waiveReason: null,
    voided: false,
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
  }
  contract.collectionFees.push(record)
  recalculateSchedule(contract)
}

export function waiveCollectionFee(contract: Contract, feeId: string, reason: string, actorId: string): void {
  const fee = contract.collectionFees.find(f => f.id === feeId)
  if (!fee) return
  fee.waived = true
  fee.waivedBy = actorId
  fee.waivedAt = new Date().toISOString()
  fee.waiveReason = reason
  recalculateSchedule(contract)
}

export function voidCollectionFee(contract: Contract, feeId: string, reason: string, actorId: string): void {
  const fee = contract.collectionFees.find(f => f.id === feeId)
  if (!fee) return
  fee.voided = true
  fee.voidReason = reason
  fee.voidedBy = actorId
  fee.voidedAt = new Date().toISOString()
  recalculateSchedule(contract)
}

// Penalty Discount — the doc's "Penalty Discount" adjustment. Penalty has
// no discrete record of its own to void the way a payment or collection
// fee does (it's a live-recomputed balance — see calcAccruedPenalty), so a
// discount is its own append-only record, reducing the balance by its
// amount until/unless voided.
export function addPenaltyDiscount(contract: Contract, amount: number, reason: string, actorId: string): void {
  const adjustment: PenaltyAdjustment = {
    id: `pdisc-${Date.now()}`,
    amount,
    reason,
    createdBy: actorId,
    createdAt: new Date().toISOString(),
    voided: false,
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
  }
  contract.penaltyAdjustments.push(adjustment)
  recalculateSchedule(contract)
}

export function voidPenaltyDiscount(contract: Contract, adjustmentId: string, reason: string, actorId: string): void {
  const adjustment = contract.penaltyAdjustments.find(a => a.id === adjustmentId)
  if (!adjustment) return
  adjustment.voided = true
  adjustment.voidReason = reason
  adjustment.voidedBy = actorId
  adjustment.voidedAt = new Date().toISOString()
  recalculateSchedule(contract)
}

export interface RecordPaymentInput {
  amount: number
  method: ContractPaymentRecord['method']
  paymentDate: string
  note?: string
  slipPhotos: string[]
}

// Logs a new payment record against the contract's current Due/Overdue
// item and re-derives everything from it via recalculateSchedule — see
// that function's own comment for why record+recalculate (not a bespoke
// mutation per call) is the shape this takes.
export function recordPayment(contract: Contract, input: RecordPaymentInput, actorId: string): void {
  const target = getNextDue(contract)
  contract.payments.push({
    id: `pay-${Date.now()}`,
    period: target?.period ?? 0,
    paymentDate: input.paymentDate,
    amount: input.amount,
    method: input.method,
    receivedBy: actorId,
    note: input.note,
    slipPhotos: input.slipPhotos,
  })
  recalculateSchedule(contract)
}

// Marks a record voided (kept for the audit trail, per the doc's own
// "all edits and deletions must be auditable" requirement — never actually
// removed) and re-derives the schedule without it.
export function voidPaymentRecord(contract: Contract, paymentId: string, reason: string, actorId: string): void {
  const record = contract.payments.find(p => p.id === paymentId)
  if (!record) return
  record.voided = true
  record.voidReason = reason
  record.voidedBy = actorId
  record.voidedAt = new Date().toISOString()
  recalculateSchedule(contract)
}
