import { Text } from 'react-native';

import { resolveAppTextStyle } from '@/constants/Typography';

type Props = {
  amount: number;
  symbol: string;
  color: string;
  size: number;
  hidden?: boolean;
  prefix?: string;
};

function formatCurrencyUnit(symbol: string): string {
  const s = symbol.trim();
  // Only append a period for the "Rs" abbreviation — never produce "$.", "€.", "£.", or "AED."
  if (/^rs$/i.test(s)) return `${s}.`;
  return s;
}

/** Same money typeface + weight as Home (medium, crisp tabular feel). */
export function MoneyFigure({ amount, symbol, color, size, hidden, prefix = '' }: Props) {
  if (hidden) {
    return (
      <Text
        style={resolveAppTextStyle({
          color,
          fontSize: size,
          fontWeight: '500',
          letterSpacing: 2,
        })}>
        ••••••
      </Text>
    );
  }
  const raw = Number.isFinite(amount) ? amount : 0;
  // Normalize -0 / sub-cent negative zero so we never display "-Rs. 0".
  const value = Math.abs(raw) < 0.005 ? 0 : raw;
  const formatted = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const sign = value < 0 ? '-' : '';
  const unit = formatCurrencyUnit(symbol);
  return (
    <Text
      style={resolveAppTextStyle({
        color,
        fontWeight: '500',
        letterSpacing: 0.15,
      })}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.65}>
      <Text
        style={resolveAppTextStyle({
          fontSize: size * 0.56,
          fontWeight: '500',
          letterSpacing: 0.05,
        })}>
        {prefix}
        {sign}
        {unit}{' '}
      </Text>
      <Text
        style={resolveAppTextStyle({
          fontSize: size,
          fontWeight: '500',
          letterSpacing: 0.25,
        })}>
        {formatted}
      </Text>
    </Text>
  );
}
