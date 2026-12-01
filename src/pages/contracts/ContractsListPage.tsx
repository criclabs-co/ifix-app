import { useState } from 'react'

import { useNavigate } from 'react-router-dom'
import { useCurrentUser } from '../../contexts/AuthContext'
import { MOCK_CONTRACTS } from '../../constants/mockContracts'
import { MOCK_PRODUCTS } from '../../constants/mockProducts'
import { canCreateContract, canViewBranchFilter, canViewContracts, scopedContractList, canViewCostRecovery } from '../../constants/roles'
import { ContractTable } from './components/ContractTable'
import { ContractSearch, type ContractStatusFilter } from './components/ContractFilters'
import { contractFilterFields } from './components/contractFilterFields'
import { ListToolbar } from '../../components/ListToolbar'
import { customerName } from '../../utils/customer'
import { Callout } from '../../components/Callout'

// Real Contracts list, replacing the old "coming soon" placeholder — per
// the Contract doc's "List Contract" section: search by contract number/
// customer/phone/IMEI, filter/tab by status, and (Merchant Admin/Owner
// only) an additional branch filter + net position column. Staff and
// Branch Manager are scoped to their own branch via scopedContractList.
export function ContractsListPage() {
  const user = useCurrentUser()
  const navigate = useNavigate()
  const isAdmin = canViewBranchFilter(user)

  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<ContractStatusFilter>('all')
  const [branch, setBranch] = useState<string | undefined>()

  if (!canViewContracts(user)) {
    return (
      <Callout
        type="info"
        message="Not applicable"
        description="Contracts are scoped to a merchant workspace. Super Admin operates at the platform level."
      />
    )
  }

  const scoped = scopedContractList(user, MOCK_CONTRACTS)

  const query = search.trim().toLowerCase()
  const searched = scoped.filter(c => {
    const matchesSearch = !query ||
      c.contractNumber.toLowerCase().includes(query) ||
      customerName(c.customer).toLowerCase().includes(query) ||
      c.customer.phone.toLowerCase().includes(query) ||
      c.device.serialNumber.toLowerCase().includes(query) ||
      !!c.device.imei1?.toLowerCase().includes(query) ||
      !!c.device.imei2?.toLowerCase().includes(query)
    const matchesBranch = !branch || c.branch === branch
    return matchesSearch && matchesBranch
  })

  // Newest first, with the contracts waiting on approval at the top for
  // every role, so the list opens on what's in flight: Pending Approval
  // (not yet picked up), then Under Review (being looked at).
  const approvalRank = (c: { status: string }) =>
    c.status === 'pending_approval' ? 0 : c.status === 'under_review' ? 1 : 2
  const filtered = searched
    .filter(c => status === 'all' || c.status === status)
    .sort((a, b) => {
      const rank = approvalRank(a) - approvalRank(b)
      if (rank) return rank
      return b.createdAt.localeCompare(a.createdAt)
    })

  return (
    <div className="ifix-fill-page">
      <ListToolbar
        search={<ContractSearch value={search} onChange={setSearch} />}
        filters={contractFilterFields({
          status,
          onStatusChange: setStatus,
          showBranchFilter: isAdmin,
          branch,
          onBranchChange: setBranch,
        })}
        activeFilterCount={(status !== 'all' ? 1 : 0) + (branch ? 1 : 0)}
        onClearFilters={() => { setStatus('all'); setBranch(undefined) }}
        action={canCreateContract(user) ? { label: 'Create Contract', onClick: () => navigate('/contracts/new') } : undefined}
      />

      <ContractTable
        contracts={filtered}
        products={MOCK_PRODUCTS}
        showBranchColumns={isAdmin}
        showCostRecovery={canViewCostRecovery(user)}
        search={search}
      />
    </div>
  )
}
