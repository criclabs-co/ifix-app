import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { App, Button, Space, Tabs, Tooltip } from 'antd'
import { Pencil, FileText, Lock, CircleX } from 'lucide-react'
import { useCurrentUser } from '../../contexts/AuthContext'
import { MOCK_CONTRACTS } from '../../constants/mockContracts'
import { canCloseContract, canEditContractFields, canManageContract, canViewContracts, canViewCostRecovery, homePath, scopedContractList } from '../../constants/roles'
import { confirmCloseContract } from './components/confirmCloseContract'
import { isActivated, recalculateSchedule } from '../../utils/contract'
import { OverviewTab } from './detail/OverviewTab'
import { CustomerTab } from './detail/CustomerTab'
import { ScheduleTab } from './detail/ScheduleTab'
import { PaymentHistoryTab } from './detail/PaymentHistoryTab'
import { PenaltyTab } from './detail/PenaltyTab'
import { ContractPreviewTab } from './detail/ContractPreviewTab'
import { DevicePhotosTab } from './detail/DevicePhotosTab'
import { CostRecoveryPanel, PaymentSummary } from './detail/PaymentSummary'
import { MOCK_PRODUCTS } from '../../constants/mockProducts'
import { PhotoReminder } from './components/PhotoReminder'
import { missingPhotoSets, photosLocked } from '../../constants/unboxingPhotos'
import { LifecycleActions } from './components/LifecycleActions'
import { PageEmptyState } from '../../components/PageEmptyState'
import { MobileActionBar } from '../../components/MobileActionBar'
import { useIsMobile } from '../../components/useIsMobile'
import { hasLifecycleAction } from './components/hasLifecycleAction'

