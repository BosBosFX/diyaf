import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AuthShell } from '../../components/layout/AuthShell';
import { Button } from '../../components/ui/Button';
import { logout } from '../../lib/session';
import { setSignOutTarget } from '../guards';
import { useAuthStore } from '../../stores/auth-store';

export type GateSurface = 'pos' | 'kds';

const BACK_OFFICE_ROLES = ['owner', 'admin', 'manager'];

function TabletIcon() {
  return (
    <svg
      width="48"
      height="48"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="2.5" width="16" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </svg>
  );
}

function NarrowIcon() {
  return (
    <svg
      width="48"
      height="48"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="7" width="19" height="10" rx="2.5" />
      <path d="M12 3.5a8 8 0 0 1 6 2.5M18 3v3h-3" />
    </svg>
  );
}

function Overlay({
  testId,
  surface,
  icon,
  title,
  children,
}: {
  testId: string;
  surface: GateSurface;
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${testId}-title`}
      data-testid={testId}
      data-surface={surface}
      className="fixed inset-0 z-[70] bg-ivory"
    >
      <AuthShell compact>
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="text-primary">{icon}</span>
          <h2
            id={`${testId}-title`}
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-bold text-ink outline-none"
          >
            {title}
          </h2>
          {children}
        </div>
      </AuthShell>
    </div>
  );
}

export function DeviceBlockScreen({ surface }: { surface: GateSurface }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isBo = !!user && BACK_OFFICE_ROLES.includes(user.role);

  const leaveTo = (to: string) => {
    // The guard above redirects to `to` itself (see setSignOutTarget); flushSync commits it at once.
    setSignOutTarget(to);
    void logout();
    // Always cleared once the navigation settles, so a later unrelated sign-out can't pick it up.
    void Promise.resolve(navigate(to, { replace: true, flushSync: true })).finally(() =>
      setSignOutTarget(null),
    );
  };

  let body = t('deviceGate.block.bodyBackOffice');
  let note = false;
  let primary: { label: string; testId: string; onClick: () => void };
  let secondary: typeof primary | null = null;

  const lock = {
    label: t('pos.lock'),
    testId: 'device-block-lock',
    onClick: () => leaveTo('/pin'),
  };

  if (!user) {
    primary = {
      label: t('deviceGate.block.toSignIn'),
      testId: 'device-block-signin',
      onClick: () => void navigate('/login'),
    };
  } else if (user.amr === 'pwd') {
    if (isBo) {
      primary = {
        label: t('deviceGate.block.openBackOffice'),
        testId: 'device-block-backoffice',
        onClick: () => void navigate('/admin', { replace: true }),
      };
    } else {
      body = t('deviceGate.block.bodyStaff');
      primary = {
        label: t('common.logout'),
        testId: 'device-block-logout',
        onClick: () => leaveTo('/login'),
      };
    }
  } else if (isBo) {
    note = true;
    primary = {
      label: t('deviceGate.block.openBackOffice'),
      testId: 'device-block-backoffice',
      onClick: () => leaveTo('/login'),
    };
    secondary = lock;
  } else {
    body = t('deviceGate.block.bodyStaff');
    primary = lock;
  }

  return (
    <Overlay
      testId="device-block"
      surface={surface}
      icon={<TabletIcon />}
      title={t(surface === 'kds' ? 'deviceGate.block.titleKds' : 'deviceGate.block.titlePos')}
    >
      <p className="text-lg text-ink-soft">{body}</p>
      {note && <p className="text-lg text-ink-soft">{t('deviceGate.block.passwordNote')}</p>}
      <div className="flex w-full flex-col gap-3">
        <Button size="lg" className="w-full" data-testid={primary.testId} onClick={primary.onClick}>
          {primary.label}
        </Button>
        {secondary && (
          <Button
            size="lg"
            variant="outline"
            className="w-full"
            data-testid={secondary.testId}
            onClick={secondary.onClick}
          >
            {secondary.label}
          </Button>
        )}
      </div>
    </Overlay>
  );
}

export function DeviceNarrowScreen({ surface }: { surface: GateSurface }) {
  const { t } = useTranslation();
  return (
    <Overlay
      testId="device-narrow"
      surface={surface}
      icon={<NarrowIcon />}
      title={t('deviceGate.narrow.title')}
    >
      <p className="text-lg text-ink-soft">{t('deviceGate.narrow.body')}</p>
    </Overlay>
  );
}
