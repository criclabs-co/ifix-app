import type { AuthUser } from '../types/installment'
import type { UserAccount, UserRole } from '../types/user'
import type { Product, ProductCategory, ProductUnit } from '../types/product'
import type { Merchant } from '../types/merchant'
import type { Branch } from '../types/branch'
import type { Contract } from '../types/contract'
import type { Customer } from '../types/customer'
import type { ContractTemplate } from '../types/contractTemplate'
import { MOCK_USER_ACCOUNTS } from './mockUsers'
import { MOCK_PRODUCT_UNITS } from './mockProductUnits'

export const ROLE_LEVEL: Record<UserRole, number> = {
  staff: 1,
  branch_manager: 2,
  merchant_admin: 3,
  merchant_owner: 4,
  super_admin: 5,
}

export const ROLE_LABELS: Record<UserRole, string> = {
  staff: 'Staff',
  branch_manager: 'Branch Manager',
  merchant_admin: 'Merchant Admin',
  merchant_owner: 'Merchant Owner',
  super_admin: 'Super Admin',
}

export const ROLE_TAG_COLOR: Record<UserRole, string> = {
  staff: 'default',
  branch_manager: 'default',
  merchant_admin: 'default',
  merchant_owner: 'default',
  super_admin: 'default',
}

// Roles each actor role can create/edit/suspend/reset, per the User Account
// doc's Permission Matrix: Owner -> Owner/Admin/BM/Staff, Admin -> BM/Staff
// only (not a peer Admin), BM/Staff -> none.
const MANAGEABLE_ROLES: Record<UserRole, UserRole[]> = {
  super_admin: ['super_admin', 'merchant_owner', 'merchant_admin', 'branch_manager', 'staff'],
  merchant_owner: ['merchant_owner', 'merchant_admin', 'branch_manager', 'staff'],
  merchant_admin: ['branch_manager', 'staff'],
  branch_manager: [],
  staff: [],
}

export function isMerchantAdminOrAbove(user: AuthUser): boolean {
  return ROLE_LEVEL[user.role] >= ROLE_LEVEL.merchant_admin
}

export function toAuthUser(account: UserAccount): AuthUser {
  return {
    id: account.id,
    name: account.name,
    role: account.role,
    branch: account.branch,
    merchantId: account.merchantId,
    permittedCategories: account.permittedCategories,
  }
}

export const MOCK_USERS: AuthUser[] = MOCK_USER_ACCOUNTS.map(toAuthUser)

// Cost recovery (คืนทุน) — device cost, profit and Net Position on a
// contract and the list's Cost Recovery column: Merchant Owner and Merchant
// Admin only. Branch Managers and Staff never see it.
export function canViewCostRecovery(user: AuthUser): boolean {
  return user.role === 'merchant_owner' || user.role === 'merchant_admin'
}

export function canViewBranchFilter(user: AuthUser): boolean {
  return isMerchantAdminOrAbove(user)
}

// Where "back home" / the index route should actually land — Contracts is
// the merchant-workspace home for everyone except Super Admin (who can't
// view Contracts at all, per canViewContracts below; their own workspace
// home is the platform-level Merchants list instead). Used by the router's
// index redirect, AppLayout's own back-to-home chevrons, and every detail
// page's 403 "Back home" fallback — those all used to hardcode '/contracts',
// which was a dead end for Super Admin landing back on a page blocked for
// their own role.
export function homePath(user: AuthUser): string {
  return user.role === 'super_admin' ? '/merchants' : '/contracts'
}

// Contract permissions — per the Contract doc: merchant-scoped business
// data like Products/Units, so Super Admin (a platform-level role with no
// merchant of its own) never sees it, same explicit exclusion as
// canViewProducts. Every other role can create and view; Staff/Branch
// Manager are scoped to their own branch, Admin/Owner see the whole
// merchant (and can additionally filter by branch, per canViewBranchFilter
// above).
export function canViewContracts(user: AuthUser): boolean {
  return user.role !== 'super_admin'
}

export function canCreateContract(user: AuthUser): boolean {
  return canViewContracts(user)
}

export function scopedContractList(actor: AuthUser, all: Contract[]): Contract[] {
  if (actor.role === 'super_admin') return []
  const inMerchant = all.filter(c => c.merchantId === actor.merchantId)
  if (isMerchantAdminOrAbove(actor)) return inMerchant
  return inMerchant.filter(c => c.branch === actor.branch)
}

export function canManageContract(actor: AuthUser, contract: Contract): boolean {
  if (actor.role === 'super_admin') return false
  if (isMerchantAdminOrAbove(actor)) return actor.merchantId === contract.merchantId
  return contract.branch === actor.branch
}

