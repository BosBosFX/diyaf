import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  MAX_LINE_QTY,
  buildOrderLineDraft,
  computeOrderTotals,
  isActiveOrderStatus,
  newId,
  nextLineNo,
  requiresManagerApproval,
  type ItemDto,
  type OrderAggregate,
} from '@diyaf/shared';
import { Dialog } from '../../components/ui/Dialog';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import {
  catalogRepo,
  salesRepo,
  type ItemModifierGroup,
  type SaveOrderInput,
} from '../../db/repos';
import { useAuthStore } from '../../stores/auth-store';
import { toast } from '../../stores/toast-store';
import { useCartStore } from './cart/cart-store';
import { flushDraft } from './cart/flush';
import { hasIssues, headerIssues, toLatinDigits } from './cart/validate';
import { CancelDialog } from './CancelDialog';
import { CartPanel, type CartAction } from './CartPanel';
import { useCategories, useItems, useTenant } from './data';
import { salesErrorMessage } from './errors';
import { CategoryRail, ItemGrid } from './ItemGrid';
import { ManagerPinDialog } from './ManagerPinDialog';
import { ModifierSheet, type ModifierChoice } from './ModifierSheet';
import { TableGrid } from './TableGrid';

/** Default threshold when the tenant row has not loaded yet (decision #26: 10 %). */
const DEFAULT_APPROVAL_BP = 1000;

type PersistKind = 'send' | 'hold' | 'bill' | 'pay';

interface PinRequest {
  title?: string;
  then: (approvedBy: string) => void;
}

