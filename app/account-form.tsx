import FontAwesome from '@expo/vector-icons/FontAwesome';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { PopupOverlay } from '@/components/PopupOverlay';
import {
  ErrorText,
  Field,
  Label,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import { ACCOUNT_PRESETS, type Account, type AccountKind } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { createAccount, getAccount, getAccountIconUrl, listAccounts, reconcileAccountBalance, roundMoney, updateAccount, uploadAccountIcon } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { guestAccountKindError, guestAccountSlots } from '@/lib/guest';
import { useCurrency } from '@/lib/currency';
import { ensureProfile, friendlyDbError } from '@/lib/profiles';
import { confirmAction, paramString, safeGoBack } from '@/lib/uiFeedback';

export default function AccountFormScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const editId = paramString(params.id);
  const isEdit = Boolean(editId);

  const [step, setStep] = useState<1 | 2>(1);
  const [selectedPreset, setSelectedPreset] = useState<string>('Cash Wallet');
  const [customName, setCustomName] = useState('');
  const [kind, setKind] = useState<AccountKind>('cash');
  const [balance, setBalance] = useState('');
  const [originalBalance, setOriginalBalance] = useState(0);
  const [correctTo, setCorrectTo] = useState('');
  const [holderName, setHolderName] = useState('');
  const [isSavings, setIsSavings] = useState(false);
  const [isArchived, setIsArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [congrats, setCongrats] = useState(false);
  const [createdName, setCreatedName] = useState('');
  const [createdSavings, setCreatedSavings] = useState(false);
  const [iconUri, setIconUri] = useState<string | null>(null);
  const [iconPath, setIconPath] = useState<string | null>(null);
  const [iconRemoved, setIconRemoved] = useState(false);
  const [existingAccounts, setExistingAccounts] = useState<Account[]>([]);

  useEffect(() => {
    if (!user || isEdit) return;
    let active = true;
    listAccounts()
      .then((rows) => {
        if (!active) return;
        setExistingAccounts(rows);
        if (!isGuest) return;
        const slots = guestAccountSlots(rows);
        if (slots.canAddCash) {
          setSelectedPreset('Cash Wallet');
          setKind('cash');
          return;
        }
        const firstLinked = ACCOUNT_PRESETS.find((p) => p.kind === 'wallet' || p.kind === 'bank');
        if (firstLinked && slots.canAddLinked) {
          setSelectedPreset(firstLinked.name);
          setKind(firstLinked.kind);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user, isEdit, isGuest]);

  useEffect(() => {
    if (!user || isEdit) return;
    let active = true;
    ensureProfile(user.id)
      .then((profile) => {
        if (!active) return;
        const raw =
          profile?.display_name?.trim() ||
          user.user_metadata?.full_name?.trim?.() ||
          user.user_metadata?.name?.trim?.() ||
          user.email?.split('@')[0] ||
          '';
        if (raw) setHolderName(String(raw));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user, isEdit]);

  useEffect(() => {
    if (!editId) return;
    let active = true;
    getAccount(editId)
      .then((account) => {
        if (!active) return;
        if (!account) {
          setError('Account not found.');
          return;
        }
        setSelectedPreset('Other / Custom');
        setCustomName(account.name);
        setKind(account.kind);
        setBalance(String(account.balance));
        setOriginalBalance(account.balance);
        setCorrectTo('');
        setHolderName(account.holder_name?.trim() || '');
        setIsSavings(Boolean(account.is_savings));
        setIsArchived(Boolean(account.is_archived));
        setIconPath(account.icon_path);
        setIconRemoved(false);
        if (account.icon_path) {
          getAccountIconUrl(account.icon_path)
            .then((url) => {
              if (active) setIconUri(url);
            })
            .catch(() => undefined);
        } else {
          setIconUri(null);
        }
      })
      .catch((err) => {
        if (active) setError(friendlyDbError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editId]);

  function onPresetSelect(name: string, presetKind: AccountKind) {
    if (isEdit) return;
    setSelectedPreset(name);
    setKind(presetKind);
    if (name !== 'Other / Custom') {
      setCustomName('');
      setIconUri(null);
      setIconPath(null);
      setIconRemoved(false);
    }
  }

  function resolvedName() {
    const isCustom = selectedPreset === 'Other / Custom';
    return isCustom ? customName.trim() : selectedPreset;
  }

  async function pickIcon() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) {
      setIconUri(result.assets[0].uri);
      setIconRemoved(false);
    }
  }

  async function resolveIconPath(): Promise<string | null | undefined> {
    if (iconRemoved) return null;
    const local =
      iconUri &&
      !iconUri.startsWith('http://') &&
      !iconUri.startsWith('https://');
    if (local) {
      if (!user) throw new Error('You must be logged in.');
      return uploadAccountIcon(user.id, iconUri);
    }
    return iconPath;
  }

  async function onSave() {
    setError(null);
    const name = resolvedName();
    if (!name) {
      setError('Enter an account name.');
      return;
    }
    const holder = holderName.trim();
    if (!holder) {
      setError('Enter the account / card holder name.');
      return;
    }
    if (!user) {
      setError('You must be logged in.');
      return;
    }

    let starting = 0;
    let corrected: number | null = null;
    if (isEdit) {
      if (correctTo.trim()) {
        const next = Number(correctTo);
        if (Number.isNaN(next) || next < 0) {
          setError('Enter a valid corrected balance (0 or more).');
          return;
        }
        corrected = next;
      }
    } else {
      starting = balance.trim() ? Number(balance) : 0;
      if (Number.isNaN(starting) || starting < 0) {
        setError('Enter a valid starting amount (0 or more).');
        return;
      }
    }

    const isCustom = selectedPreset === 'Other / Custom';
    const resolvedKind = isCustom
      ? kind
      : ACCOUNT_PRESETS.find((p) => p.name === selectedPreset)?.kind ?? kind;

    if (isGuest && !isEdit) {
      const kindError = guestAccountKindError(resolvedKind, existingAccounts);
      if (kindError) {
        setError(kindError);
        return;
      }
    }

    if (isEdit && editId && !isArchived && corrected != null && roundMoney(corrected) !== roundMoney(originalBalance)) {
      const ok = await confirmAction(
        'Post a balance adjustment?',
        `This will change ${name} from ${formatMoney(originalBalance)} to ${formatMoney(corrected)}. Use this only when the statement is right and you cannot explain the difference. If a bank took a fee or tax, record a Bank fee instead — adjustments hide the real reason.`,
        { confirmLabel: 'Adjust', cancelLabel: 'Cancel' }
      );
      if (!ok) return;
    }

    setSaving(true);
    try {
      const nextIconPath = isCustom ? await resolveIconPath() : null;
      if (isEdit && editId) {
        await updateAccount({
          id: editId,
          name,
          kind: resolvedKind,
          holderName: holder,
          isSavings,
          iconPath: nextIconPath,
        });
        if (corrected != null && !isArchived) {
          await reconcileAccountBalance({
            userId: user.id,
            accountId: editId,
            newBalance: corrected,
          });
        }
        safeGoBack();
      } else {
        await createAccount({
          userId: user.id,
          name,
          kind: resolvedKind,
          balance: starting,
          holderName: holder,
          isSavings,
          iconPath: nextIconPath,
        });
        setCreatedName(name);
        setCreatedSavings(isSavings);
        setCongrats(true);
      }
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setSaving(false);
    }
  }

  const kinds: AccountKind[] = ['cash', 'wallet', 'bank', 'custom'];
  const guestSlots = isGuest ? guestAccountSlots(existingAccounts) : null;
  const visiblePresets =
    isGuest && !isEdit
      ? ACCOUNT_PRESETS.filter((preset) => {
          if (preset.name === 'Other / Custom') return false;
          if (preset.kind === 'cash') return guestSlots?.canAddCash;
          if (preset.kind === 'bank' || preset.kind === 'wallet') return guestSlots?.canAddLinked;
          return false;
        })
      : ACCOUNT_PRESETS;

  if (loading) return <LoadingView />;

  const selectedLabel = resolvedName() || selectedPreset;
  const showCustomFields = selectedPreset === 'Other / Custom' || isEdit;

  return (
    <>
      <Stack.Screen
        options={{
          title: isEdit ? 'Edit account' : step === 1 ? 'New account' : 'Account details',
        }}
      />
      <KeyboardScreen backgroundColor={colors.background} contentContainerStyle={styles.content}>
        {!isEdit ? (
          <View style={styles.stepRow}>
            <View
              style={[
                styles.stepDot,
                { backgroundColor: colors.primary },
              ]}
            />
            <View
              style={[
                styles.stepLine,
                { backgroundColor: step === 2 ? colors.primary : colors.border },
              ]}
            />
            <View
              style={[
                styles.stepDot,
                { backgroundColor: step === 2 ? colors.primary : colors.border },
              ]}
            />
            <Text style={[styles.stepLabel, { color: colors.textMuted }]}>
              Step {step} of 2
            </Text>
          </View>
        ) : null}

        {!isEdit && step === 1 ? (
          <>
            <Label>{isGuest ? 'Choose a bank or mobile wallet' : 'Choose bank, wallet, or cash'}</Label>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              {isGuest
                ? 'Guest mode includes your cash wallet plus one bank or mobile account.'
                : 'Pick where this money lives. You’ll add the holder name and balance next.'}
            </Text>
            {isGuest && guestSlots && !guestSlots.canAdd ? (
              <ErrorText message="Guest mode already has cash plus one bank or mobile account. Create an account to add more." />
            ) : null}
            <View style={styles.presetGrid}>
              {visiblePresets.map((preset) => {
                const selected = selectedPreset === preset.name;
                const isCustom = preset.name === 'Other / Custom';
                return (
                  <Pressable
                    key={preset.name}
                    onPress={() => onPresetSelect(preset.name, preset.kind)}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: selected ? colors.primarySoft : colors.card,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}>
                    {isCustom ? (
                      <View
                        style={[
                          styles.customIcon,
                          { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                        ]}>
                        <Text style={{ color: colors.textMuted, fontWeight: '800' }}>+</Text>
                      </View>
                    ) : (
                      <AccountIcon name={preset.name} kind={preset.kind} size={36} />
                    )}
                    <Text
                      style={{
                        color: selected ? colors.primaryDark : colors.text,
                        fontWeight: '700',
                        fontSize: 12,
                        marginTop: 8,
                        textAlign: 'center',
                      }}
                      numberOfLines={2}>
                      {preset.gridLabel ?? preset.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <PrimaryButton
              label="Continue"
              onPress={() => setStep(2)}
              gradient
              disabled={isGuest && visiblePresets.length === 0}
            />
          </>
        ) : (
          <>
            {!isEdit ? (
              <Pressable
                onPress={() => {
                  setError(null);
                  setStep(1);
                }}
                style={styles.backStep}>
                <FontAwesome name="chevron-left" size={12} color={colors.primary} />
                <Text style={{ color: colors.primary, fontWeight: '700' }}>Change account type</Text>
              </Pressable>
            ) : null}

            {isEdit ? (
              <View
                style={[
                  styles.editHeader,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                <AccountIcon
                  name={selectedPreset === 'Other / Custom' ? customName || 'Account' : selectedPreset}
                  kind={kind}
                  size={52}
                  imageUri={iconRemoved ? null : iconUri}
                  iconPath={iconRemoved ? null : iconPath}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17 }}>
                    {selectedPreset === 'Other / Custom' ? customName || 'Account' : selectedPreset}
                  </Text>
                  <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13 }}>
                    Update the name or holder. Balance changes go through income, spending,
                    transfer, or a correction below.
                  </Text>
                </View>
              </View>
            ) : (
              <View
                style={[
                  styles.editHeader,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                <AccountIcon
                  name={selectedLabel}
                  kind={kind}
                  size={52}
                  imageUri={iconRemoved ? null : iconUri}
                  iconPath={iconRemoved ? null : iconPath}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 17 }}>
                    {selectedLabel}
                  </Text>
                  <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13 }}>
                    Add who the card belongs to, then the money in it.
                  </Text>
                </View>
              </View>
            )}

            {showCustomFields ? (
              <>
                <Label>{isEdit ? 'Account name' : 'Custom name'}</Label>
                <Field
                  value={
                    isEdit && selectedPreset !== 'Other / Custom' ? selectedPreset : customName
                  }
                  onChangeText={(t) => {
                    if (isEdit && selectedPreset !== 'Other / Custom') {
                      setSelectedPreset('Other / Custom');
                    }
                    setCustomName(t);
                  }}
                  placeholder="Account name"
                />
                <Label>Kind</Label>
                {isGuest ? (
                  <Text style={[styles.hint, { color: colors.textMuted, marginBottom: 8 }]}>
                    {kind === 'cash'
                      ? 'Cash wallet — guest mode keeps this as your cash card.'
                      : kind === 'wallet'
                        ? 'Mobile account — guest mode allows one bank or mobile account.'
                        : 'Bank account — guest mode allows one bank or mobile account.'}
                  </Text>
                ) : (
                <View style={styles.kindRow}>
                  {kinds.map((k) => {
                    const selected = kind === k;
                    return (
                      <Pressable
                        key={k}
                        onPress={() => setKind(k)}
                        style={[
                          styles.kindChip,
                          {
                            backgroundColor: selected ? colors.primary : colors.card,
                            borderColor: selected ? colors.primary : colors.border,
                          },
                        ]}>
                        <Text style={{ color: selected ? '#fff' : colors.text, fontWeight: '600' }}>
                          {k}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                )}
                <Label>Icon (optional)</Label>
                <Text style={[styles.hint, { color: colors.textMuted }]}>
                  Pick a picture for this account. Official bank logos can be added here later.
                </Text>
                <View style={styles.iconRow}>
                  <AccountIcon
                    name={customName || selectedLabel || 'Account'}
                    kind={kind}
                    size={56}
                    imageUri={iconRemoved ? null : iconUri}
                    iconPath={iconRemoved ? null : iconPath}
                  />
                  <View style={{ flex: 1, gap: 8 }}>
                    <PrimaryButton label={iconUri && !iconRemoved ? 'Change picture' : 'Choose picture'} variant="ghost" onPress={pickIcon} />
                    {iconUri && !iconRemoved ? (
                      <Pressable onPress={() => { setIconRemoved(true); setIconUri(null); }} hitSlop={8}>
                        <Text style={{ color: colors.danger, fontWeight: '700' }}>Remove picture</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </>
            ) : null}

            <Label>Account / card holder name</Label>
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Use a parent or sibling’s name if this card isn’t in yours.
            </Text>
            <Field
              value={holderName}
              onChangeText={setHolderName}
              placeholder="e.g. Ahmed Khan"
              autoCapitalize="words"
            />

            <View
              style={[
                styles.toggleRow,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>Savings account</Text>
                <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4, lineHeight: 17 }}>
                  Parked money, not everyday spending. Transfers in count as saving. New expenses
                  still default to your other accounts.
                </Text>
              </View>
              <Switch
                value={isSavings}
                onValueChange={setIsSavings}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>

            {isEdit ? (
              <>
                <Label>Current balance</Label>
                <View
                  style={[
                    styles.balanceBox,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}>
                  <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>
                    {formatMoney(originalBalance)}
                  </Text>
                </View>
                <Text style={[styles.hint, { color: colors.textMuted }]}>
                  {isArchived
                    ? 'Restore this account from Wallet before transferring or correcting the balance.'
                    : 'Leave the field below blank to keep this amount. A correction posts a Balance adjustment. If a bank took a fee or tax, record that as a Bank fee instead — do not hide it here.'}
                </Text>
                {isArchived ? null : (
                  <>
                    <Label>Correct balance to (optional)</Label>
                    <Field
                      value={correctTo}
                      onChangeText={setCorrectTo}
                      keyboardType="decimal-pad"
                      placeholder="Leave blank to keep current"
                    />
                    {correctTo.trim() &&
                    !Number.isNaN(Number(correctTo)) &&
                    roundMoney(Number(correctTo)) < roundMoney(originalBalance) - 0.001 ? (
                      <PrimaryButton
                        label="Record the missing money as a bank fee"
                        onPress={() => {
                          if (!editId) return;
                          const missing = roundMoney(originalBalance - Number(correctTo));
                          router.push({
                            pathname: '/expense-form',
                            params: {
                              type: 'expense',
                              purpose: 'fee',
                              account: editId,
                              amount: String(missing),
                            },
                          });
                        }}
                        variant="ghost"
                      />
                    ) : null}
                  </>
                )}
              </>
            ) : (
              <>
                <Label>Money in this account</Label>
                <Field
                  value={balance}
                  onChangeText={setBalance}
                  keyboardType="decimal-pad"
                  placeholder="0"
                />
              </>
            )}

            <ErrorText message={error} />
            <PrimaryButton
              label={isEdit ? 'Save changes' : 'Create account'}
              onPress={onSave}
              loading={saving}
              gradient
            />
          </>
        )}
      </KeyboardScreen>

      <PopupOverlay
        visible={congrats}
        onClose={() => {
          setCongrats(false);
          safeGoBack();
        }}
        sheetStyle={{ backgroundColor: colors.card, padding: 22 }}>
        <View style={styles.congrats}>
          <View style={[styles.congratsIcon, { backgroundColor: colors.primarySoft }]}>
            <FontAwesome name="check" size={28} color={colors.primary} />
          </View>
          <Text style={[styles.congratsTitle, { color: colors.text }]}>Congratulations</Text>
          <Text style={[styles.congratsBody, { color: colors.textMuted }]}>
            {createdName} is ready
            {createdSavings
              ? '. It’s marked as savings — transfers in park money here, and new expenses still default to your available accounts.'
              : '. You can log spending and transfers on it now.'}
          </Text>
          <PrimaryButton
            label="Done"
            onPress={() => {
              setCongrats(false);
              safeGoBack();
            }}
            gradient
          />
        </View>
      </PopupOverlay>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 40 },
  hint: { fontSize: 13, lineHeight: 18, marginBottom: 12, marginTop: -4 },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  stepDot: { width: 10, height: 10, borderRadius: 5 },
  stepLine: { width: 28, height: 3, borderRadius: 2 },
  stepLabel: { marginLeft: 6, fontSize: 13, fontWeight: '700' },
  backStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  editHeader: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 14,
    marginBottom: 16,
  },
  balanceBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
    marginTop: 4,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  presetChip: {
    borderWidth: 1.5,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 12,
    width: '30%',
    flexGrow: 1,
    minWidth: 100,
    maxWidth: '48%',
    alignItems: 'center',
  },
  customIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  kindChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 16,
  },
  congrats: { alignItems: 'stretch', gap: 10, paddingTop: 8, paddingHorizontal: 8 },
  congratsIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
    alignSelf: 'center',
  },
  congratsTitle: { fontSize: 22, fontWeight: '800' },
  congratsBody: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginBottom: 8 },
});
