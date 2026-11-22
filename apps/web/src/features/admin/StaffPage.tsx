import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  PRIVILEGED_ROLES,
  ROLES,
  STAFF_CREDENTIAL_RULES,
  createUserBodySchema,
  staffRuleIssues,
  updateUserBodySchema,
} from '@diyaf/shared';
import { useForm } from '../../components/form/useForm';
import { useUnsavedGuard } from '../../components/form/unsaved-guard';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Switch } from '../../components/ui/Switch';
import { Table, Td, Th, Tr } from '../../components/ui/Table';
import {
  useActiveBranches,
  useBranchScope,
  useBranches,
  useIsTenantWide,
  useShowBranchColumn,
} from '../../lib/branch-scope';
import { errorMessage, serverFieldErrors } from '../../lib/errors';
import { ListCard, ListCards } from '../../components/ui/ListCard';
import { DateTime } from '../../components/ui/DateTime';
import { fieldErrors } from '../../lib/validation';
import type { Role, StaffAdminDto, UpdateUserBody } from '../../lib/types';
import { useAuthStore } from '../../stores/auth-store';
import { useBreakpoint } from '../../lib/breakpoints';
import { toast } from '../../stores/toast-store';
import { adminKeys, useStaff, useStaffWrites } from './data';
import {
  DeleteDialog,
  LoadState,
  NameFields,
  RowActions,
  SaveError,
  useDeleteFlow,
  useName,
} from './shared';

const ROLE_TONE: Record<Role, BadgeTone> = {
  owner: 'green',
  admin: 'green',
  manager: 'sand',
  cashier: 'gray',
  kitchen: 'gray',
};

const isPrivileged = (r: Role) => (PRIVILEGED_ROLES as readonly Role[]).includes(r);

