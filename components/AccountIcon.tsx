import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { resolveAccountBrand } from '@/constants/AccountBrands';
import type { AccountKind } from '@/constants/Banks';
import { getAccountIconUrl } from '@/lib/accounts';

type Props = {
  name: string;
  kind?: AccountKind;
  size?: number;
  style?: StyleProp<ViewStyle>;
  /** Storage path — resolved to a signed URL. */
  iconPath?: string | null;
  /** Local file / already-signed preview. Wins over iconPath. */
  imageUri?: string | null;
};

export function AccountIcon({ name, kind, size = 44, style, iconPath, imageUri }: Props) {
  const brand = resolveAccountBrand(name, kind);
  const radius = size * 0.32;
  const [remoteUri, setRemoteUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const candidate = imageUri || remoteUri;
  const photo = candidate && candidate !== failedUri ? candidate : null;
  const showLogo = !photo && Boolean(brand.logo);

  useEffect(() => {
    if (imageUri || !iconPath) {
      setRemoteUri(null);
      return;
    }
    let active = true;
    getAccountIconUrl(iconPath)
      .then((url) => {
        if (active) setRemoteUri(url);
      })
      .catch(() => {
        if (active) setRemoteUri(null);
      });
    return () => {
      active = false;
    };
  }, [iconPath, imageUri]);

  useEffect(() => {
    setFailedUri(null);
  }, [candidate]);

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: photo || showLogo ? '#FFFFFF' : brand.bg,
        },
        style,
      ]}>
      {photo ? (
        <Image
          source={{ uri: photo }}
          style={{ width: size, height: size }}
          resizeMode="cover"
          onError={() => setFailedUri(photo)}
        />
      ) : showLogo && brand.logo ? (
        <Image
          source={brand.logo}
          style={{ width: size, height: size }}
          resizeMode="contain"
        />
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
