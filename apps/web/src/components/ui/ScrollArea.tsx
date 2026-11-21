import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';

type Props = {
  as?: 'div' | 'main' | 'section' | 'ul';
  axis?: 'y' | 'x' | 'both';
  /** scrollTo(0, 0) whenever this changes (pass the route path). */
  resetKey?: unknown;
  className?: string;
  children: ReactNode;
  'data-testid'?: string;
} & Pick<HTMLAttributes<HTMLElement>, 'id' | 'aria-label' | 'role'>;

const AXIS = { y: 'overflow-y-auto', x: 'overflow-x-auto', both: 'overflow-auto' } as const;

/** Scroll region: contains its overscroll, thin global scrollbar, optional reset on `resetKey`. */
export const ScrollArea = forwardRef<HTMLElement, Props>(function ScrollArea(
  { as = 'div', axis = 'y', resetKey, className = '', children, ...rest },
  ref,
) {
  const el = useRef<HTMLElement>(null);
  useImperativeHandle(ref, () => el.current as HTMLElement);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    el.current?.scrollTo?.(0, 0);
  }, [resetKey]);
  const Tag = as as 'div';
  return (
    <Tag
      ref={el as RefObject<HTMLDivElement>}
      className={`min-h-0 overscroll-contain ${AXIS[axis]} ${className}`}
      {...rest}
    >
      {children}
    </Tag>
  );
});
