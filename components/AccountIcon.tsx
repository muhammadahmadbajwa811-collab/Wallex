import FontAwesome from '@expo/vector-icons/FontAwesome';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { resolveAccountBrand } from '@/constants/AccountBrands';
import type { AccountKind } from '@/constants/Banks';

type Props = {
  name: string;
  kind?: AccountKind;
  size?: number;
  style?: StyleProp<ViewStyle>;
};

function CashWalletGlyph({ size, color }: { size: number; color: string }) {
  const s = size * 0.55;
  return (
    <Svg width={s} height={s} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 7.5C3 6.12 4.12 5 5.5 5H18.5C19.88 5 21 6.12 21 7.5V16.5C21 17.88 19.88 19 18.5 19H5.5C4.12 19 3 17.88 3 16.5V7.5Z"
        stroke={color}
        strokeWidth={1.8}
        fill="none"
      />
      <Path
        d="M3 9H21"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Circle cx="16.5" cy="13.5" r="1.6" fill={color} />
      <Rect x="6" y="3.5" width="8" height="2.2" rx="1" fill={color} />
    </Svg>
  );
}

function JazzCashGlyph({ size, color }: { size: number; color: string }) {
  return (
    <Text style={{ color, fontSize: size * 0.28, fontWeight: '900', letterSpacing: -0.5 }}>
      JC
    </Text>
  );
}

export function AccountIcon({ name, kind, size = 44, style }: Props) {
  const brand = resolveAccountBrand(name, kind);
  const radius = size * 0.32;
  const n = name.trim().toLowerCase();
  const isCash =
    brand.kind === 'cash' || n === 'cash' || n.includes('my wallet') || n === 'wallet';

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: brand.bg,
        },
        style,
      ]}>
      {isCash ? (
        <CashWalletGlyph size={size} color={brand.fg} />
      ) : n.includes('jazz') ? (
        <JazzCashGlyph size={size} color={brand.fg} />
      ) : brand.kind === 'wallet' && brand.short.length <= 2 ? (
        <>
          <FontAwesome
            name="mobile"
            size={size * 0.22}
            color={brand.fg}
            style={{ opacity: 0.9, marginBottom: 1 }}
          />
          <Text
            style={{
              color: brand.fg,
              fontSize: size * 0.22,
              fontWeight: '800',
              letterSpacing: -0.3,
            }}>
            {brand.short}
          </Text>
        </>
      ) : (
        <Text
          style={{
            color: brand.fg,
            fontSize: brand.short.length > 3 ? size * 0.22 : size * 0.28,
            fontWeight: '800',
            letterSpacing: -0.4,
          }}
          numberOfLines={1}>
          {brand.short}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
