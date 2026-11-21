import { act, renderHook } from '@testing-library/react';
import {
  __resetDeviceClassForTests,
  classifyDevice,
  getDeviceClass,
  readDeviceMetrics,
  useDeviceClass,
} from '../lib/device-class';
import { mockDevice, mockViewport } from './utils/viewport';

const dev = (sw: number, sh: number, vw: number) =>
  classifyDevice({
    screenWidth: sw,
    screenHeight: sh,
    viewportWidth: vw,
  });

describe('classifyDevice (#141: screen decides handset, window width decides narrow)', () => {
  it.each([
    [390, 844, 390, 'handset'],
    [844, 390, 844, 'handset'],
    [360, 740, 360, 'handset'],
    [599, 1000, 1000, 'handset'],
    [600, 1000, 600, 'narrow'],
    [700, 1000, 700, 'narrow'],
    [1280, 800, 767, 'narrow'],
    [1920, 1080, 500, 'narrow'],
    [768, 1024, 768, 'ok'],
    [1280, 800, 1280, 'ok'],
    [1280, 720, 1280, 'ok'],
    [1280, 800, 800, 'ok'],
    [599.4, 1000, 1000, 'handset'],
    [767.6, 1000, 767.6, 'ok'],
  ])('screen %s x %s, window %s -> %s', (sw, sh, vw, c) => {
    expect(dev(sw, sh, vw)).toBe(c);
  });

  it('window height never matters: laptop 1280x720 and 8-inch tablet 1280x800 with short windows are ok', () => {
    const laptop = classifyDevice({ screenWidth: 1280, screenHeight: 720, viewportWidth: 1280 });
    expect(laptop).toBe('ok');
    const tablet = classifyDevice({ screenWidth: 1280, screenHeight: 800, viewportWidth: 1280 });
    expect(tablet).toBe('ok');
  });

  it('missing, non-finite or non-positive input -> ok', () => {
    expect(dev(0, 0, 390)).toBe('ok');
    expect(dev(390, 844, 0)).toBe('ok');
    expect(dev(NaN, 844, 390)).toBe('ok');
    expect(dev(Infinity, 844, 390)).toBe('ok');
    expect(dev(-1, 844, 390)).toBe('ok');
    expect(classifyDevice({})).toBe('ok');
  });
});

describe('getDeviceClass / useDeviceClass', () => {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    __resetDeviceClassForTests();
    vi.restoreAllMocks();
  });

  it('jsdom (screen 0 x 0) -> ok, metrics are read from window.screen', () => {
    __resetDeviceClassForTests();
    expect(readDeviceMetrics()).toMatchObject({ screenWidth: 0, screenHeight: 0 });
    expect(getDeviceClass()).toBe('ok');
  });

  it('laptop 1280x720 screen with a 590-high window is ok; 8-inch tablet with a 560-high window is ok', () => {
    restore = mockDevice({
      screenWidth: 1280,
      screenHeight: 720,
      viewportWidth: 1280,
      viewportHeight: 590,
    });
    __resetDeviceClassForTests();
    expect(getDeviceClass()).toBe('ok');
    restore();
    restore = mockDevice({
      screenWidth: 1280,
      screenHeight: 800,
      viewportWidth: 1280,
      viewportHeight: 560,
    });
    __resetDeviceClassForTests();
    expect(getDeviceClass()).toBe('ok');
  });

  it('follows the device live and re-renders only on a class change', () => {
    restore = mockViewport(1280, 800);
    __resetDeviceClassForTests();
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useDeviceClass();
    });
    expect(result.current).toBe('ok');
    const base = renders;
    act(() => void mockViewport(1440, 900));
    expect(renders).toBe(base);
    act(() => void mockViewport(390, 844));
    expect(result.current).toBe('handset');
    act(() => void mockViewport(700, 1000));
    expect(result.current).toBe('narrow');
    act(() => {
      mockDevice({
        screenWidth: 1920,
        screenHeight: 1080,
        viewportWidth: 500,
        viewportHeight: 900,
      });
    });
    expect(result.current).toBe('narrow');
    act(() => void mockViewport(1280, 800));
    expect(result.current).toBe('ok');
  });

  it('a height-only shrink never changes the class', () => {
    restore = mockViewport(1280, 800);
    __resetDeviceClassForTests();
    const { result } = renderHook(() => useDeviceClass());
    act(() => {
      mockDevice({
        screenWidth: 1280,
        screenHeight: 800,
        viewportWidth: 1280,
        viewportHeight: 300,
      });
    });
    expect(result.current).toBe('ok');
  });

  it('orientationchange re-reads on the next animation frame', () => {
    restore = mockViewport(1280, 800);
    __resetDeviceClassForTests();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    const { result } = renderHook(() => useDeviceClass());
    expect(result.current).toBe('ok');
    Object.defineProperty(window.screen, 'width', {
      configurable: true,
      writable: true,
      value: 390,
    });
    Object.defineProperty(window.screen, 'height', {
      configurable: true,
      writable: true,
      value: 844,
    });
    act(() => {
      window.dispatchEvent(new Event('orientationchange'));
    });
    expect(result.current).toBe('handset');
  });
});
