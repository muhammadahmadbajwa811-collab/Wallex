import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, {
  Defs,
  Ellipse,
  LinearGradient as SvgLinearGradient,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';

/** Soft orange wisps — identical in light and dark (only the page fill changes). */
export function WalletDarkAtmosphere({ height = 720 }: { height?: number }) {
  const { width } = useWindowDimensions();
  const w = Math.max(320, width);
  return (
    <View pointerEvents="none" style={[styles.atmosphere, { height }]}>
      <Svg width={w} height={height}>
        <Defs>
          <RadialGradient id="walletGlowA" cx="18%" cy="12%" r="52%">
            <Stop offset="0%" stopColor="#FF5B3D" stopOpacity="0.2" />
            <Stop offset="100%" stopColor="#FF5B3D" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="walletGlowB" cx="92%" cy="38%" r="46%">
            <Stop offset="0%" stopColor="#FF7A45" stopOpacity="0.16" />
            <Stop offset="100%" stopColor="#FF7A45" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="walletGlowC" cx="35%" cy="70%" r="55%">
            <Stop offset="0%" stopColor="#FF4E3D" stopOpacity="0.12" />
            <Stop offset="100%" stopColor="#FF4E3D" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Ellipse cx={w * 0.1} cy={40} rx={w * 0.5} ry={110} fill="url(#walletGlowA)" />
        <Ellipse cx={w * 0.95} cy={220} rx={w * 0.48} ry={140} fill="url(#walletGlowB)" />
        <Ellipse cx={w * 0.35} cy={460} rx={w * 0.7} ry={115} fill="url(#walletGlowC)" />
        <Path
          d={`M ${-40} ${140}
              C ${w * 0.25} ${85}, ${w * 0.48} ${210}, ${w * 0.72} ${165}
              S ${w * 1.08} ${130}, ${w + 40} ${185}`}
          stroke="#FF5B3D"
          strokeOpacity={0.1}
          strokeWidth={60}
          fill="none"
          strokeLinecap="round"
        />
        <Path
          d={`M ${-20} ${300}
              C ${w * 0.28} ${255}, ${w * 0.55} ${375}, ${w * 0.88} ${330}
              S ${w + 30} ${285}, ${w + 50} ${350}`}
          stroke="#FF7A45"
          strokeOpacity={0.075}
          strokeWidth={72}
          fill="none"
          strokeLinecap="round"
        />
        <Path
          d={`M ${w * 0.02} ${520}
              C ${w * 0.32} ${475}, ${w * 0.58} ${585}, ${w * 0.98} ${540}`}
          stroke="#FF5B3D"
          strokeOpacity={0.06}
          strokeWidth={50}
          fill="none"
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

type HeroShellProps = {
  /** Total painted height of the orange slab (content + wave). */
  height: number;
  /** Y where the flat content ends and the organic wave begins. */
  waveStartY: number;
};

/**
 * One continuous orange shape with a wavy bottom — no straight cut into black.
 * Amplitude uses fixed px so it still reads on wide web viewports.
 */
export function WalletHeroShell({ height, waveStartY }: HeroShellProps) {
  const { width } = useWindowDimensions();
  const w = Math.max(320, width);
  const amp = 78;

  const bottom = [
    `M0,0`,
    `L${w},0`,
    `L${w},${waveStartY + 18}`,
    `C${w * 0.88},${waveStartY + amp * 0.95}`,
    `${w * 0.74},${waveStartY + amp * 1.35}`,
    `${w * 0.58},${waveStartY + amp * 0.72}`,
    `C${w * 0.46},${waveStartY + amp * 0.28}`,
    `${w * 0.36},${waveStartY + amp * 0.22}`,
    `${w * 0.24},${waveStartY + amp * 0.78}`,
    `C${w * 0.14},${waveStartY + amp * 1.22}`,
    `${w * 0.06},${waveStartY + amp * 1.28}`,
    `0,${waveStartY + amp * 0.82}`,
    `Z`,
  ].join(' ');

  return (
    <View pointerEvents="none" style={[styles.heroShell, { height }]}>
      <Svg width={w} height={height}>
        <Defs>
          <SvgLinearGradient id="walletHeroGrad" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor="#FF8A55" />
            <Stop offset="45%" stopColor="#FF5B3D" />
            <Stop offset="100%" stopColor="#FF3D35" />
          </SvgLinearGradient>
        </Defs>
        <Path
          d={[
            `M0,${waveStartY + amp * 0.7}`,
            `C${w * 0.06},${waveStartY + amp * 1.25}`,
            `${w * 0.14},${waveStartY + amp * 1.15}`,
            `${w * 0.24},${waveStartY + amp * 0.7}`,
            `C${w * 0.36},${waveStartY + amp * 0.15}`,
            `${w * 0.46},${waveStartY + amp * 0.22}`,
            `${w * 0.58},${waveStartY + amp * 0.68}`,
            `C${w * 0.74},${waveStartY + amp * 1.3}`,
            `${w * 0.88},${waveStartY + amp * 0.9}`,
            `${w},${waveStartY + 14}`,
            `L${w},${height} L0,${height} Z`,
          ].join(' ')}
          fill="#FF5B3D"
          fillOpacity={0.24}
        />
        <Path d={bottom} fill="url(#walletHeroGrad)" />
        <Path
          d={`M ${-30} ${waveStartY * 0.42}
              C ${w * 0.22} ${waveStartY * 0.18}, ${w * 0.42} ${waveStartY * 0.68}, ${w * 0.68} ${waveStartY * 0.36}
              S ${w * 1.05} ${waveStartY * 0.22}, ${w + 40} ${waveStartY * 0.48}`}
          stroke="#FFFFFF"
          strokeOpacity={0.16}
          strokeWidth={46}
          fill="none"
          strokeLinecap="round"
        />
        <Path
          d={`M ${-40} ${waveStartY * 0.78}
              C ${w * 0.28} ${waveStartY * 0.58}, ${w * 0.55} ${waveStartY * 1.02}, ${w * 0.9} ${waveStartY * 0.72}
              L ${w + 40} ${waveStartY * 0.9} L ${-40} ${waveStartY * 1.05} Z`}
          fill="#000"
          fillOpacity={0.08}
        />
        <Ellipse
          cx={w * 0.82}
          cy={waveStartY * 0.26}
          rx={w * 0.3}
          ry={waveStartY * 0.32}
          fill="#FFFFFF"
          fillOpacity={0.11}
        />
      </Svg>
    </View>
  );
}

/** @deprecated kept for imports — prefer WalletHeroShell */
export function WalletHeroTexture(_props: { height: number }) {
  return null;
}

/** @deprecated kept for imports — prefer WalletHeroShell */
export function WalletHeroWaveEdge(_props: { fill?: string }) {
  return null;
}

const styles = StyleSheet.create({
  atmosphere: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 280,
    bottom: 0,
  },
  heroShell: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
