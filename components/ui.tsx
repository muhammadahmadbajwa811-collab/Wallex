import React, { type ComponentProps } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { LinearGradient } from 'expo-linear-gradient';

import { BouncePressable } from '@/components/Motion';
import { useColorScheme } from '@/components/useColorScheme';
import { useScrollOnFocus } from '@/components/KeyboardScreen';
import type { AppColors } from '@/constants/Colors';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';

function useTheme(): AppColors {
  const scheme = useColorScheme();
  return Colors[scheme];
}

export function Screen({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useTheme();
  return <View style={[styles.screen, { backgroundColor: colors.background }, style]}>{children}</View>;
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }, style]}>
      {children}
    </View>
  );
}

export function Title({ children }: { children: React.ReactNode }) {
  const colors = useTheme();
  return <Text style={[styles.title, { color: colors.text }]}>{children}</Text>;
}

export function Subtitle({ children }: { children: React.ReactNode }) {
  const colors = useTheme();
  return <Text style={[styles.subtitle, { color: colors.textMuted }]}>{children}</Text>;
}

export function Label({ children }: { children: React.ReactNode }) {
  const colors = useTheme();
  return <Text style={[styles.label, { color: colors.text }]}>{children}</Text>;
}

export function Field(props: TextInputProps) {
  const colors = useTheme();
  const scrollOnFocus = useScrollOnFocus();
  return (
    <TextInput
      placeholderTextColor={colors.textMuted}
      {...props}
      onFocus={(e) => {
        scrollOnFocus(e as never);
        props.onFocus?.(e);
      }}
      style={[
        styles.input,
        {
          color: colors.text,
          borderColor: colors.border,
          backgroundColor: colors.card,
        },
        props.style,
      ]}
    />
  );
}

export function ButtonStack({ children }: { children: React.ReactNode }) {
  return <View style={styles.buttonStack}>{children}</View>;
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  variant = 'primary',
  gradient = false,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'danger' | 'ghost';
  gradient?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useTheme();
  const useGradient = gradient && variant === 'primary';
  const isDanger = variant === 'danger';
  const isGhost = variant === 'ghost';
  const backgroundColor = isDanger ? 'transparent' : isGhost ? 'transparent' : colors.primary;
  const textColor = isDanger ? colors.danger : isGhost ? colors.text : '#fff';
  const borderColor = isDanger ? colors.danger : colors.border;
  const borderWidth = isDanger || isGhost ? 1.5 : 0;
  const opacity = disabled || loading ? 0.55 : 1;

  const wrapStyle = [
    { alignSelf: 'stretch' as const, marginTop: 18 },
    style,
  ];

  const content = loading ? (
    <ActivityIndicator color={textColor} />
  ) : (
    <Text style={[styles.buttonText, { color: textColor }]}>{label}</Text>
  );

  if (useGradient) {
    return (
      <View style={wrapStyle}>
        <BouncePressable
          onPress={onPress}
          disabled={disabled || loading}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={{ opacity }}>
          <LinearGradient
            colors={[colors.gradientFrom, colors.gradientTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.button}>
            {content}
          </LinearGradient>
        </BouncePressable>
      </View>
    );
  }

  return (
    <View style={wrapStyle}>
      <BouncePressable
        onPress={onPress}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          styles.button,
          {
            backgroundColor,
            opacity,
            borderWidth,
            borderColor,
          },
        ]}>
        {content}
      </BouncePressable>
    </View>
  );
}

export function ErrorText({ message }: { message?: string | null }) {
  const colors = useTheme();
  if (!message) return null;
  return <Text style={[styles.error, { color: colors.danger }]}>{message}</Text>;
}

export function EmptyState({
  title,
  body,
  icon,
  actionLabel,
  onAction,
}: {
  title: string;
  body: string;
  icon?: ComponentProps<typeof FontAwesome>['name'];
  actionLabel?: string;
  onAction?: () => void;
}) {
  const colors = useTheme();
  return (
    <View style={styles.empty}>
      {icon ? (
        <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
          <FontAwesome name={icon} size={26} color={colors.primary} />
        </View>
      ) : null}
      <Text style={[styles.emptyTitle, { color: colors.text }]}>{title}</Text>
      <Text style={[styles.emptyBody, { color: colors.textMuted }]}>{body}</Text>
      {actionLabel && onAction ? (
        <View style={styles.emptyAction}>
          <PrimaryButton label={actionLabel} onPress={onAction} gradient />
        </View>
      ) : null}
    </View>
  );
}

export function LoadingView() {
  const colors = useTheme();
  return (
    <View style={[styles.loading, { backgroundColor: colors.background }]}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  card: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 20,
  },
  title: resolveAppTextStyle({
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.4,
  }),
  subtitle: resolveAppTextStyle({
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
    marginBottom: 16,
    fontWeight: '500',
  }),
  label: resolveAppTextStyle({
    fontSize: 14,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 10,
    letterSpacing: -0.1,
  }),
  input: resolveAppTextStyle({
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 16,
    fontWeight: '500',
  }),
  buttonStack: {
    gap: 0,
    alignSelf: 'stretch',
    width: '100%',
  },
  button: {
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    minHeight: 54,
  },
  buttonText: resolveAppTextStyle({
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.1,
  }),
  error: resolveAppTextStyle({
    marginTop: 8,
    marginBottom: 4,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  }),
  empty: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: resolveAppTextStyle({
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
    letterSpacing: -0.2,
  }),
  emptyBody: resolveAppTextStyle({
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
    marginTop: 4,
    fontWeight: '500',
  }),
  emptyAction: {
    marginTop: 12,
    alignSelf: 'stretch',
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