// Field-level editing (device/customer/template/pricing, not just moving
// the contract through its lifecycle) — open to every role that can manage
// the contract (Staff and Branch Manager in their own branch, Merchant
// Admin/Owner across the merchant), not just its creator, as long as it
// hasn't reached a reviewer's hands: Draft, Pending Approval, and Rejected
// (edit and resubmit). Under Review is locked while a manager reviews it,
// and from Approved on the terms are final.
export function canEditContractFields(actor: AuthUser, contract: Contract): boolean {
  if (!canManageContract(actor, contract)) return false
  return contract.status === 'draft' || contract.status === 'pending_approval' || contract.status === 'rejected'
}

// Close — the way out of Rejected when the contract won't be fixed and
// resubmitted (the manager turned it down for good, the customer walked
// away). Open to anyone who can manage the contract, like the other
// lifecycle steps; only Rejected can be closed, and Closed is final.
export function canCloseContract(actor: AuthUser, contract: Contract): boolean {
  return contract.status === 'rejected' && canManageContract(actor, contract)
}

// Approval routing per the doc: Staff submissions go to Pending Approval
// and need a Branch Manager (or Admin/Owner, standing in where a branch has
// none assigned) to review; BM/Admin/Owner submissions auto-approve, so
// there's nothing for Staff to ever approve.
export function canApproveContract(user: AuthUser): boolean {
  return user.role !== 'staff' && user.role !== 'super_admin'
}

// Payment doc's own Permission Matrix: recording a payment is open to
// every role that can already manage the contract (Staff included) —
// same branch/merchant scope as canManageContract — as long as the
// contract actually has something to record against (Active or Overdue).
export function canRecordPayment(actor: AuthUser, contract: Contract): boolean {
  if (!canManageContract(actor, contract)) return false
  return contract.status === 'active' || contract.status === 'overdue'
}

// Voiding is narrower than recording: the doc excludes Staff entirely
// ("Void payment record" — BM/Admin/Owner only), and locks once the
// contract is Settled, same as canRecordPayment's own status gate would
// naturally exclude anyway (Settled isn't active/overdue) — kept explicit
// here since a future status this contract can be in (e.g. once Defaulted
// exists) might not be caught by that same active/overdue check.
export function canVoidPaymentRecord(actor: AuthUser, contract: Contract): boolean {
  if (actor.role === 'staff') return false
  if (!canManageContract(actor, contract)) return false
  return contract.status !== 'settled'
}

// Penalty doc's rework: penalty rules now live on the Contract Template
// (see canManageContractTemplates below), not a standalone settings page —
// this old helper stays only as the shared "money-adjustment" actor gate
// for the actions below (Collection Fee, Penalty Discount), all of which
// the doc puts at Admin/Owner (Branch Manager is explicitly marked TBD in
// the doc's own Permissions table — defaulted to false here, same
// conservative call as everywhere else in this app a TBD role boundary
// comes up).
function isMoneyAdjustmentActor(user: AuthUser): boolean {
  return isMerchantAdminOrAbove(user)
}

// Collection fees and penalty discounts are both locked once Settled, same
// as void/adjustment actions elsewhere in the app — nothing can touch a
// contract's money once it's fully paid off.
export function canManageCollectionFee(actor: AuthUser, contract: Contract): boolean {
  if (!isMoneyAdjustmentActor(actor)) return false
  if (!canManageContract(actor, contract)) return false
  return contract.status !== 'settled'
}

export function canAdjustPenalty(actor: AuthUser, contract: Contract): boolean {
  if (!isMoneyAdjustmentActor(actor)) return false
  if (!canManageContract(actor, contract)) return false
  return contract.status !== 'settled'
}

// Merchant-level Collection Fee toggle/amount — per the doc, "can be set at
// the merchant or branch level" by Admin/Owner; branch-level override isn't
// modeled yet (see Merchant.collectionFeeEnabled's own comment).
export function canManageCollectionFeeSettings(user: AuthUser): boolean {
  return isMerchantAdminOrAbove(user)
}

// User management permissions — per the User Account doc's matrix (see
// MANAGEABLE_ROLES): Owner manages Owner/Admin/BM/Staff, Admin manages
// BM/Staff. Branch Manager and Staff manage no one — a BM only views their
// own branch's users (canViewUserList / scopedUserList).
export function canManageUsers(user: AuthUser): boolean {
  return MANAGEABLE_ROLES[user.role].length > 0
}