/** /pos and /pos/order/:orderId: category rail, item grid, cart (ARCHITECTURE §11.2–11.3). */
export function SellPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { orderId: orderParam } = useParams();
  const [search] = useSearchParams();
  const tableParam = search.get('table');
  const user = useAuthStore((s) => s.user);
  const tenant = useTenant();
  const categories = useCategories();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const items = useItems(categoryId);
  const status = useCartStore((s) => s.status);
  const sentAt = useCartStore((s) => s.sentAt);

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [sheet, setSheet] = useState<{ item: ItemDto; groups: ItemModifierGroup[] } | null>(null);
  const [tablePicker, setTablePicker] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [pin, setPin] = useState<PinRequest | null>(null);

  // Latest values for the unmount flush (the session may already be cleared by Lock).
  const userId = useRef(user?.id);
  const tRef = useRef(t);
  useEffect(() => {
    userId.current = user?.id ?? userId.current;
    tRef.current = t;
  });

  const flushFailed = useCallback(
    (code: string) =>
      toast.error(
        `${tRef.current('pos.errors.draftNotSaved')}: ${tRef.current(`pos.errors.${code}`, { defaultValue: tRef.current('pos.errors.UNKNOWN') })}`,
      ),
    [],
  );

  // Initialise the cart from the route: persisted order, table draft or a fresh draft.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const cart = useCartStore.getState();
      if (orderParam && cart.orderId === orderParam && cart.expectedVersion !== null) {
        setReady(true);
        return;
      }
      const saved = await flushDraft(userId.current, flushFailed);
      if (!alive) return;
      if (!saved) {
        // The previous cart could not be saved: keep showing it (never drop a cashier's work).
        const kept = useCartStore.getState();
        if (tableParam && kept.header.type === 'dine_in' && !kept.header.tableId)
          kept.setTable(tableParam);
        setReady(true);
        return;
      }
      if (orderParam) {
        const agg = await salesRepo.getOrder(orderParam);
        if (!alive) return;
        if (!agg || !isActiveOrderStatus(agg.order.status)) {
          void navigate('/pos/orders', { replace: true });
          return;
        }
        useCartStore.getState().loadOrder(agg);
      } else {
        useCartStore
          .getState()
          .startDraft({ type: tableParam ? 'dine_in' : 'takeaway', tableId: tableParam });
      }
      setAttempted(false);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [orderParam, tableParam, navigate, flushFailed]);

  // Leaving the sell screen with a dirty draft persists it (decision #54).
  useEffect(
    () => () => {
      void flushDraft(userId.current, flushFailed);
    },
    [flushFailed],
  );

  const editable = status === null || status === 'open';

  // ── adding items ──

  const addLine = (item: ItemDto, groups: ItemModifierGroup[], choice: ModifierChoice) => {
    const cart = useCartStore.getState();
    try {
      cart.addLine(
        buildOrderLineDraft({
          id: newId(),
          lineNo: nextLineNo(cart.lines),
          item,
          groups,
          selectedModifierIds: choice.selectedModifierIds,
          qty: choice.qty,
          note: choice.note,
          createdAt: new Date().toISOString(),
          newId,
        }),
      );
    } catch (e) {
      toast.error(salesErrorMessage(t, e));
    }
  };

  const pickItem = async (item: ItemDto) => {
    if (!editable) return;
    const groups = (await catalogRepo.modifierGroupsForItem(item.id)).filter(
      (g) => g.modifiers.length > 0,
    );
    if (groups.length > 0) {
      setSheet({ item, groups });
      return;
    }
    // Plain tap on a plain item again: bump the quantity of the unsent line instead of a new row.
    const cart = useCartStore.getState();
    const same = cart.lines.find(
      (l) =>
        l.itemId === item.id &&
        l.kitchenStatus === 'pending' &&
        l.modifiers.length === 0 &&
        !l.note &&
        !l.discountType &&
        l.qty < MAX_LINE_QTY,
    );
    if (same) cart.patchLine(same.id, { qty: same.qty + 1 });
    else addLine(item, [], { selectedModifierIds: [], qty: 1, note: null });
  };
  const pickItemRef = useRef(pickItem);
  useEffect(() => {
    pickItemRef.current = pickItem;
  });
  const onPick = useCallback((item: ItemDto) => void pickItemRef.current(item), []);

  // ── persisting ──

  const needsApproval = (): boolean => {
    const s = useCartStore.getState();
    try {
      return requiresManagerApproval(
        computeOrderTotals(s.header, s.lines),
        tenant?.discountApprovalBp ?? DEFAULT_APPROVAL_BP,
      );
    } catch {
      return false; // invalid discount: the repo reports the exact error
    }
  };

  const afterPersist = (kind: PersistKind, result: OrderAggregate) => {
    const cart = useCartStore.getState();
    const id = result.order.id;
    if (kind === 'hold') {
      cart.reset();
      toast.success(t('pos.held'));
      if (orderParam || tableParam) void navigate('/pos', { replace: true });
      else cart.startDraft();
      return;
    }
    cart.loadOrder(result);
    if (kind === 'bill') {
      cart.reset();
      void navigate('/pos/tables');
    } else if (kind === 'pay') {
      void navigate(`/pos/pay/${id}`);
    } else {
      toast.success(t('pos.sentToKitchen'));
      if (orderParam !== id) void navigate(`/pos/order/${id}`, { replace: true });
    }
  };

  const persist = async (kind: PersistKind): Promise<void> => {
    const s = useCartStore.getState();
    if (!user || !s.orderId || s.lines.length === 0) return;
    const issues = headerIssues(s.header);
    if (hasIssues(issues)) {
      setAttempted(true);
      if (issues.table) setTablePicker(true);
      return;
    }
    if (needsApproval() && !s.header.discountApprovedBy) {
      setPin({
        then: (approvedBy) => {
          useCartStore.getState().setApprover(approvedBy);
          void persist(kind);
        },
      });
      return;
    }
    const input: SaveOrderInput = {
      orderId: s.orderId,
      expectedVersion: s.expectedVersion,
      header: {
        ...s.header,
        customerName: s.header.customerName?.trim() || null,
        customerPhone: s.header.customerPhone ? toLatinDigits(s.header.customerPhone.trim()) : null,
      },
      lines: s.lines,
      userId: user.id,
    };
    setBusy(true);
    try {
      const method = {
        send: 'sendToKitchen',
        hold: 'holdOrder',
        bill: 'billOrder',
        pay: 'saveOrder',
      } as const;
      afterPersist(kind, await salesRepo[method[kind]](input));
    } catch (e) {
      toast.error(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  // ── status actions ──

  const transition = async (kind: 'resume' | 'reopen') => {
    const s = useCartStore.getState();
    if (!s.orderId || s.expectedVersion === null) return;
    setBusy(true);
    try {
      const ref = { orderId: s.orderId, expectedVersion: s.expectedVersion };
      const result =
        kind === 'resume' ? await salesRepo.resumeOrder(ref) : await salesRepo.reopenOrder(ref);
      useCartStore.getState().loadOrder(result);
    } catch (e) {
      toast.error(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const leaveAfterCancel = () => {
    const cart = useCartStore.getState();
    cart.reset();
    if (orderParam || tableParam) void navigate('/pos', { replace: true });
    else cart.startDraft();
  };

  const cancelOrder = async (reason: string, approvedBy: string | null) => {
    const s = useCartStore.getState();
    if (!user || !s.orderId || s.expectedVersion === null) return;
    setBusy(true);
    try {
      await salesRepo.cancelOrder({
        orderId: s.orderId,
        expectedVersion: s.expectedVersion,
        reason,
        userId: user.id,
        approvedBy,
      });
      setCancelOpen(false);
      toast.success(t('pos.cancel.done'));
      leaveAfterCancel();
    } catch (e) {
      toast.error(salesErrorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const onAction = (a: CartAction) => {
    const s = useCartStore.getState();
    switch (a) {
      case 'send':
      case 'hold':
      case 'bill':
        void persist(a);
        break;
      case 'pay':
        if (s.status === 'billed' && s.orderId) void navigate(`/pos/pay/${s.orderId}`);
        else void persist('pay');
        break;
      case 'resume':
      case 'reopen':
        void transition(a);
        break;
      case 'cancel':
        if (s.expectedVersion === null) setClearOpen(true);
        else setCancelOpen(true);
        break;
    }
  };

  if (!ready) return <p className="p-6">{t('app.loading')}</p>;

  return (
    <div className="grid h-full grid-cols-[7.5rem_minmax(0,1fr)_23rem]">
      <CategoryRail categories={categories ?? []} activeId={categoryId} onPick={setCategoryId} />
      <section className="flex min-h-0 flex-col" aria-label={t('pos.items')}>
        {!editable && (
          <p role="status" className="m-3 mb-0 rounded-2xl bg-sand-soft px-4 py-3 text-base">
            {t(`pos.readonly.${status === 'held' ? 'held' : 'billed'}`)}
          </p>
        )}
        <div className={`min-h-0 flex-1 ${editable ? '' : 'pointer-events-none opacity-50'}`}>
          <ItemGrid items={items ?? []} onPick={onPick} />
        </div>
      </section>
      <CartPanel
        busy={busy}
        attempted={attempted}
        onAction={onAction}
        onPickTable={() => setTablePicker(true)}
      />

      {sheet && (
        <ModifierSheet
          item={sheet.item}
          groups={sheet.groups}
          onClose={() => setSheet(null)}
          onConfirm={(choice) => {
            addLine(sheet.item, sheet.groups, choice);
            setSheet(null);
          }}
        />
      )}
      {tablePicker && (
        <Dialog
          open
          variant="sheet"
          onClose={() => setTablePicker(false)}
          title={t('pos.tables.pick')}
        >
          <TableGrid
            onFree={(tb) => {
              useCartStore.getState().setTable(tb.id);
              setTablePicker(false);
            }}
          />
        </Dialog>
      )}
      {cancelOpen && (
        <CancelDialog
          busy={busy}
          needsApproval={sentAt !== null}
          onClose={() => setCancelOpen(false)}
          onConfirm={(reason) => {
            if (useCartStore.getState().sentAt !== null) {
              setPin({
                title: t('pos.cancel.approvalTitle'),
                then: (id) => void cancelOrder(reason, id),
              });
            } else {
              void cancelOrder(reason, null);
            }
          }}
        />
      )}
      <ConfirmDialog
        open={clearOpen}
        title={t('pos.clear.title')}
        body={t('pos.clear.body')}
        confirmLabel={t('pos.clear.confirm')}
        onClose={() => setClearOpen(false)}
        onConfirm={() => {
          setClearOpen(false);
          leaveAfterCancel();
        }}
      />
      <ManagerPinDialog
        open={pin !== null}
        title={pin?.title}
        onClose={() => setPin(null)}
        onApproved={(approvedBy) => {
          const req = pin;
          setPin(null);
          req?.then(approvedBy);
        }}
      />
    </div>
  );
}
