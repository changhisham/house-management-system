import { z } from 'zod'
import { Fragment, useState } from 'react'
import { Check, MailPlus, UserX, UserCheck, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { StatusBadge } from '@/components/common/display'
import { FormDialog } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatRelative } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { supabase, unwrap } from '@/lib/supabase'
import type { Permission, Profile, Role, RoleAssignment } from '@/lib/types'
import { zOptText } from '@/lib/validation'

type ProfileRow = Profile & { role_assignments: Array<RoleAssignment & { roles: Role }> }

const inviteSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  full_name: zOptText(120),
  role_key: z.enum(['owner', 'administrator', 'finance_admin', 'maintenance_admin', 'viewer']),
  scope: z.string(),
})

export default function AdminsPage() {
  const { session, roles: myRoles } = useAuth()
  const { properties } = useProperty()
  const [invite, setInvite] = useState(false)
  const [roleFor, setRoleFor] = useState<ProfileRow | null>(null)
  const [toggle, setToggle] = useState<ProfileRow | null>(null)
  const [removeRole, setRemoveRole] = useState<RoleAssignment & { roles: Role } | null>(null)
  const isOwner = myRoles.includes('owner')

  const profiles = useRows<ProfileRow>(['profiles', 'admins'], () => supabase.from('profiles').select('*, role_assignments(*, roles(*))').order('created_at'))
  const roles = useRows<Role>(['roles'], () => supabase.from('roles').select('*').order('rank', { ascending: false }))
  const permissions = useRows<Permission>(['permissions'], () => supabase.from('permissions').select('*').order('module').order('key'))
  const rolePerms = useRows<{ role_id: string; permission_id: string }>(['role_permissions'], () => supabase.from('role_permissions').select('role_id, permission_id'))

  const sendInvite = useMut(async (v: z.infer<typeof inviteSchema>) => {
    const { data, error } = await supabase.functions.invoke('invite-admin', { body: { email: v.email, full_name: v.full_name, role_key: v.role_key, property_id: v.scope === '__all' ? null : v.scope } })
    if (error) {
      const ctx = (error as { context?: Response }).context
      const msg = ctx ? ((await ctx.json().catch(() => null)) as { error?: string } | null)?.error : null
      throw new Error(msg ?? 'Could not send the invitation.')
    }
    return data as { invited: boolean }
  }, { invalidate: [['profiles']], success: (r) => (r.invited ? 'Invitation sent' : 'Role assigned to existing account') })

  const addRole = useMut(async (v: { role_id: string; scope: string }) => {
    unwrap(await supabase.from('role_assignments').insert({ profile_id: roleFor!.id, role_id: v.role_id, property_id: v.scope === '__all' ? null : v.scope }).select())
  }, { invalidate: [['profiles'], ['auth']], success: 'Role assigned' })
  const delRole = useMut(async (ra: RoleAssignment) => { const { error } = await supabase.from('role_assignments').delete().eq('id', ra.id); if (error) throw error }, { invalidate: [['profiles'], ['auth']], success: 'Role removed' })
  const setStatus = useMut(async ({ p, status }: { p: Profile; status: Profile['status'] }) => { unwrap(await supabase.from('profiles').update({ status }).eq('id', p.id).select().single()) },
    { invalidate: [['profiles']], success: 'Account updated' })
  const togglePerm = useMut(async ({ role, perm, on }: { role: Role; perm: Permission; on: boolean }) => {
    const res = on
      ? await supabase.from('role_permissions').insert({ role_id: role.id, permission_id: perm.id })
      : await supabase.from('role_permissions').delete().eq('role_id', role.id).eq('permission_id', perm.id)
    if (res.error) throw res.error
  }, { invalidate: [['role_permissions'], ['auth']] })

  const scopeLabel = (pid: string | null) => (pid ? (properties.find((p) => p.id === pid)?.name ?? 'One property') : 'All properties')
  const roleOptions = (roles.data ?? []).filter((r) => isOwner || r.key !== 'owner').map((r) => ({ value: r.key, label: r.name }))
  const scopeOptions = [{ value: '__all', label: 'All properties' }, ...properties.map((p) => ({ value: p.id, label: p.name }))]

  const columns: Column<ProfileRow>[] = [
    { key: 'name', header: 'Administrator', primary: true, value: (p) => `${p.full_name ?? ''} ${p.email}`, cell: (p) => (
      <div><p className="font-medium">{p.full_name ?? '—'} {p.id === session?.user.id && <span className="text-xs text-muted-foreground">(you)</span>}</p><p className="text-xs text-muted-foreground">{p.email}</p></div>) },
    { key: 'roles', header: 'Roles', value: (p) => p.role_assignments.map((r) => r.roles.name).join(', '), cell: (p) => (
      <div className="flex flex-wrap gap-1">{p.role_assignments.length ? p.role_assignments.map((ra) => (
        <span key={ra.id} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs">
          {ra.roles.name}{ra.property_id && <span className="text-muted-foreground">· {scopeLabel(ra.property_id)}</span>}
          {(isOwner || ra.roles.key !== 'owner') && <button type="button" onClick={(e) => { e.stopPropagation(); setRemoveRole(ra) }} aria-label={`Remove ${ra.roles.name}`} className="text-muted-foreground hover:text-destructive"><X className="size-3" /></button>}
        </span>)) : <span className="text-xs text-muted-foreground">No role</span>}</div>) },
    { key: 'status', header: 'Status', value: (p) => p.status, cell: (p) => <StatusBadge status={p.status} /> },
    { key: 'seen', header: 'Last active', value: (p) => p.last_seen_at ?? '', cell: (p) => formatRelative(p.last_seen_at), mobileHidden: true },
    { key: 'actions', header: '', mobileHidden: true, cell: (p) => (
      <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button size="xs" variant="outline" onClick={() => setRoleFor(p)}>Add role</Button>
        {p.id !== session?.user.id && <Button size="icon-sm" variant="ghost" onClick={() => setToggle(p)} aria-label={p.status === 'disabled' ? 'Enable' : 'Disable'}>{p.status === 'disabled' ? <UserCheck /> : <UserX />}</Button>}
      </div>) },
  ]

  const modules = [...new Set((permissions.data ?? []).map((p) => p.module))]
  const has = (role: Role, perm: Permission) => (rolePerms.data ?? []).some((rp) => rp.role_id === role.id && rp.permission_id === perm.id)

  return (
    <div className="space-y-6">
      <PageHeader title="Administrators" description="Only invited administrators can sign in. There is no public registration."
        actions={<Button size="sm" onClick={() => setInvite(true)}><MailPlus /> Invite administrator</Button>} />
      <Tabs defaultValue="people">
        <TabsList><TabsTrigger value="people">People</TabsTrigger><TabsTrigger value="roles">Roles & permissions</TabsTrigger></TabsList>
        <TabsContent value="people" className="mt-4">
          <DataTable data={profiles.data} isLoading={profiles.isLoading} error={profiles.error} columns={columns} rowKey={(p) => p.id} initialSort={{ key: 'name', dir: 'asc' }}
            filters={[{ key: 'status', label: 'Status', value: (p) => p.status, options: [{ value: 'active', label: 'Active' }, { value: 'invited', label: 'Invited' }, { value: 'disabled', label: 'Disabled' }] }]} onRowClick={(p) => setRoleFor(p)} />
        </TabsContent>
        <TabsContent value="roles" className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">Owner permissions are fixed. Changes apply immediately and are recorded in the activity log.</p>
          {roles.isLoading || permissions.isLoading ? <LoadingState /> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr><th className="px-3 py-2 text-left font-medium">Permission</th>{roles.data!.map((r) => <th key={r.id} className="px-3 py-2 text-center font-medium">{r.name}</th>)}</tr>
                </thead>
                <tbody>
                  {modules.map((mod) => (
                    <Fragment key={mod}>
                      <tr className="bg-muted/20"><td colSpan={1 + roles.data!.length} className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titleCase(mod)}</td></tr>
                      {permissions.data!.filter((p) => p.module === mod).map((perm) => (
                        <tr key={perm.id} className="border-t">
                          <td className="px-3 py-2"><p>{perm.description}</p><p className="font-mono text-[11px] text-muted-foreground">{perm.key}</p></td>
                          {roles.data!.map((r) => (
                            <td key={r.id} className="px-3 py-2 text-center">
                              {r.key === 'owner' ? <Check className="mx-auto size-4 text-primary" aria-label="Granted" /> : (
                                <Checkbox checked={has(r, perm)} disabled={togglePerm.isPending} aria-label={`${r.name}: ${perm.key}`} onCheckedChange={(c) => togglePerm.mutate({ role: r, perm, on: Boolean(c) })} />
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <FormDialog open={invite} onOpenChange={setInvite} title="Invite administrator" description="They’ll receive an email link to set a password. Invitations are sent by a secure server function."
        schema={inviteSchema} onSubmit={(v) => sendInvite.mutateAsync(v)} submitLabel="Send invitation"
        fields={[
          { name: 'email', label: 'Email', type: 'email', span: 2 }, { name: 'full_name', label: 'Full name', span: 2 },
          { name: 'role_key', label: 'Role', type: 'select', options: roleOptions }, { name: 'scope', label: 'Access to', type: 'select', options: scopeOptions },
        ]}
        defaultValues={{ email: '', full_name: '', role_key: 'viewer', scope: '__all' }} />
      <FormDialog open={Boolean(roleFor)} onOpenChange={(o) => !o && setRoleFor(null)} title={`Assign role · ${roleFor?.full_name ?? roleFor?.email ?? ''}`}
        schema={z.object({ role_id: z.string().min(1, 'Choose a role'), scope: z.string() })} onSubmit={(v) => addRole.mutateAsync(v)} submitLabel="Assign"
        fields={[{ name: 'role_id', label: 'Role', type: 'select', options: (roles.data ?? []).filter((r) => isOwner || r.key !== 'owner').map((r) => ({ value: r.id, label: r.name })) }, { name: 'scope', label: 'Access to', type: 'select', options: scopeOptions }]}
        defaultValues={{ role_id: '', scope: '__all' }} />
      <ConfirmDialog open={Boolean(removeRole)} onOpenChange={(o) => !o && setRemoveRole(null)} title={`Remove ${removeRole?.roles.name} role?`} destructive confirmLabel="Remove"
        onConfirm={() => delRole.mutateAsync(removeRole!)} />
      <ConfirmDialog open={Boolean(toggle)} onOpenChange={(o) => !o && setToggle(null)} destructive={toggle?.status !== 'disabled'}
        title={toggle?.status === 'disabled' ? 'Enable this account?' : 'Disable this account?'}
        description={toggle?.status === 'disabled' ? 'They will be able to sign in again.' : 'They will lose access immediately. Their history is kept.'}
        confirmLabel={toggle?.status === 'disabled' ? 'Enable' : 'Disable'} onConfirm={() => setStatus.mutateAsync({ p: toggle!, status: toggle!.status === 'disabled' ? 'active' : 'disabled' })} />
    </div>
  )
}