export function canManageTargetUser(actor: AuthUser, target: UserAccount): boolean {
  if (actor.id === target.id) return false
  if (!MANAGEABLE_ROLES[actor.role].includes(target.role)) return false
  if (actor.role === 'super_admin') return true
  return actor.merchantId === target.merchantId
}

// Branch Manager and above can view the user list (per doc); Staff cannot.
export function canViewUserList(user: AuthUser): boolean {
  return ROLE_LEVEL[user.role] >= ROLE_LEVEL.branch_manager
}

export function scopedUserList(actor: AuthUser, all: UserAccount[]): UserAccount[] {
  if (actor.role === 'super_admin') return all
  if (actor.role === 'merchant_owner' || actor.role === 'merchant_admin') {
    return all.filter(u => u.merchantId === actor.merchantId)
  }
  if (actor.role === 'branch_manager') {
    return all.filter(u => u.merchantId === actor.merchantId && u.branch === actor.branch)
  }
  return []
}

// Roles an actor is allowed to assign when creating/inviting a user.
export function assignableRoles(actor: AuthUser): UserRole[] {
  return [...MANAGEABLE_ROLES[actor.role]].sort((a, b) => ROLE_LEVEL[b] - ROLE_LEVEL[a])
}

// Product permissions — per the Product doc's permission matrix, which has no
// Super Admin column at all: products are merchant-scoped business data and
// Super Admin (a platform-level role with no assigned merchant) doesn't
// manage them. Staff can view the catalog but never cost price or CRUD it.
export function canViewProducts(user: AuthUser): boolean {
  return user.role !== 'super_admin'
}

export function canManageProducts(user: AuthUser): boolean {
  return user.role !== 'super_admin' && ROLE_LEVEL[user.role] >= ROLE_LEVEL.branch_manager
}

export function canViewCostPrice(user: AuthUser): boolean {
  return canManageProducts(user)
}

// Staff can be restricted to a subset of categories by a BM/Admin/Owner
// ("Restrict Product Category Visibility"). An empty or absent list is the
// default and means unrestricted, so this only ever narrows the catalog for
// a Staff account that has actually been given a list.
export function permittedCategoriesFor(actor: AuthUser): ProductCategory[] | null {
  if (actor.role !== 'staff') return null
  const categories = actor.permittedCategories
  return categories && categories.length > 0 ? categories : null
}

// "View Product List — Staff/Branch Manager ✅ (Own branch)" in the doc's
// matrix: they see their assigned branch's catalog, not the merchant's.
// A SKU has no branch of its own, so its branch is wherever its units are —
// a SKU stocked only in Chiang Mai isn't part of a Khon Kaen employee's
// catalog at all, not merely a row with a zero count.
//
// A SKU with no units anywhere is the exception and stays visible: it isn't
// another branch's stock, it's nobody's, and hiding it would break the
// Branch Manager's own "Add Product" flow — a SKU they just created has no
// units yet, so it would vanish the moment they created it, before they
// could stock it.
function inBranchCatalog(actor: AuthUser, product: Product, units: ProductUnit[]): boolean {
  const forProduct = units.filter(u => u.productId === product.id)
  return forProduct.length === 0 || forProduct.some(u => u.branch === actor.branch)
}

// `includeRemoved` keeps soft-deleted SKUs in — only for reaching the units
// that belonged to them (see scopedAllUnits); every picker and catalog view
// leaves it off, since a removed SKU can't be stocked or sold again.
export function scopedProductList(
  actor: AuthUser,
  all: Product[],
  units: ProductUnit[] = MOCK_PRODUCT_UNITS,
  { includeRemoved = false }: { includeRemoved?: boolean } = {},
): Product[] {
  if (actor.role === 'super_admin') return []
  const permitted = permittedCategoriesFor(actor)
  return all.filter(p =>
    p.merchantId === actor.merchantId
    && (includeRemoved || !p.deletedAt)
    && (!permitted || permitted.includes(p.category))
    && (isMerchantAdminOrAbove(actor) || inBranchCatalog(actor, p, units)),
  )
}

// Unit permissions. The doc's matrix splits these two apart: "Assign /
// Update Product Units" is Staff ❌ / BM+ ✅, but "Generate & Print Barcode"
// is Staff ✅ (Own branch) — so Staff reach the unit list and a unit's
// detail read-only, with every write action hidden, and print from there.
export function canViewUnits(user: AuthUser): boolean {
  return canViewProducts(user)
}

export function canManageUnits(user: AuthUser): boolean {
  return canManageProducts(user)
}

