import { formatMb } from './formatMb';
import { translate } from '../shared/i18n/translate';

test('formats MB below a thousand and GB above with one decimal', () => {
  expect(formatMb(940)).toEqual({ value: '940', unit: 'MB' });
  expect(formatMb(1536)).toEqual({ value: '1.5', unit: 'GB' });
});

test('a missing or negative figure reads as zero, never NaN', () => {
  expect(formatMb(Number.NaN)).toEqual({ value: '0', unit: 'MB' });
  expect(formatMb(-5)).toEqual({ value: '0', unit: 'MB' });
});

test('the catalog has the copy the dashboard renders', () => {
  for (const lang of ['vi', 'en'] as const) {
    expect(translate(lang, 'savings.barLabel', { date: '2026-10-01', mb: 90 })).toContain(
      '2026-10-01',
    );
  }
});
