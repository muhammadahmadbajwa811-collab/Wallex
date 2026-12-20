import FontAwesome from '@expo/vector-icons/FontAwesome';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { CurrencyPickerModal } from '@/components/CurrencyPickerModal';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import {
  createAccount,
  listAccounts,
  reconcileAccountBalance,
  roundMoney,
  updateAccount,
} from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { getCurrencyInfo, useCurrency, type CurrencyCode } from '@/lib/currency';
import { useLanguage } from '@/lib/i18n';
import { endOnboardingPreview, markOnboardingComplete } from '@/lib/onboarding';
import { updateProfile, uploadAvatar } from '@/lib/profiles';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { paramString, showMessage } from '@/lib/uiFeedback';

const QUICK_CURRENCIES: CurrencyCode[] = ['PKR', 'USD', 'GBP', 'EUR', 'AED', 'SAR'];
const CASH_CHIPS = [1000, 5000, 10000, 25000];

function parseOpening(raw: string): number {
  const n = Number(String(raw).replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n < 0) return 0;
  return roundMoney(n);
}

/**
 * Rich pure-vector + native UI illustration cards for the 3 "How it works" slides —
 * zero raster image bloat, razor-sharp at every DPI, fully Light & Dark mode adaptive.
 */
function HowItWorksIllustration({
  slide,
  isDark,
  colors,
}: {
  slide: number;
  isDark: boolean;
  colors: (typeof Colors)['light'] | (typeof Colors)['dark'];
}) {
  const stageBg = isDark ? '#231A22' : '#FFF0E8';
  const cardBg = isDark ? '#1A1F2E' : '#FFFFFF';
  const softBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(17,24,39,0.06)';

  if (slide === 0) {
    // Slide 1: Log what you spend — floating auto-capture pill + sparkline chart + orange '+' FAB
    return (
      <View style={[styles.howStage, { backgroundColor: stageBg }]}>
        <View style={[styles.howPill, { backgroundColor: cardBg, borderColor: softBorder }]}>
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }} numberOfLines={1}>
            UBL · Rs. 1,500 · Foodpanda
          </Text>
          <View style={styles.greenCheck}>
            <FontAwesome name="check" size={9} color="#FFFFFF" />
          </View>
        </View>

        <View style={[styles.howChartCard, { backgroundColor: cardBg, borderColor: softBorder }]}>
          <Svg width="100%" height={78} viewBox="0 0 200 78">
            <Path
              d="M 10 58 C 36 32, 62 66, 94 42 C 122 22, 148 48, 186 18"
              stroke="#FF5B3D"
              strokeWidth={3.5}
              strokeLinecap="round"
              fill="none"
            />
            <Circle cx="186" cy="18" r="5" fill="#FF5B3D" />
            <Circle cx="186" cy="18" r="9" fill="#FF5B3D" fillOpacity={0.22} />
          </Svg>
          <LinearGradient
            colors={['#FF6D45', '#FF3B2F']}
            style={styles.howFab}>
            <FontAwesome name="plus" size={18} color="#FFFFFF" />
          </LinearGradient>
        </View>
      </View>
    );
  }

  if (slide === 1) {
    // Slide 2: Wallets stay together — fanned Digital Wallet + Bank + Cash Wallet cards + transfer badge
    return (
      <View style={[styles.howStage, { backgroundColor: stageBg }]}>
        <View style={styles.fanWrap}>
          {/* Top-right green Digital Wallet */}
          <LinearGradient
            colors={['#22C55E', '#10B981']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.miniCard, styles.miniCardTop]}>
            <View style={styles.miniCardRow}>
              <Text style={styles.miniCardLabel}>Digital Wallet</Text>
              <FontAwesome name="credit-card-alt" size={11} color="rgba(255,255,255,0.85)" />
            </View>
            <Text style={styles.miniCardAmt}>Rs. 9,250</Text>
          </LinearGradient>

          {/* Middle blue Bank card */}
          <LinearGradient
            colors={['#3B82F6', '#2563EB']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.miniCard, styles.miniCardMid]}>
            <View style={styles.miniCardRow}>
              <Text style={styles.miniCardLabel}>Bank</Text>
              <FontAwesome name="bank" size={11} color="rgba(255,255,255,0.85)" />
            </View>
            <Text style={styles.miniCardAmt}>Rs. 85,000</Text>
          </LinearGradient>

          {/* Front orange Cash Wallet card */}
          <LinearGradient
            colors={['#FF6E47', '#FF3B2F']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.miniCard, styles.miniCardFront]}>
            <View style={styles.miniCardRow}>
              <Text style={styles.miniCardLabel}>Cash Wallet</Text>
              <FontAwesome name="money" size={12} color="rgba(255,255,255,0.9)" />
            </View>
            <Text style={styles.miniCardAmtLg}>Rs. 12,400</Text>
          </LinearGradient>

          {/* Transfer badge */}
          <View style={styles.transferBadge}>
            <FontAwesome name="exchange" size={14} color="#FFFFFF" />
          </View>
        </View>
      </View>
    );
  }

  // Slide 3: Loans and bills on track — loan card + Netflix subscription reminder pill
  return (
    <View style={[styles.howStage, { backgroundColor: stageBg }]}>
      <View style={[styles.howLoanCard, { backgroundColor: cardBg, borderColor: softBorder }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>Ali</Text>
          <Text style={{ color: colors.text, fontSize: 21, fontWeight: '800', marginTop: 2 }}>
            Rs. 5,000
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600', marginTop: 2 }}>
            Owed to me
          </Text>
        </View>
        <View style={[styles.howHandshake, { backgroundColor: colors.primarySoft }]}>
          <FontAwesome name="handshake-o" size={18} color={colors.primary} />
        </View>
      </View>

      <View
        style={[
          styles.howSubPill,
          { backgroundColor: cardBg, borderColor: softBorder },
        ]}>
        <FontAwesome name="bell" size={13} color={colors.primary} />
        <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
          Netflix{' '}
          <Text style={{ color: colors.textMuted, fontWeight: '500' }}>· Due in 3 days</Text>
        </Text>
      </View>
    </View>
  );
}

export default function OnboardingScreen() {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  useFocusedStatusBar(isDark ? 'light' : 'dark');
  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { t } = useLanguage();
  const { currency, setCurrency, formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ preview?: string | string[] }>();
  const preview = paramString(params.preview) === '1';

  const HOW_IT_WORKS = [
    {
      title: t('onboarding.how.spendTitle', 'Log what you spend'),
      body: 'Add expenses in seconds or let Wallex auto-capture your bank, SMS, and Gmail alerts.',
    },
    {
      title: t('onboarding.how.walletTitle', 'Wallets stay together'),
      body: 'Keep cash, banks, and mobile wallets in one place — move money without losing the trail.',
    },
    {
      title: 'Loans and bills on track',
      body: 'Track money you lent or borrowed, stay ahead of recurring bills, and export PDF reports anytime.',
    },
  ];

  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(
    user?.user_metadata?.full_name?.trim?.() || user?.user_metadata?.name?.trim?.() || ''
  );
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [opening, setOpening] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  const finishingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (preview) endOnboardingPreview();
    };
  }, [preview]);

  const currencyInfo = getCurrencyInfo(currency);
  const openingNum = parseOpening(opening);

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
      if (phoneVal.length > 0 && (digits.length < 7 || digits.length > 15)) {
        setProfileError('Phone is optional. If entered, use 7–15 digits.');
        return null;
      }
    }

    let ageVal: number | null = null;
    if (!isGuest && age.trim()) {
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
    if (isGuest) return;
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
    if (!user || finishingRef.current) return;

    const profile = validateProfile();
    if (!isGuest && !profile) return;

    finishingRef.current = true;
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
      finishingRef.current = false;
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

  const how = HOW_IT_WORKS[Math.min(step, HOW_IT_WORKS.length - 1)]!;
  const isLast = preview ? step >= HOW_IT_WORKS.length - 1 : step >= 2;
  const topPad = Math.max(insets.top, 16);
  const progressPct = `${Math.round(((step + 1) / 3) * 100)}%` as `${number}%`;

  // ── Redesigned "How it works" Walkthrough Mode ──
  if (preview) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.howTopBar, { paddingTop: topPad + 8 }]}>
          <View style={styles.howBrandRow}>
            <Image
              source={require('../assets/images/icon.png')}
              style={styles.howLogoIcon}
              resizeMode="cover"
            />
            <Text style={[styles.howBrandText, { color: colors.text }]}>WALLEX</Text>
          </View>
          <Pressable
            onPress={closePreview}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close walkthrough"
            style={[
              styles.closeCircle,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <FontAwesome name="times" size={14} color={colors.text} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.howContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 20 },
          ]}
          showsVerticalScrollIndicator={false}>
          <HowItWorksIllustration slide={step} isDark={isDark} colors={colors} />

          <View style={styles.howCopyWrap}>
            <View style={[styles.stepPillBadge, { backgroundColor: colors.primarySoft }]}>
              <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 }}>
                STEP {step + 1} OF {HOW_IT_WORKS.length}
              </Text>
            </View>
            <Text style={[styles.howTitle, { color: colors.text }]}>{how.title}</Text>
            <Text style={[styles.howBody, { color: colors.textMuted }]}>{how.body}</Text>
          </View>

          <View style={styles.howFooter}>
            <View style={styles.dotsCenter}>
              {HOW_IT_WORKS.map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.dot,
                    {
                      backgroundColor: i === step ? colors.primary : colors.border,
                      width: i === step ? 24 : 8,
                    },
                  ]}
                />
              ))}
            </View>

            {step > 0 && !isLast ? (
              <View style={styles.howActionSplit}>
                <Pressable
                  onPress={() => setStep((s) => Math.max(0, s - 1))}
                  style={styles.howBackBtn}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Back</Text>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <PrimaryButton label="Next" onPress={onNext} gradient />
                </View>
              </View>
            ) : (
              <PrimaryButton
                label={isLast ? t('onboarding.done', 'Done') : 'Next'}
                onPress={onNext}
                gradient
              />
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── Redesigned 3-Step New Account Onboarding Flow ──
  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Progress Header */}
      <View
        style={[
          styles.setupTop,
          { paddingTop: topPad + 10, borderBottomColor: colors.border },
        ]}>
        <View style={styles.setupTopRow}>
          {step > 0 ? (
            <Pressable
              onPress={() => setStep((s) => Math.max(0, s - 1))}
              hitSlop={12}
              style={styles.backArrowBtn}
              accessibilityRole="button"
              accessibilityLabel="Back">
              <FontAwesome name="arrow-left" size={16} color={colors.text} />
            </Pressable>
          ) : (
            <View style={{ width: 28 }} />
          )}
          <Text style={[styles.stepLabel, { color: colors.textMuted }]}>
            Step {step + 1} of 3
          </Text>
        </View>
        <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
          <View
            style={[
              styles.progressFill,
              { width: progressPct, backgroundColor: colors.primary },
            ]}
          />
        </View>
      </View>

      <KeyboardScreen
        backgroundColor={colors.background}
        contentContainerStyle={[
          styles.scrollBody,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}>
        {/* Step 1: Set up your profile */}
        {step === 0 ? (
          <>
            <Text style={[styles.title, { color: colors.text }]}>
              {t('onboarding.profileTitle', 'Set up your profile')}
            </Text>
            <Text style={[styles.bodyText, { color: colors.textMuted }]}>
              {isGuest
                ? t('onboarding.profileGuest')
                : 'Same details as Profile — used across Wallex'}
            </Text>

            {!isGuest ? (
              <Pressable
                onPress={() => void onPickPhoto()}
                style={styles.avatarPick}
                accessibilityRole="button"
                accessibilityLabel="Pick profile photo">
                <View style={[styles.avatarHalo, { borderColor: colors.primary }]}>
                  {avatarUri ? (
                    <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
                  ) : (
                    <View
                      style={[
                        styles.avatarPlaceholder,
                        { backgroundColor: isDark ? '#252B3B' : '#E8ECF4' },
                      ]}>
                      <FontAwesome
                        name="user"
                        size={42}
                        color={isDark ? '#7B8499' : '#98A2B3'}
                      />
                    </View>
                  )}
                  <View style={[styles.cameraBadge, { backgroundColor: colors.primary }]}>
                    <FontAwesome name="camera" size={13} color="#FFFFFF" />
                  </View>
                </View>
              </Pressable>
            ) : null}

            <View
              style={[
                styles.elevatedFormCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <Label>{isGuest ? t('onboarding.nameOptional') : 'Full name'}</Label>
              <Field
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t('onboarding.namePlaceholder')}
                autoCapitalize="words"
                returnKeyType={isGuest ? 'done' : 'next'}
                onSubmitEditing={isGuest ? onNext : undefined}
              />

              {!isGuest ? (
                <>
                  <Label>{t('onboarding.phoneOptional', 'Phone (optional)')}</Label>
                  <Field
                    value={phone}
                    onChangeText={setPhone}
                    placeholder="+92 300 1234567"
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    returnKeyType="next"
                  />
                  <Label>{t('onboarding.age', 'Age (optional)')}</Label>
                  <Field
                    value={age}
                    onChangeText={setAge}
                    placeholder="Enter age"
                    keyboardType="number-pad"
                    returnKeyType="done"
                    onSubmitEditing={onNext}
                  />
                </>
              ) : null}
            </View>

            {profileError ? (
              <Text style={{ color: colors.danger, marginTop: 12, fontWeight: '600' }}>
                {profileError}
              </Text>
            ) : null}
          </>
        ) : null}

        {/* Step 2: Pick your currency */}
        {step === 1 ? (
          <>
            <Text style={[styles.title, { color: colors.text }]}>Pick your currency</Text>
            <Text style={[styles.bodyText, { color: colors.textMuted }]}>
              You can change this anytime in Settings
            </Text>

            <Pressable
              onPress={() => setPickerOpen(true)}
              style={[
                styles.currencyHeroCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={[styles.currencyCircle, { backgroundColor: colors.primary }]}>
                <Text style={styles.currencyCircleText} numberOfLines={1} adjustsFontSizeToFit>
                  {currencyInfo?.symbol ?? currency}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.currencyCode, { color: colors.text }]}>{currency}</Text>
                <Text
                  style={{ color: colors.textMuted, marginTop: 2, fontSize: 13, fontWeight: '600' }}
                  numberOfLines={1}>
                  {currencyInfo?.label ?? t('onboarding.tapToChange')}
                </Text>
              </View>
              <View style={[styles.changePill, { backgroundColor: colors.primarySoft }]}>
                <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>
                  {t('onboarding.change', 'Change')}
                </Text>
              </View>
            </Pressable>

            {/* Quick-pick currency chips (cleanly wrapped inside screen margins) */}
            <View style={styles.quickPillRow}>
              {QUICK_CURRENCIES.map((code) => {
                const active = currency === code;
                return (
                  <Pressable
                    key={code}
                    onPress={() => void setCurrency(code)}
                    style={[
                      styles.quickChip,
                      {
                        backgroundColor: active ? colors.primary : colors.card,
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? '#FFFFFF' : colors.text,
                        fontWeight: '700',
                        fontSize: 13,
                      }}>
                      {code}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        {/* Step 3: Start your Cash Wallet */}
        {step === 2 ? (
          <>
            <Text style={[styles.title, { color: colors.text }]}>Start your Cash Wallet</Text>
            <Text style={[styles.bodyText, { color: colors.textMuted }]}>
              Set up your starting cash balance
            </Text>

            {/* Live Orange Gradient Cash Wallet Card Preview */}
            <LinearGradient
              colors={['#FF6D45', '#FF5B3D', '#FF3B2F']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.cashPreviewCard}>
              <View pointerEvents="none" style={styles.cashBubbleA} />
              <View pointerEvents="none" style={styles.cashBubbleB} />
              <Text style={styles.cashCardTag}>Cash Wallet</Text>
              <Text style={styles.cashCardBalance} numberOfLines={1} adjustsFontSizeToFit>
                {formatMoney(openingNum)}
              </Text>
              <Text style={styles.cashCardHolder} numberOfLines={1}>
                {displayName.trim() || 'Your Cash Wallet'}
              </Text>
            </LinearGradient>

            {/* Amount Box */}
            <View
              style={[
                styles.cashInputWrap,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <Text style={{ color: colors.textMuted, fontSize: 18, fontWeight: '700' }}>
                {currencyInfo?.symbol ?? currency}
              </Text>
              <TextInput
                value={opening}
                onChangeText={setOpening}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={() => void finish()}
                style={[styles.cashInput, { color: colors.text }]}
              />
            </View>

            {/* Quick amount chips */}
            <View style={styles.quickPillRow}>
              {CASH_CHIPS.map((n) => {
                const active = opening === String(n);
                return (
                  <Pressable
                    key={n}
                    onPress={() => setOpening(String(n))}
                    style={[
                      styles.quickChip,
                      {
                        backgroundColor: active ? colors.primary : colors.card,
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? '#FFFFFF' : colors.text,
                        fontWeight: '700',
                        fontSize: 13,
                      }}>
                      {formatMoney(n)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        <View style={styles.footer}>
          <PrimaryButton
            label={
              finishing
                ? t('onboarding.settingUp')
                : isLast
                  ? 'Start using Wallex'
                  : t('onboarding.continue', 'Continue')
            }
            onPress={onNext}
            loading={finishing}
            gradient
          />
          {!isLast && (isGuest || step > 0) ? (
            <Pressable onPress={() => void finish()} style={styles.skip} disabled={finishing}>
              <Text style={{ color: colors.textMuted, fontWeight: '600', fontSize: 14 }}>
                {t('onboarding.skip', 'Skip for now')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardScreen>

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
  // ── Setup progress header ──
  setupTop: {
    paddingHorizontal: 22,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  setupTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backArrowBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  scrollBody: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 24,
  },
  title: {
    fontSize: 27,
    fontWeight: '800',
    letterSpacing: -0.5,
    lineHeight: 33,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '500',
    marginTop: 6,
    marginBottom: 24,
  },
  // ── Step 1 Avatar + Elevated Card ──
  avatarPick: {
    alignItems: 'center',
    marginBottom: 24,
  },
  avatarHalo: {
    width: 108,
    height: 108,
    borderRadius: 54,
    borderWidth: 3,
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: {
    width: 94,
    height: 94,
    borderRadius: 47,
  },
  avatarPlaceholder: {
    width: 94,
    height: 94,
    borderRadius: 47,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: 2,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  elevatedFormCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  // ── Step 2 Currency Card + Chips ──
  currencyHeroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  currencyCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  currencyCircleText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  currencyCode: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  changePill: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  quickPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 18,
  },
  quickChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 9,
  },
  // ── Step 3 Live Cash Wallet Card ──
  cashPreviewCard: {
    borderRadius: 22,
    padding: 22,
    overflow: 'hidden',
    marginBottom: 18,
    shadowColor: '#FF5B3D',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  cashBubbleA: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(255,255,255,0.14)',
    right: -36,
    top: -36,
  },
  cashBubbleB: {
    position: 'absolute',
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: 'rgba(255,255,255,0.1)',
    right: 30,
    bottom: -44,
  },
  cashCardTag: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 13,
    fontWeight: '700',
  },
  cashCardBalance: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.8,
    marginTop: 10,
    marginBottom: 22,
  },
  cashCardHolder: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 14,
    fontWeight: '600',
  },
  cashInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  cashInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '800',
    paddingVertical: 2,
  },
  footer: {
    marginTop: 'auto',
    paddingTop: 28,
  },
  skip: {
    alignItems: 'center',
    marginTop: 10,
    paddingVertical: 12,
  },
  // ── Redesigned "How it works" Walkthrough Styles ──
  howTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingBottom: 12,
  },
  howBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  howLogoIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
  },
  howBrandText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  closeCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  howContent: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 10,
  },
  howStage: {
    height: 270,
    borderRadius: 26,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  howPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  greenCheck: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#16A34A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  howChartCard: {
    width: '86%',
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  howFab: {
    position: 'absolute',
    right: -12,
    bottom: -14,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#FF5B3D',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  fanWrap: {
    width: '100%',
    height: 210,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniCard: {
    position: 'absolute',
    width: 185,
    height: 92,
    borderRadius: 16,
    padding: 14,
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  miniCardTop: {
    top: 8,
    right: 16,
  },
  miniCardMid: {
    top: 56,
    left: 28,
  },
  miniCardFront: {
    bottom: 8,
    left: 12,
  },
  miniCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  miniCardLabel: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 11,
    fontWeight: '700',
  },
  miniCardAmt: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  miniCardAmtLg: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
  },
  transferBadge: {
    position: 'absolute',
    right: 26,
    bottom: 24,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FF7A59',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  howLoanCard: {
    width: '84%',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.07,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 4,
  },
  howHandshake: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  howSubPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginTop: 14,
    alignSelf: 'flex-end',
    marginRight: 16,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  howCopyWrap: {
    alignItems: 'center',
    marginTop: 26,
    paddingHorizontal: 8,
  },
  stepPillBadge: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 5,
    marginBottom: 14,
  },
  howTitle: {
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  howBody: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 10,
    maxWidth: 320,
  },
  howFooter: {
    marginTop: 'auto',
    paddingTop: 28,
  },
  dotsCenter: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginBottom: 18,
  },
  dot: {
    height: 8,
    borderRadius: 999,
  },
  howActionSplit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  howBackBtn: {
    paddingHorizontal: 22,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