// Who sees units beyond their own branch. Admin/Owner see the whole
// merchant; everyone below them is branch-scoped — the same rule
// scopedContractList uses, rather than naming branch_manager alone. Staff
// can't manage units but do read them (the catalog's Available Units count,
// a product's Units tab), and that count has to mean "available to me" or
// it sends them looking for stock sitting in another branch.
function seesWholeMerchantUnits(actor: AuthUser): boolean {
  return isMerchantAdminOrAbove(actor)
}

export function scopedUnitList(actor: AuthUser, productId: string, all: ProductUnit[]): ProductUnit[] {
  const forProduct = all.filter(u => u.productId === productId)
  if (seesWholeMerchantUnits(actor)) return forProduct
  return forProduct.filter(u => u.branch === actor.branch)
}

// Global unit list (across all products) — same merchant/branch scoping as
// scopedUnitList, just not narrowed to one product.
export function scopedAllUnits(actor: AuthUser, allUnits: ProductUnit[], allProducts: Product[]): ProductUnit[] {
  // Units of a removed SKU stay listed: removing a SKU is a soft delete of
  // the catalog entry, not of the physical units — a reserved one is still
  // committed to a contract and a sold one is still sales history.
  const merchantProductIds = new Set(scopedProductList(actor, allProducts, MOCK_PRODUCT_UNITS, { includeRemoved: true }).map(p => p.id))
  const inMerchant = allUnits.filter(u => merchantProductIds.has(u.productId))
  if (seesWholeMerchantUnits(actor)) return inMerchant
  return inMerchant.filter(u => u.branch === actor.branch)
}

// Merchant permissions — per the Merchant doc's Non-functional Requirements
// ("Only Super Admin can CRUD merchants") and Features section ("Merchant
// Owner can edit his/her merchant details"). Unlike Products/Units, this is
// platform-level data — there's no "view only" tier below management for
// Super Admin (they either are one, platform-wide, or aren't), and no actor
// below Merchant Owner ever touches merchant records at all.
export function canViewMerchantList(user: AuthUser): boolean {
  return user.role === 'super_admin'
}

export function canManageMerchants(user: AuthUser): boolean {
  return user.role === 'super_admin'
}

// Whether `actor` can edit (name/legal name/address/contract settings) or
// manage bank accounts for this specific merchant — Super Admin for any,
// Merchant Owner for their own only. Merchant Admin and below never can,
// even within their own merchant (doc names Owner specifically, not Admin).
export function canEditMerchant(actor: AuthUser, merchant: Merchant): boolean {
  if (actor.role === 'super_admin') return true
  return actor.role === 'merchant_owner' && actor.merchantId === merchant.id
}

export const canManageBankAccounts = canEditMerchant

// Counts for the Merchant list table ("number of branches, number of users").
export function merchantUserCount(merchantId: string, allUsers: UserAccount[]): number {
  return allUsers.filter(u => u.merchantId === merchantId).length
}

// Now backed by real Branch records (was a user-assigned-branch-names proxy
// before the Branch feature existed) — counts active branches only, same
// convention as a merchant's user list not counting suspended accounts out
// of the total shown elsewhere.
export function merchantBranchCount(merchantId: string, allBranches: Branch[]): number {
  return allBranches.filter(b => b.merchantId === merchantId && b.status === 'active').length
}

// Branch permissions — per the Branch doc's Features section. Unlike
// Merchant (Owner-only edit), Branch management includes Merchant Admin
// too, matching Product/Unit-tier permissions (isMerchantAdminOrAbove).
// Super Admin can create/edit/archive any branch "to help the merchant
// setup," same carve-out the doc gives Merchant creation — but reaches
// branches through Merchant Detail (they have no merchantId of their own
// to scope BranchesPage's list to), so canViewBranchList excludes them
// explicitly rather than via isMerchantAdminOrAbove's role-level ordering,
// which would otherwise also pass Super Admin (level 5 >= merchant_admin's
// 3) into a page whose own merchantId-scoped Create button would silently
// break for them — same explicit-exclusion pattern as canViewProducts.
export function canViewBranchList(user: AuthUser): boolean {
  return user.role !== 'super_admin' && isMerchantAdminOrAbove(user)
}

// General "can this actor create a branch for this merchant" check — used
// by both BranchesPage (Owner/Admin creating in their own workspace) and
// Merchant Detail's BranchesTab (Super Admin creating in whichever
// merchant they're viewing).
export function canCreateBranch(user: AuthUser): boolean {
  return user.role === 'super_admin' || isMerchantAdminOrAbove(user)
}