export function StaffPage() {
  const { t } = useTranslation();
  const nameOf = useName();
  const phone = useBreakpoint() === 'phone';
  const me = useAuthStore((s) => s.user);
  const q = useStaff();
  const writes = useStaffWrites();
  const showBranch = useShowBranchColumn();
  const branches = useBranches();
  const branchLabel = (id: string | null) => {
    if (id === null) return t('branchScope.all');
    const b = branches.data?.find((x) => x.id === id);
    return b ? nameOf(b) : '—';
  };
  const [editing, setEditing] = useState<StaffAdminDto | 'new' | null>(null);
  const del = useDeleteFlow<StaffAdminDto>(writes.remove, 'staff.deleted');

  const toggle = async (u: StaffAdminDto, isActive: boolean) => {
    try {
      await writes.update.mutateAsync({ id: u.id, body: { version: u.version, isActive } });
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    }
  };

  // An admin cannot touch owner/admin accounts (server: 403 role_hierarchy), so don't offer it.
  const canManage = (u: StaffAdminDto) => me?.role === 'owner' || !isPrivileged(u.role);

  return (
    <div>
      <PageHeader
        title={t('pages.staff')}
        subtitle={t('staff.subtitle')}
        primaryAction={{
          label: t('staff.new'),
          onClick: () => setEditing('new'),
          hideOnPhone: q.data?.length === 0,
        }}
      />
      <LoadState isPending={q.isPending} error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.length === 0 && (
        <EmptyState
          title={t('staff.emptyTitle')}
          body={t('staff.emptyBody')}
          action={<Button onClick={() => setEditing('new')}>{t('staff.new')}</Button>}
        />
      )}
      {q.data && q.data.length > 0 && phone && (
        <ListCards ariaLabel={t('pages.staff')}>
          {q.data.map((u) => {
            const self = u.id === me?.id;
            return (
              <ListCard
                key={u.id}
                title={
                  <span className="flex items-center gap-2">
                    <span className="truncate">{nameOf(u)}</span>
                    {self && <Badge tone="sand">{t('staff.you')}</Badge>}
                  </span>
                }
                subtitle={
                  u.email ? (
                    <bdi dir="ltr">{u.email}</bdi>
                  ) : u.lastLoginAt ? (
                    <DateTime iso={u.lastLoginAt} />
                  ) : (
                    t('staff.never')
                  )
                }
                badges={
                  <>
                    <Badge tone={ROLE_TONE[u.role]}>{t(`roles.${u.role}`)}</Badge>
                    {showBranch && <Badge tone="sand">{branchLabel(u.branchId)}</Badge>}
                    {u.hasPassword && <Badge>{t('staff.password')}</Badge>}
                    {u.hasPin && <Badge>{t('staff.pin')}</Badge>}
                  </>
                }
                actions={
                  <>
                    <Switch
                      hideLabel
                      label={`${t('common.active')}: ${nameOf(u)}`}
                      checked={u.isActive}
                      disabled={self || !canManage(u)}
                      onChange={(v) => void toggle(u, v)}
                    />
                    <div className="flex-1" />
                    {canManage(u) && (
                      <RowActions
                        onEdit={() => setEditing(u)}
                        onDelete={self ? undefined : () => del.ask(u)}
                        editLabel={`${t('common.edit')}: ${nameOf(u)}`}
                        deleteLabel={`${t('common.delete')}: ${nameOf(u)}`}
                      />
                    )}
                  </>
                }
              />
            );
          })}
        </ListCards>
      )}
      {q.data && q.data.length > 0 && !phone && (
        <Table>
          <thead>
            <tr>
              <Th>{t('fields.name')}</Th>
              <Th>{t('staff.role')}</Th>
              {showBranch && <Th>{t('staff.branch')}</Th>}
              <Th>{t('staff.signIn')}</Th>
              <Th>{t('staff.lastLogin')}</Th>
              <Th>{t('common.active')}</Th>
              <Th>
                <span className="sr-only">{t('common.actions')}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((u) => {
              const self = u.id === me?.id;
              return (
                <Tr key={u.id}>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2 text-lg font-medium">
                      {nameOf(u)}
                      {self && <Badge tone="sand">{t('staff.you')}</Badge>}
                    </div>
                    {u.email && (
                      <bdi dir="ltr" className="text-sm text-ink-soft">
                        {u.email}
                      </bdi>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={ROLE_TONE[u.role]}>{t(`roles.${u.role}`)}</Badge>
                  </Td>
                  {showBranch && <Td>{branchLabel(u.branchId)}</Td>}
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {u.hasPassword && <Badge>{t('staff.password')}</Badge>}
                      {u.hasPin && <Badge>{t('staff.pin')}</Badge>}
                    </div>
                  </Td>
                  <Td className="min-w-32 text-sm text-ink-soft">
                    {u.lastLoginAt ? <DateTime iso={u.lastLoginAt} /> : t('staff.never')}
                  </Td>
                  <Td>
                    <Switch
                      hideLabel
                      label={`${t('common.active')}: ${nameOf(u)}`}
                      checked={u.isActive}
                      disabled={self || !canManage(u)}
                      onChange={(v) => void toggle(u, v)}
                    />
                  </Td>
                  <Td>
                    {canManage(u) && (
                      <RowActions
                        onEdit={() => setEditing(u)}
                        onDelete={self ? undefined : () => del.ask(u)}
                        editLabel={`${t('common.edit')}: ${nameOf(u)}`}
                        deleteLabel={`${t('common.delete')}: ${nameOf(u)}`}
                      />
                    )}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {editing && (
        <StaffForm
          key={editing === 'new' ? 'new' : editing.id}
          user={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <DeleteDialog
        flow={del}
        title={t('staff.deleteTitle')}
        body={t('staff.deleteBody', { name: del.target ? nameOf(del.target) : '' })}
      />
    </div>
  );
}

interface StaffValues extends Record<string, unknown> {
  branchId: string;
  nameAr: string;
  nameEn: string;
  role: Role;
  email: string;
  password: string;
  pin: string;
  removePin: boolean;
  isActive: boolean;
}

function StaffForm({ user, onClose }: { user?: StaffAdminDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const writes = useStaffWrites();
  const self = !!user && user.id === me?.id;
  const scope = useBranchScope();
  const allBranches = useBranches().data ?? [];
  const activeBranches = useActiveBranches();
  const tenantWide = useIsTenantWide();
  const nameOf = useName();

  const [saveError, setSaveError] = useState<unknown>(null);
  const busy = writes.create.isPending || writes.update.isPending;
  const form = useForm<StaffValues>({
    initial: {
      branchId: user ? (user.branchId ?? '') : scope.kind === 'all' ? '' : scope.branchId,
      nameAr: user?.nameAr ?? '',
      nameEn: user?.nameEn ?? '',
      role: user?.role ?? 'cashier',
      email: user?.email ?? '',
      password: '',
      pin: '',
      removePin: false,
      isActive: user?.isActive ?? true,
    },
    validate: (v) => evaluate(v).errors,
  });
  const { formRef } = form;
  const guard = useUnsavedGuard(form.dirty);
  const v = form.values;
  const { role } = v;

  const rule = STAFF_CREDENTIAL_RULES[role];
  const showLogin = rule.login !== 'forbidden';
  // Owners can grant any role; admins only the non-privileged ones.
  const roleOptions = ROLES.filter(
    (r) => me?.role === 'owner' || !isPrivileged(r) || r === user?.role,
  );

  // Tenant-wide actors with 2+ branches choose where the user works; an owner is always tenant-wide.
  const showBranchSelect = tenantWide && activeBranches.length >= 2 && role !== 'owner';
  const branchOptions = [
    ...activeBranches,
    ...allBranches.filter((b) => !b.isActive && b.id === user?.branchId),
  ];

  /** Builds the request and every validation message from the form values (one source for both). */
  function evaluate(f: StaffValues) {
    const r = STAFF_CREDENTIAL_RULES[f.role];
    const login = r.login !== 'forbidden';
    const branchSel = tenantWide && activeBranches.length >= 2 && f.role !== 'owner';
    const effectiveBranch =
      f.role === 'owner' ? null : branchSel ? f.branchId || null : (user?.branchId ?? null);
    const emailV = login ? f.email.trim() : '';
    const passV = login ? f.password : '';
    const merged = staffRuleIssues({
      role: f.role,
      branchId: effectiveBranch,
      hasEmail: emailV !== '',
      hasPassword: passV !== '' || (login && emailV !== '' && !!user?.hasPassword),
      hasPin: f.pin !== '' || (!!user?.hasPin && !f.removePin),
    });
    const issues: Record<string, string> = Object.fromEntries(
      merged.map((i) => [String(i.path[0]), t(`adminErrors.issue.${i.message}`)]),
    );
    if (user) {
      const body: UpdateUserBody = { version: user.version };
      if (f.nameAr !== user.nameAr) body.nameAr = f.nameAr;
      if (f.nameEn !== user.nameEn) body.nameEn = f.nameEn;
      if (!self && f.role !== user.role) body.role = f.role;
      if (!self && f.isActive !== user.isActive) body.isActive = f.isActive;
      if (!self && effectiveBranch !== user.branchId && (branchSel || f.role === 'owner'))
        body.branchId = effectiveBranch;
      // A role that forbids login is cleared by the server itself; don't send email/password with it.
      if (login) {
        if (emailV !== (user.email ?? '')) body.email = emailV === '' ? null : emailV;
        if (passV !== '') body.password = passV;
      }
      if (f.pin !== '') body.pin = f.pin;
      else if (f.removePin && user.hasPin) body.pin = null;
      const p = updateUserBodySchema.safeParse(body);
      return {
        errors: { ...(p.success ? {} : fieldErrors(t, p.error.issues)), ...issues },
        update: p.success ? p.data : null,
        create: null,
      };
    }
    const p = createUserBodySchema.safeParse({
      nameAr: f.nameAr,
      nameEn: f.nameEn,
      role: f.role,
      email: emailV || undefined,
      password: passV || undefined,
      pin: f.pin || undefined,
      isActive: f.isActive,
      ...(branchSel ? { branchId: f.branchId || null } : {}),
    });
    return {
      errors: { ...(p.success ? {} : fieldErrors(t, p.error.issues)), ...issues },
      update: null,
      create: p.success ? p.data : null,
    };
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (!form.submit()) return;
    const built = evaluate(v);
    try {
      if (user) {
        if (!built.update) return;
        await writes.update.mutateAsync({ id: user.id, body: built.update });
      } else {
        if (!built.create) return;
        await writes.create.mutateAsync(built.create);
      }
      toast.success({ key: user ? 'staff.updated' : 'staff.created' });
      onClose();
    } catch (err) {
      setSaveError(err);
      form.setServerErrors(serverFieldErrors(t, err));
    }
  };

  return (
    <Dialog
      open
      variant="sheet"
      onClose={onClose}
      guard={guard}
      title={t(user ? 'staff.edit' : 'staff.new')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="staff-form" busy={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="staff-form"
        ref={formRef}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <SaveError
          error={saveError}
          onReload={() => {
            void qc.invalidateQueries({ queryKey: adminKeys.users });
            onClose();
          }}
        />
        <NameFields
          idPrefix="u"
          nameAr={v.nameAr}
          nameEn={v.nameEn}
          errors={{ nameAr: form.error('nameAr') ?? '', nameEn: form.error('nameEn') ?? '' }}
          autoFocus
          onBlur={(f) => form.onBlur(f)()}
          onChange={(p) => {
            if (p.nameAr !== undefined) form.set('nameAr', p.nameAr);
            if (p.nameEn !== undefined) form.set('nameEn', p.nameEn);
          }}
        />
        <Select
          id="u-role"
          label={t('staff.role')}
          value={role}
          disabled={self}
          hint={self ? t('staff.selfRoleHint') : t(`staff.roleHint.${role}`)}
          onChange={(e) => {
            form.set('role', e.target.value as Role);
            form.set('removePin', false);
          }}
        >
          {roleOptions.map((r) => (
            <option key={r} value={r}>
              {t(`roles.${r}`)}
            </option>
          ))}
        </Select>

        {showBranchSelect && (
          <Select
            id="u-branch"
            label={t('staff.branch')}
            hint={t('staff.branchHint')}
            value={v.branchId}
            disabled={self}
            error={form.error('branchId')}
            onBlur={form.onBlur('branchId')}
            onChange={(e) => form.set('branchId', e.target.value)}
          >
            <option value="">{t('branchScope.all')}</option>
            {branchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {nameOf(b)}
              </option>
            ))}
          </Select>
        )}

        {showLogin && (
          <div className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-4">
            <p className="text-sm text-ink-soft">
              {t(rule.login === 'required' ? 'staff.loginRequired' : 'staff.loginOptional')}
            </p>
            <Input
              id="u-email"
              label={t('staff.email')}
              type="email"
              dir="ltr"
              autoComplete="off"
              value={v.email}
              error={form.error('email')}
              onBlur={form.onBlur('email')}
              onChange={(e) => form.set('email', e.target.value)}
            />
            <Input
              id="u-password"
              label={t(user?.hasPassword ? 'staff.newPassword' : 'staff.passwordLabel')}
              hint={user?.hasPassword ? t('staff.keepBlank') : t('staff.passwordHint')}
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={v.password}
              error={form.error('password')}
              onBlur={form.onBlur('password')}
              onChange={(e) => form.set('password', e.target.value)}
            />
          </div>
        )}

        <div className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-4">
          <p className="text-sm text-ink-soft">
            {t(rule.pin === 'required' ? 'staff.pinRequired' : 'staff.pinOptional')}
          </p>
          <Input
            id="u-pin"
            label={t(user?.hasPin ? 'staff.newPin' : 'staff.pinLabel')}
            hint={user?.hasPin ? t('staff.keepBlank') : t('staff.pinHint')}
            dir="ltr"
            inputMode="numeric"
            normalize="integer"
            maxDigits={6}
            autoComplete="off"
            value={v.pin}
            error={form.error('pin')}
            onBlur={form.onBlur('pin')}
            onChange={(e) => {
              form.set('pin', e.target.value);
              form.set('removePin', false);
            }}
          />
          {user?.hasPin && rule.pin === 'optional' && v.pin === '' && (
            <Switch
              checked={v.removePin}
              onChange={(r) => form.set('removePin', r)}
              label={t('staff.removePin')}
            />
          )}
        </div>
        {!showBranchSelect && form.error('branchId') && (
          <p className="text-sm text-danger">{form.error('branchId')}</p>
        )}

        <Switch
          checked={v.isActive}
          onChange={(a) => form.set('isActive', a)}
          disabled={self}
          label={t('common.active')}
        />
      </form>
    </Dialog>
  );
}
