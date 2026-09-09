import FontAwesome from '@expo/vector-icons/FontAwesome';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CurrencyPickerModal } from '@/components/CurrencyPickerModal';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { Field, Label, PrimaryButton } from '@/components/ui';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import {
  createAccount,
  listAccounts,
  reconcileAccountBalance,
  roundMoney,
  updateAccount,
} from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { getCurrencyInfo, useCurrency, type CurrencyCode } from '@/lib/currency';
import { endOnboardingPreview, markOnboardingComplete } from '@/lib/onboarding';
import { updateProfile, uploadAvatar } from '@/lib/profiles';
import { paramString, showMessage } from '@/lib/uiFeedback';
import { useLanguage } from '@/lib/i18n';

const HOW_IT_WORKS_ICONS: ComponentProps<typeof FontAwesome>['name'][] = [
  'pencil',
  'credit-card',
  'handshake-o',
];

const CASH_CHIPS = [1000, 5000, 10000, 25000];

function parseOpening(raw: string): number {
  const n = Number(String(raw).replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n < 0) return 0;
  return roundMoney(n);
}

export default function OnboardingScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { t } = useLanguage();
  const { currency, setCurrency, formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ preview?: string | string[] }>();
  const preview = paramString(params.preview) === '1';

  const HOW_IT_WORKS = [
    {
      title: t('onboarding.how.spendTitle'),
      body: t('onboarding.how.spendBody'),
      icon: HOW_IT_WORKS_ICONS[0]!,
    },
    {
      title: t('onboarding.how.walletTitle'),
      body: t('onboarding.how.walletBody'),
      icon: HOW_IT_WORKS_ICONS[1]!,
    },
    {
      title: t('onboarding.how.loansTitle'),
      body: t('onboarding.how.loansBody'),
      icon: HOW_IT_WORKS_ICONS[2]!,
    },
  ];

  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(
    user?.user_metadata?.full_name?.trim?.() ||
      user?.user_metadata?.name?.trim?.() ||
      ''
  );
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [opening, setOpening] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  const currencyInfo = getCurrencyInfo(currency);

  function validateProfile(): { name: string; phoneVal: string; ageVal: number | null } | null {
    setProfileError(null);
    const name = displayName.trim();
    const phoneVal = phone.trim();
    const digits = phoneVal.replace(/\D/g, '');

    if (!isGuest) {
      if (!name) {
        setProfileError('Name is required.');
        return null;
      }
      if (digits.length < 7 || digits.length > 15) {
        setProfileError('Enter a valid phone number (7–15 digits, any country).');
        return null;
      }
    }

    let ageVal: number | null = null;
    if (age.trim()) {
      const n = Number(age.trim());
      if (!Number.isInteger(n) || n < 13 || n > 120) {
        setProfileError('Age is optional. If you add it, use 13–120.');
        return null;
      }
      ageVal = n;
    }

    return { name, phoneVal, ageVal };
  }

  async function onPickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showMessage('Permission needed', 'Allow photo access to set a profile picture.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.55,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    setAvatarUri(result.assets[0].uri);
  }

  function closePreview() {
    endOnboardingPreview();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }

  async function seedCashWallet(holderName: string | null, amount: number) {
    if (!user) return;
    const accounts = await listAccounts(true);
    const cash = accounts.find((a) => a.kind === 'cash' && !a.is_archived);

    if (!cash) {
      await createAccount({
        userId: user.id,
        name: 'Cash Wallet',
        kind: 'cash',
        balance: amount,
        holderName,
      });
      return;
    }

    if (holderName && !cash.holder_name) {
      await updateAccount({
        id: cash.id,
        name: cash.name,
        kind: cash.kind,
        holderName,
        isSavings: cash.is_savings,
        iconPath: cash.icon_path,
      }).catch(() => undefined);
    }

    if (amount > 0 && Math.abs(cash.balance) < 0.01) {
      await reconcileAccountBalance({
        userId: user.id,
        accountId: cash.id,
        newBalance: amount,
      }).catch(() => undefined);
    }
  }

  async function finish() {
    if (preview) {
      closePreview();
      return;
    }
    if (!user || finishing) return;

    const profile = validateProfile();
    // Signed-in users must complete required profile fields before finishing.
    if (!isGuest && !profile) return;

    setFinishing(true);
    const name = profile?.name || displayName.trim() || null;
    const phoneVal = profile?.phoneVal || phone.trim() || null;
    const ageVal = profile?.ageVal ?? (age.trim() ? Number(age.trim()) || null : null);
    const amount = parseOpening(opening);
    try {
      await setCurrency(currency);
      if (!isGuest) {
        await updateProfile(user.id, {
          display_name: name,
          phone: phoneVal,
          age: ageVal,
          currency,
          onboarding_done: true,
        }).catch(() => undefined);
        if (avatarUri) {
          await uploadAvatar(user.id, avatarUri).catch(() => undefined);
        }
      } else if (name) {
        await updateProfile(user.id, { display_name: name }).catch(() => undefined);
      }
      await seedCashWallet(name, amount);
      await markOnboardingComplete(user.id);
      router.replace('/(tabs)');
    } catch {
      await markOnboardingComplete(user.id);
      router.replace('/(tabs)');
    } finally {
      setFinishing(false);
    }
  }

  function onNext() {
    if (preview) {
      if (step < HOW_IT_WORKS.length - 1) setStep(step + 1);
      else void finish();
      return;
    }
    if (step === 0) {
      if (!isGuest && !validateProfile()) return;
    }
    if (step < 2) setStep(step + 1);
    else void finish();
  }

  const how = HOW_IT_WORKS[Math.min(step, HOW_IT_WORKS.length - 1)];
  const isLast = preview ? step >= HOW_IT_WORKS.length - 1 : step >= 2;
  const topPad = Math.max(insets.top, 16);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.top, { paddingTop: topPad + 8, borderBottomColor: colors.border }]}>
        <Text style={[styles.brand, { color: colors.textMuted }]}>Expense Tracker</Text>
        {preview ? (
          <Pressable onPress={closePreview} hitSlop={12} style={[styles.closeBtn, { borderColor: colors.border }]}>
            <FontAwesome name="times" size={14} color={colors.text} />
          </Pressable>
        ) : (
          <Text style={[styles.step, { color: colors.textMuted }]}>
            {String(step + 1).padStart(2, '0')} / 03
          </Text>
        )}
      </View>

      {preview ? (
        <View style={[styles.body, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.primarySoft }]}>
            <FontAwesome name={how.icon} size={28} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>{how.title}</Text>
          <Text style={[styles.bodyText, { color: colors.textMuted }]}>{how.body}</Text>
          <View style={styles.footer}>
            <View style={styles.dots}>
              {HOW_IT_WORKS.map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.dot,
                    {
                      backgroundColor: i === step ? colors.primary : colors.border,
                      width: i === step ? 22 : 8,
                    },
                  ]}
                />
              ))}
            </View>
            <PrimaryButton
              label={isLast ? t('onboarding.done') : t('onboarding.continue')}
              onPress={onNext}
              gradient
            />
          </View>
        </View>
      ) : (
        <KeyboardScreen
          contentContainerStyle={[
            styles.body,
            { paddingBottom: Math.max(insets.bottom, 16) + 16, flexGrow: 1 },
          ]}>
          {step === 0 ? (
            <>
              <Text style={[styles.title, { color: colors.text }]}>
                {t('onboarding.profileTitle')}
              </Text>
              <Text style={[styles.bodyText, { color: colors.textMuted }]}>
                {isGuest ? t('onboarding.profileGuest') : t('onboarding.profileBody')}
              </Text>

              <Pressable onPress={onPickPhoto} style={styles.avatarPick} accessibilityRole="button">
                {avatarUri ? (
                  <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
                ) : (
                  <View style={[styles.avatarPlaceholder, { backgroundColor: colors.primarySoft }]}>
                    <FontAwesome name="camera" size={20} color={colors.primary} />
                  </View>
                )}
                <Text style={{ color: colors.primary, fontWeight: '700', marginTop: 8 }}>
                  {avatarUri ? t('onboarding.changePhoto') : t('onboarding.addPhoto')}
                </Text>
              </Pressable>

              <Label>{isGuest ? t('onboarding.nameOptional') : t('onboarding.name')}</Label>
              <Field
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t('onboarding.namePlaceholder')}
                autoCapitalize="words"
                returnKeyType="next"
              />
              <Label>{isGuest ? t('onboarding.phoneOptional') : t('onboarding.phone')}</Label>
              <Field
                value={phone}
                onChangeText={setPhone}
                placeholder="+1 555 123 4567"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                returnKeyType="next"
              />
              <Label>{t('onboarding.age')}</Label>
              <Field
                value={age}
                onChangeText={setAge}
                placeholder={t('onboarding.optionalPlaceholder')}
                keyboardType="number-pad"
                returnKeyType="done"
                onSubmitEditing={onNext}
              />
              {profileError ? (
                <Text style={{ color: colors.danger, marginTop: 8, fontWeight: '600' }}>
                  {profileError}
                </Text>
              ) : null}
            </>
          ) : null}

          {step === 1 ? (
            <>
              <Text style={[styles.title, { color: colors.text }]}>
                {t('onboarding.currencyTitle')}
              </Text>
              <Text style={[styles.bodyText, { color: colors.textMuted }]}>
                {t('onboarding.currencyBody')}
              </Text>
              <Pressable
                onPress={() => setPickerOpen(true)}
                style={[styles.currencyRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View>
                  <Text style={[styles.currencyCode, { color: colors.text }]}>{currency}</Text>
                  <Text style={{ color: colors.textMuted, marginTop: 4, fontWeight: '600' }}>
                    {currencyInfo
                      ? `${currencyInfo.symbol} · ${currencyInfo.label}`
                      : t('onboarding.tapToChange')}
                  </Text>
                </View>
                <Text style={{ color: colors.primary, fontWeight: '700' }}>
                  {t('onboarding.change')}
                </Text>
              </Pressable>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <Text style={[styles.title, { color: colors.text }]}>{t('onboarding.cashTitle')}</Text>
              <Text style={[styles.bodyText, { color: colors.textMuted }]}>
                {t('onboarding.cashBody')}
              </Text>
              <Label>Amount in {currency}</Label>
              <Field
                value={opening}
                onChangeText={setOpening}
                placeholder="0"
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => void finish()}
              />
              <View style={styles.chips}>
                {CASH_CHIPS.map((n) => (
                  <Pressable
                    key={n}
                    onPress={() => setOpening(String(n))}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: opening === String(n) ? colors.primary : colors.card,
                        borderColor: opening === String(n) ? colors.primary : colors.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: opening === String(n) ? '#fff' : colors.text,
                        fontWeight: '700',
                        fontSize: 13,
                      }}>
                      {formatMoney(n)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          <View style={styles.footer}>
            <View style={styles.dots}>
              {[0, 1, 2].map((i) => (
                <View
                  key={i}
                  style={[
                    styles.dot,
                    {
                      backgroundColor: i === step ? colors.primary : colors.border,
                      width: i === step ? 22 : 8,
                    },
                  ]}
                />
              ))}
            </View>
            <PrimaryButton
              label={
                finishing
                  ? t('onboarding.settingUp')
                  : isLast
                    ? t('onboarding.goHome')
                    : t('onboarding.continue')
              }
              onPress={onNext}
              loading={finishing}
              gradient
            />
            {!isLast && (isGuest || step > 0) ? (
              <Pressable onPress={() => void finish()} style={styles.skip} disabled={finishing}>
                <Text style={{ color: colors.textMuted, fontWeight: '600' }}>
                  {t('onboarding.skip')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </KeyboardScreen>
      )}

      <CurrencyPickerModal
        visible={pickerOpen}
        selected={currency}
        onClose={() => setPickerOpen(false)}
        onSelect={async (code: CurrencyCode) => {
          setPickerOpen(false);
          await setCurrency(code);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  top: {
    paddingHorizontal: 24,
    paddingBottom: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  brand: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  step: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  body: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 28,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.5,
    lineHeight: 34,
    marginBottom: 8,
  },
  bodyText: {
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '500',
    marginTop: 8,
    marginBottom: 28,
  },
  avatarPick: { alignItems: 'center', marginBottom: 20 },
  avatarImg: { width: 88, height: 88, borderRadius: 44 },
  avatarPlaceholder: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
  },
  currencyCode: { fontSize: 22, fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  footer: { marginTop: 'auto', paddingTop: 32 },
  dots: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
    alignItems: 'center',
  },
  dot: {
    height: 8,
    borderRadius: 999,
  },
  skip: {
    alignItems: 'center',
    marginTop: 12,
    paddingVertical: 16,
  },
});