export function canManageBranch(actor: AuthUser, branch: Branch): boolean {
  if (actor.role === 'super_admin') return true
  return isMerchantAdminOrAbove(actor) && actor.merchantId === branch.merchantId
}

export function scopedBranchList(actor: AuthUser, all: Branch[]): Branch[] {
  if (actor.role === 'super_admin') return all
  return all.filter(b => b.merchantId === actor.merchantId)
}

// Customer permissions — per the Customer doc: merchant-scoped, same
// Super-Admin exclusion as Products/Contracts. Unlike Contracts, there's no
// branch scoping — the doc explicitly allows "Customer lookup between
// branches," so every merchant-scoped role sees the full merchant list.
// The doc's Create/Edit permission table gives every role (Staff up)
// the same access, with only deletion withheld (and withheld from
// everyone, not just Staff — this prototype has no delete action at all).
export function canViewCustomers(user: AuthUser): boolean {
  return user.role !== 'super_admin'
}

export function canManageCustomers(user: AuthUser): boolean {
  return canViewCustomers(user)
}

// The doc's real trigger is automatic ("marked as blacklisted when his/her
// contract is Overdue," Phase 2) — there's no manual-toggle permission
// documented. This prototype has no automated overdue-driven trigger
// wired up yet, so a manual override is offered instead, restricted to
// Admin/Owner as a reasonable stand-in for what would otherwise be a
// system action.
export function canManageCustomerBlacklist(user: AuthUser): boolean {
  return isMerchantAdminOrAbove(user)
}

export function scopedCustomerList(actor: AuthUser, all: Customer[]): Customer[] {
  if (actor.role === 'super_admin') return []
  return all.filter(c => c.merchantId === actor.merchantId)
}

// Contract Template permissions — per the Contract Template doc's
// Permissions table: Merchant Admin/Owner can create/edit/duplicate/
// activate/archive/set default; Staff/Branch Manager can only view Active
// templates, never Draft/Archived ones or any edit action.
//
// Super Admin is ✅ on every row, qualified "for a selected merchant" —
// they have no merchantId of their own, so they reach a merchant's
// templates from that merchant's own Detail page, which supplies the id.
// There's no canViewContractTemplates: both entry points already establish
// whose templates they are (Merchant Detail is Super-Admin-only; Workspace
// Settings is scoped to the signed-in user's merchant), so the only
// question left is whether this actor may change them.
export function canManageContractTemplates(user: AuthUser): boolean {
  return user.role === 'super_admin' || isMerchantAdminOrAbove(user)
}

// Product master data (the global Color/Storage option lists) is the mirror
// image of the merchant-scoped settings above: per the doc, "SuperAdmin
// manages the global Color and Storage options available to all merchants"
// and "Merchant Admin/Owner can select these options but cannot create new
// Color or Storage options" — so Super Admin is the only role that reaches
// this screen at all.
export function canManageProductAttributes(user: AuthUser): boolean {
  return user.role === 'super_admin'
}

// The global SKU catalog is platform data like Attributes — Super Admin
// defines the standard entries, merchants only read them when adopting one
// into their own catalog.
export function canManageCatalogProducts(user: AuthUser): boolean {
  return user.role === 'super_admin'
}

// Unit code (barcode/QR) permissions. Printing a label is a shop-floor
// action — Staff up, on any unit they can already see, so a Staff member
// tagging incoming stock doesn't need a manager. Super Admin has no units
// of their own, same exclusion as the rest of Products.
export function canPrintUnitCodes(user: AuthUser): boolean {
  return user.role !== 'super_admin'
}

// Configuring what every label looks like is the opposite: it's merchant
// settings, so it sits with the other Workspace Settings screens
// (Admin/Owner) rather than with the people doing the printing.
export function canConfigureBarcodeSettings(user: AuthUser): boolean {
  return user.role !== 'super_admin' && isMerchantAdminOrAbove(user)
}

// `selectedMerchantId` only applies to Super Admin, who browses one
// merchant at a time; every other role is pinned to their own merchant and
// ignores it. With no selection yet, Super Admin sees nothing rather than
// every merchant's templates mixed together.
export function scopedContractTemplateList(
  actor: AuthUser,
  all: ContractTemplate[],
  selectedMerchantId?: string,
): ContractTemplate[] {
  const merchantId = actor.role === 'super_admin' ? selectedMerchantId : actor.merchantId
  if (!merchantId) return []
  const inMerchant = all.filter(t => t.merchantId === merchantId)
  if (canManageContractTemplates(actor)) return inMerchant
  return inMerchant.filter(t => t.status === 'active')
}
