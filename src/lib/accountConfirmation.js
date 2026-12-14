export function buildAccountApprovalPatch() {
  return {
    status: 'Active',
    verified: 'Verified',
    barangayIdStatus: 'pb_authorized',
  }
}

export function buildAccountRejectionPatch() {
  return {
    status: 'Deactivated',
    barangayIdStatus: 'unverified',
  }
}

export async function confirmPendingAccount({ target, updateUser, addAuditEntry, showToast }) {
  if (!target) return
  const patch = buildAccountApprovalPatch()
  await updateUser(target.id, patch)
  const name = target.name || target.fullName || target.email || target.id
  addAuditEntry(`Kinumpirma at inaprubahan ang account ni ${name}`, {
    color: 'green',
    targetTable: 'users',
    targetKey: target.id,
    before: { status: target.status, role: target.role, verification: target.barangayIdStatus },
    after: patch,
  })
  showToast(`Na-approve at na-verify na ang account ni ${name}.`)
}

export async function rejectPendingAccount({ target, updateUser, addAuditEntry, showToast }) {
  if (!target) return
  const patch = buildAccountRejectionPatch()
  await updateUser(target.id, patch)
  const name = target.name || target.fullName || target.email || target.id
  addAuditEntry(`Tinanggihan ang rehistrasyon ng account ni ${name}`, {
    color: 'red',
    targetTable: 'users',
    targetKey: target.id,
    before: { status: target.status, role: target.role, verification: target.barangayIdStatus },
    after: patch,
  })
  showToast(`Tinanggihan ang account ni ${name}.`, 'error')
}
