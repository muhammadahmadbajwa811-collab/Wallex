import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { MoneyFigure } from '@/components/MoneyFigure';
import { resolveAccountBrand } from '@/constants/AccountBrands';
import type { Account } from '@/constants/Banks';
import { APP_FONT_FAMILY } from '@/constants/Typography';

function kindLabel(kind: Account['kind']) {
  if (kind === 'cash') return 'Cash';
  if (kind === 'wallet') return 'Mobile Wallet';
  if (kind === 'bank') return 'Debit Card';
  return 'Account';
}

function darken(hex: string, amount = 0.22): string {
  const raw = hex.replace('#', '');
  if (raw.length !== 6) return hex;
  const num = parseInt(raw, 16);
  const r = Math.max(0, ((num >> 16) & 255) * (1 - amount));
  const g = Math.max(0, ((num >> 8) & 255) * (1 - amount));
  const b = Math.max(0, (num & 255) * (1 - amount));
  return `#${[r, g, b]
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')}`;
}

type Props = {
  account: Account;
  width: number;
  symbol: string;
  holderName: string;
  onPress?: () => void;
  onPressMenu: () => void;
  onLongPress?: () => void;
};

/** ATM / debit-style face preserving custom account names and uploaded icons. */
export function AccountAtmCard({
  account,
  width,
  symbol,
  holderName,
  onPress,
  onPressMenu,
  onLongPress,
}: Props) {
  const brand = resolveAccountBrand(account.name, account.kind);
  const height = Math.round(width * 0.58);
  const from = brand.bg;
  const to = darken(brand.bg, 0.32);
  // Preserve custom user-given names (e.g. "HBL Salary" instead of truncating to "HBL").
  const title = (account.name?.trim() || brand.label || 'Account').toUpperCase();
  const useBuiltInLogo = !account.icon_path && Boolean(brand.logo);

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${account.name}, balance ${symbol} ${account.balance}`}
      style={({ pressed }) => [
        styles.shadow,
        {
          width,
          height,
          opacity: pressed ? 0.97 : account.is_archived ? 0.88 : 1,
        },
      ]}>
      <LinearGradient
        colors={[from, to]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.card, { width, height }]}>
        <View style={styles.orbOne} />
        <View style={styles.orbTwo} />

        <View style={styles.topRow}>
          <View style={styles.brandBlock}>
            <View style={styles.brandRow}>
              {useBuiltInLogo && brand.logo ? (
                <Image source={brand.logo} style={styles.logoImg} resizeMode="contain" />
              ) : (
                <View style={styles.logoFallback}>
                  <AccountIcon
                    name={account.name}
                    kind={account.kind}
                    size={22}
                    iconPath={account.icon_path}
                  />
                </View>
              )}
              <Text style={styles.accountName} numberOfLines={1}>
                {title}
              </Text>
            </View>
            <Text style={styles.kind}>
              {account.is_archived ? 'Archived' : kindLabel(account.kind)}
              {account.is_savings ? ' · Savings' : ''}
            </Text>
          </View>

          <View style={styles.topRight}>
            <View style={styles.chip}>
              <View style={styles.chipGold} />
              <View style={styles.chipLines}>
                <View style={styles.chipLine} />
                <View style={styles.chipLine} />
                <View style={styles.chipLine} />
              </View>
            </View>
            <FontAwesome name="wifi" size={13} color="rgba(255,255,255,0.8)" style={styles.nfc} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Actions for ${account.name}`}
              hitSlop={12}
              onPress={(e) => {
                e.stopPropagation();
                onPressMenu();
              }}
              style={styles.menuHit}>
              <View style={styles.menuDot} />
              <View style={styles.menuDot} />
              <View style={styles.menuDot} />
            </Pressable>
          </View>
        </View>

        <View style={styles.mid}>
          <MoneyFigure amount={account.balance} symbol={symbol} color="#fff" size={30} />
        </View>

        <View style={styles.bottomRow}>
          <View style={styles.holderBlock}>
            <Text style={styles.holderLabel}>CARD HOLDER</Text>
            <Text style={styles.holderName} numberOfLines={1}>
              {holderName}
            </Text>
          </View>
          <View style={styles.badgeSmall}>
            {useBuiltInLogo && brand.logo ? (
              <Image source={brand.logo} style={styles.badgeLogo} resizeMode="contain" />
            ) : (
              <AccountIcon
                name={account.name}
                kind={account.kind}
                size={22}
                iconPath={account.icon_path}
              />
            )}
          </View>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shadow: {
    borderRadius: 22,
    elevation: 14,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 },
  },
  card: {
    borderRadius: 22,
    overflow: 'hidden',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
  },
  orbOne: {
    position: 'absolute',
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(255,255,255,0.1)',
    top: -56,
    right: -48,
  },
  orbTwo: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(0,0,0,0.14)',
    bottom: -36,
    left: -28,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    zIndex: 2,
  },
  brandBlock: { flex: 1, marginRight: 10, gap: 3 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoImg: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#fff',
  },
  logoFallback: {
    width: 28,
    height: 28,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeSmall: {
    width: 36,
    height: 36,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeLogo: { width: 28, height: 28, borderRadius: 12 },
  kind: {
    color: 'rgba(255,255,255,0.78)',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 36,
  },
  accountName: {
    color: '#fff',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.6,
    flexShrink: 1,
  },
  topRight: {
    alignItems: 'flex-end',
    gap: 6,
  },
  chip: {
    width: 38,
    height: 28,
    borderRadius: 6,
    backgroundColor: 'rgba(255,215,120,0.95)',
    overflow: 'hidden',
    flexDirection: 'row',
  },
  chipGold: {
    width: 11,
    backgroundColor: 'rgba(180,120,20,0.35)',
  },
  chipLines: {
    flex: 1,
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
  },
  chipLine: {
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(120,80,10,0.35)',
  },
  nfc: { transform: [{ rotate: '90deg' }], marginRight: 2 },
  menuHit: {
    flexDirection: 'row',
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  menuDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.55)',
  },
  mid: { zIndex: 2, marginTop: 10, marginBottom: 6 },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 2,
  },
  holderBlock: { flex: 1, minWidth: 0 },
  holderLabel: {
    color: 'rgba(255,255,255,0.55)',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 2,
  },
  holderName: {
    color: '#fff',
    fontFamily: APP_FONT_FAMILY,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
});
