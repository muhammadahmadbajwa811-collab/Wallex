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

/** Same money typeface + weight as Home (medium, not ultra-bold). */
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
  const value = Number.isFinite(amount) ? amount : 0;
  const formatted = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const sign = value < 0 ? '-' : '';
  const unit = symbol.endsWith('.') ? symbol : `${symbol}.`;
  return (
    <Text
      style={resolveAppTextStyle({
        color,
        fontWeight: '500',
        letterSpacing: 0.15,
      })}
      numberOfLines={1}
      adjustsFontSizeToFit>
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
