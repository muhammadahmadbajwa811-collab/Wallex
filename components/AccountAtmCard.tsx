import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { resolveAccountBrand } from '@/constants/AccountBrands';
import type { Account } from '@/constants/Banks';

function kindLabel(kind: Account['kind']) {
  if (kind === 'cash') return 'Cash';
  if (kind === 'wallet') return 'Mobile wallet';
  if (kind === 'bank') return 'Debit card';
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
  formatMoney: (n: number) => string;
  /** Name printed on the card. Falls back to the profile name. */
  holderName: string;
  onPress?: () => void;
  onPressMenu: () => void;
  onLongPress?: () => void;
};

/** ATM / debit-style face for a wallet account. */
export function AccountAtmCard({
  account,
  width,
  formatMoney,
  holderName,
  onPress,
  onPressMenu,
  onLongPress,
}: Props) {
  const brand = resolveAccountBrand(account.name, account.kind);
  const height = Math.round(width * 0.62);
  const from = brand.bg;
  const to = darken(brand.bg, 0.28);

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.shadow,
        {
          width,
          height,
          opacity: pressed ? 0.96 : account.is_archived ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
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
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: '#FFFFFF',
                  paddingHorizontal: 0,
                  paddingVertical: 0,
                  overflow: 'hidden',
                },
              ]}>
              <AccountIcon
                name={account.name}
                kind={account.kind}
                size={36}
                iconPath={account.icon_path}
              />
            </View>
            <Text style={styles.kind}>
              {account.is_archived ? 'Archived' : kindLabel(account.kind)}
              {account.is_savings ? ' · Savings' : ''}
            </Text>
            <Text style={styles.accountName} numberOfLines={1}>
              {account.name}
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Actions for ${account.name}`}
              hitSlop={10}
              onPress={onPressMenu}
              style={styles.menuBtn}>
              <FontAwesome name="ellipsis-h" size={14} color="#fff" />
            </Pressable>
          </View>
        </View>

        <View style={styles.mid}>
          <Text style={styles.balanceLabel}>
            {account.is_archived
              ? 'Archived balance'
              : account.is_savings
                ? 'Savings balance'
                : 'Available balance'}
          </Text>
          <Text style={styles.balance} numberOfLines={1} adjustsFontSizeToFit>
            {formatMoney(account.balance)}
          </Text>
        </View>

        <View style={styles.bottomRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.holderLabel}>Card holder</Text>
            <Text style={styles.holderName} numberOfLines={1}>
              {holderName}
            </Text>
          </View>
          <FontAwesome
            name={
              account.kind === 'cash'
                ? 'money'
                : account.kind === 'wallet'
                  ? 'mobile'
                  : 'credit-card'
            }
            size={22}
            color="rgba(255,255,255,0.55)"
          />
        </View>
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shadow: {
    borderRadius: 22,
    elevation: 8,
    shadowColor: '#0F1117',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  card: {
    borderRadius: 22,
    padding: 20,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  orbOne: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: 'rgba(255,255,255,0.1)',
    top: -50,
    right: -40,
  },
  orbTwo: {
    position: 'absolute',
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: 'rgba(0,0,0,0.12)',
    bottom: -30,
    left: -20,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    zIndex: 2,
  },
  brandBlock: { flex: 1, marginRight: 12, gap: 4 },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 2,
  },
  kind: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  accountName: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 13,
    fontWeight: '700',
  },
  topRight: { alignItems: 'flex-end', gap: 10 },
  chip: {
    width: 42,
    height: 32,
    borderRadius: 6,
    backgroundColor: 'rgba(255,215,120,0.85)',
    overflow: 'hidden',
    flexDirection: 'row',
  },
  chipGold: {
    width: 14,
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
  menuBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mid: { zIndex: 2, marginTop: 4 },
  balanceLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 12,
    fontWeight: '600',
  },
  balance: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.6,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    zIndex: 2,
  },
  holderLabel: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  holderName: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
    marginTop: 2,
    letterSpacing: 0.3,
  },
});
