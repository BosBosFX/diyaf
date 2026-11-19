import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StaffDto } from '@diyaf/shared';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { salesRepo } from '../../db/repos';
import { ApiError } from '../../lib/api-client';
import { useDeviceStore } from '../../stores/device-store';
import { PinPad } from '../auth/PinPad';
import { useApprovers } from './data';

/**
 * Manager approval (ARCHITECTURE §4): pick an owner/admin/manager, enter the PIN, local bcrypt
 * check through the sales repo. Calls `onApproved(userId)`; the caller stores it as approvedBy.
 * Reusable for discounts, cancel-after-send and refunds. Lockout is the shared PinPad's.
 */
export function ManagerPinDialog({
  open,
  title,
  onApproved,
  onClose,
}: {
  open: boolean;
  title?: string;
  onApproved: (approvedBy: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const device = useDeviceStore((s) => s.info);
  const approvers = useApprovers();
  const [picked, setPicked] = useState<StaffDto | null>(null);
  const nameOf = (u: StaffDto) => (i18n.language === 'ar' ? u.nameAr : u.nameEn);

  const close = () => {
    setPicked(null);
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} title={title ?? t('pos.approval.title')}>
      {picked ? (
        <div>
          <p className="mb-1 text-center text-xl font-bold">{nameOf(picked)}</p>
          <p className="mb-4 text-center text-ink-soft">{t('pos.approval.enterPin')}</p>
          <PinPad
            deviceKey={`approver-${device?.id ?? 'unknown'}`}
            onSubmit={async (pin) => {
              const ok = await salesRepo.verifyApproverPin(picked.id, pin);
              if (!ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid PIN');
              const id = picked.id;
              setPicked(null);
              onApproved(id);
            }}
          />
          <Button variant="ghost" className="mx-auto mt-3 flex" onClick={() => setPicked(null)}>
            {t('pos.approval.changeApprover')}
          </Button>
        </div>
      ) : (
        <div>
          <p className="mb-4 text-lg text-ink-soft">{t('pos.approval.pick')}</p>
          {approvers === undefined && <p>{t('app.loading')}</p>}
          {approvers?.length === 0 && (
            <p role="alert" className="rounded-xl bg-sand-soft px-4 py-3">
              {t('pos.approval.none')}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            {approvers?.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setPicked(u)}
                className="flex min-h-20 flex-col items-center justify-center rounded-2xl border border-line bg-white p-3 active:bg-primary-soft"
              >
                <span className="text-lg font-bold">{nameOf(u)}</span>
                <span className="text-sm text-ink-soft">{t(`roles.${u.role}`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
