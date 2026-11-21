import { describe, expect, it } from 'vitest';
import { REASON_MAX } from '../schemas';
import {
  DISCOUNT_REASON_PRESETS,
  discountReasonLabel,
  findDiscountReasonPreset,
} from './discount-reasons';

describe('DISCOUNT_REASON_PRESETS', () => {
  it('has unique keys and labels that fit the free-text reason column', () => {
    const keys = DISCOUNT_REASON_PRESETS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    const labels = DISCOUNT_REASON_PRESETS.flatMap((p) => [p.ar, p.en.toLowerCase()]);
    expect(new Set(labels).size).toBe(labels.length);
    for (const p of DISCOUNT_REASON_PRESETS) {
      expect(p.ar.trim()).toBe(p.ar);
      expect(p.en.trim()).toBe(p.en);
      expect(p.ar.length).toBeLessThanOrEqual(REASON_MAX);
      expect(p.en.length).toBeLessThanOrEqual(REASON_MAX);
    }
  });
});

describe('findDiscountReasonPreset', () => {
  it('matches the Arabic label exactly (after trimming)', () => {
    expect(findDiscountReasonPreset('ضيف مميز')?.key).toBe('vip_guest');
    expect(findDiscountReasonPreset('  وجبة موظف \n')?.key).toBe('staff_meal');
  });

  it('matches the English label case-insensitively', () => {
    expect(findDiscountReasonPreset('VIP guest')?.key).toBe('vip_guest');
    expect(findDiscountReasonPreset('vip GUEST')?.key).toBe('vip_guest');
    expect(findDiscountReasonPreset(' manager discretion ')?.key).toBe('manager_discretion');
  });

  it('returns null for free text, partial matches, blanks and the key itself', () => {
    expect(findDiscountReasonPreset('ضيف')).toBeNull();
    expect(findDiscountReasonPreset('ضيف مميز جدا')).toBeNull();
    expect(findDiscountReasonPreset('Birthday')).toBeNull();
    expect(findDiscountReasonPreset('')).toBeNull();
    expect(findDiscountReasonPreset('   ')).toBeNull();
    expect(findDiscountReasonPreset('vip_guest')).toBeNull();
  });
});

describe('discountReasonLabel', () => {
  it('shows a preset stored in either language in the current language', () => {
    expect(discountReasonLabel('ضيف مميز', 'en')).toBe('VIP guest');
    expect(discountReasonLabel('ضيف مميز', 'ar')).toBe('ضيف مميز');
    expect(discountReasonLabel('delay compensation', 'ar')).toBe('تعويض عن تأخير');
    expect(discountReasonLabel('Promotion', 'en')).toBe('Promotion');
  });

  it('round-trips every preset', () => {
    for (const p of DISCOUNT_REASON_PRESETS) {
      expect(discountReasonLabel(p.ar, 'en')).toBe(p.en);
      expect(discountReasonLabel(p.en, 'ar')).toBe(p.ar);
    }
  });

  it('returns any other stored text unchanged (not trimmed, not translated)', () => {
    expect(discountReasonLabel('عيد ميلاد', 'en')).toBe('عيد ميلاد');
    expect(discountReasonLabel(' Regular customer ', 'ar')).toBe(' Regular customer ');
    expect(discountReasonLabel('', 'en')).toBe('');
  });
});