export function ContractDetailPage() {
  const { id } = useParams<{ id: string }>()
  const actor = useCurrentUser()
  const navigate = useNavigate()
  const [version, setVersion] = useState(0)
  const isMobile = useIsMobile()
  const app = App.useApp()
  const [tab, setTab] = useState('customer')
  void version // trigger re-render after mutating the mock record in place

  if (!canViewContracts(actor)) {
    return (
      <PageEmptyState
        icon={<Lock size={22} strokeWidth={2.25} />}
        title="Not applicable"
        description="Contracts are scoped to a merchant workspace. Super Admin operates at the platform level."
        action={<Button onClick={() => navigate(homePath(actor))}>Back home</Button>}
      />
    )
  }

  // scopedContractList (not a raw merchantId filter) — Staff/Branch Manager
  // are scoped to their own branch (per the doc), so this also blocks them
  // from opening another branch's contract by guessing/typing its id.
  const contract = scopedContractList(actor, MOCK_CONTRACTS).find(c => c.id === id)

  if (!contract) {
    return (
      <PageEmptyState
        icon={<FileText size={22} strokeWidth={2.25} />}
        title="Contract not found"
        action={<Button onClick={() => navigate('/contracts')}>Back to list</Button>}
      />
    )
  }

  const canManage = canManageContract(actor, contract)
  const canEditFields = canEditContractFields(actor, contract)
  const canClose = canCloseContract(actor, contract)
  // Anyone who could edit up to the moment a manager started review sees
  // Edit as locked rather than having it simply vanish, so they know why
  // they can't change anything now.
  const editLockedForReview = contract.status === 'under_review' && canManage

  // Defensive, idempotent recompute on every view (a no-op before
  // activation — see the function's own guard) — this is what makes an
  // Active contract's item flip to Overdue the moment its due date has
  // actually passed, per the doc's own non-functional requirement,
  // without needing a cron job or background check for a prototype with
  // no real backend.
  recalculateSchedule(contract)

  function refresh() {
    setVersion(v => v + 1)
  }

  // The schedule exists from creation; activation (the down payment) is
  // what makes it live — and what the unboxing photos and penalties follow.
  const activated = isActivated(contract)
  const missingPhotos = missingPhotoSets(contract, activated)
  const canAddPhotos = canManage && !photosLocked(contract)

  const confirmClose = () => confirmCloseContract(app, contract!, actor, refresh)

  function goToEdit() {
    navigate(`/contracts/${contract!.id}/edit`)
  }

  // Mobile action bar: the lifecycle step (Start Review, Reject | Approve,
  // Print Contract, …) gets the bar when there is one, with Edit behind
  // "…"; otherwise Edit is the next step itself (Draft, Rejected) and takes
  // the bar as the primary button.
  const lifecycleInBar = canManage && hasLifecycleAction(contract, actor)
  const mobileMore = [
    ...(lifecycleInBar && canEditFields ? [{ key: 'edit', label: 'Edit', icon: <Pencil size={16} strokeWidth={2.25} />, onClick: goToEdit }] : []),
    // Rejected: Edit (to resubmit) stays the primary button; Close sits
    // behind "…" as the less common way out.
    ...(canClose ? [{ key: 'close', label: 'Close Contract', icon: <CircleX size={16} strokeWidth={2.25} />, danger: true, onClick: confirmClose }] : []),
  ]
  const mobileActions = isMobile && (
    <MobileActionBar more={mobileMore}>
      {lifecycleInBar
        ? <LifecycleActions contract={contract} actor={actor} onChanged={refresh} />
        : canEditFields && (
          <Button type="primary" icon={<Pencil size={16} strokeWidth={2.25} />} onClick={goToEdit}>
            Edit
          </Button>
        )}
    </MobileActionBar>
  )

  return (
    <div>
      <OverviewTab
        contract={contract}
        notice={(missingPhotos.box || missingPhotos.unboxing) && (
          <PhotoReminder
            box={missingPhotos.box}
            unboxing={missingPhotos.unboxing}
            onUpload={canAddPhotos ? () => setTab('photos') : undefined}
          />
        )}
        // On mobile the actions move to the bar at the bottom (below).
        actions={isMobile ? null : (
          <Space size={8}>
            {canEditFields && (
              <Button icon={<Pencil size={16} strokeWidth={2.25} />} onClick={goToEdit}>
                Edit
              </Button>
            )}
            {editLockedForReview && (
              <Tooltip title="Editing is locked while a manager reviews this contract.">
                <Button icon={<Lock size={16} strokeWidth={2.25} />} disabled>
                  Edit
                </Button>
              </Tooltip>
            )}
            {canManage && <LifecycleActions contract={contract} actor={actor} onChanged={refresh} />}
          </Space>
        )}
      />

      {/* Grouped by purpose, not one tab per panel — Schedule and Payment
          History are the same "what's due / what's been paid" story, and
          Penalty + Collection Fees (PenaltyTab renders both) are their own
          concern. Overview stays outside the tabs, same as every other
          detail page's header section. */}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'customer',
            label: 'Customer',
            children: <CustomerTab customer={contract.customer} />,
          },
          {
            key: 'payments',
            label: 'Payments',
            children: (
              <>
                {/* The money at a glance, above the schedule: the payment
                    summary for everyone, cost recovery for Owner/Admin. */}
                <PaymentSummary contract={contract} />
                {canViewCostRecovery(actor) && (
                  <CostRecoveryPanel contract={contract} costPrice={MOCK_PRODUCTS.find(p => p.id === contract.device.productId)?.costPrice ?? 0} />
                )}
                <ScheduleTab contract={contract} actor={actor} onChanged={refresh} />
                <PaymentHistoryTab contract={contract} actor={actor} onChanged={refresh} />
              </>
            ),
          },
          // Box photos from creation, then (once activated — the device is
          // handed over and unboxed at the down payment) unboxing photos.
          {
            key: 'photos',
            label: 'Device Photos',
            children: <DevicePhotosTab contract={contract} actor={actor} canAdd={canAddPhotos} activated={activated} onChanged={refresh} />,
          },
          ...(activated ? [{
            key: 'penalty',
            label: 'Penalty & Fees',
            children: <PenaltyTab contract={contract} actor={actor} onChanged={refresh} />,
          }] : []),
          {
            key: 'preview',
            label: 'Contract Preview',
            children: <ContractPreviewTab contract={contract} />,
          },
        ]}
      />

      {mobileActions}
    </div>
  )
}
