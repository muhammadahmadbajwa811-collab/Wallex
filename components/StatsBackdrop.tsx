import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

type Props = {
  height: number;
  topInset: number;
  isDark: boolean;
};

/**
 * Adaptive pure-vector Statistics hero backdrop.
 * - Sweeping layered coral/plum dunes adapt cleanly edge-to-edge on every phone width.
 * - Floating 3-card analytics cluster + glowing orbital ellipses are aspect-locked and positioned
 *   inside the viewport so ALL cards and dunes display 100% completely with zero blur or cropping.
 */
export function StatsBackdrop({ height, topInset, isDark }: Props) {
  const { width } = useWindowDimensions();
  const safeW = Math.max(width, 320);
  const safeH = Math.max(height, 220);

  // Cluster scales smoothly to phone width while leaving generous breathing room for left-hand totals.
  const clusterW = Math.round(Math.min(Math.max(safeW * 0.54, 176), 228));
  const clusterH = Math.round(clusterW * 0.58);
  const clusterTop = Math.max(topInset + 48, Math.round(safeH * 0.24));

  return (
    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} pointerEvents="none">
      {/* Layer 1: Responsive Sky + Layered Glowing Dunes */}
      <Svg
        width={safeW}
        height={safeH}
        viewBox="0 0 400 260"
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={isDark ? '#090A12' : '#FFF9F4'} />
            <Stop offset="0.56" stopColor={isDark ? '#120E1D' : '#FFEDE1'} />
            <Stop offset="1" stopColor={isDark ? '#231219' : '#FFD3BA'} />
          </LinearGradient>

          <RadialGradient id="sunGlow" cx="72%" cy="42%" rx="44%" ry="46%">
            <Stop offset="0" stopColor="#FF6B3D" stopOpacity={isDark ? '0.32' : '0.22'} />
            <Stop offset="0.6" stopColor="#FF8E53" stopOpacity={isDark ? '0.1' : '0.08'} />
            <Stop offset="1" stopColor="#FF5B3D" stopOpacity="0" />
          </RadialGradient>

          <LinearGradient id="farDune" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={isDark ? '#1D162F' : '#FFE1CE'} />
            <Stop offset="1" stopColor={isDark ? '#120E1C' : '#FFC2A0'} />
          </LinearGradient>

          <LinearGradient id="midDune" x1="0.15" y1="0" x2="0.85" y2="1">
            <Stop offset="0" stopColor={isDark ? '#4A1A1F' : '#FF6E47'} />
            <Stop offset="0.55" stopColor={isDark ? '#24111C' : '#FF8F59'} />
            <Stop offset="1" stopColor={isDark ? '#120B16' : '#FFA974'} />
          </LinearGradient>

          <LinearGradient id="frontDune" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={isDark ? '#5C2019' : '#FF5B3D'} />
            <Stop offset="0.5" stopColor={isDark ? '#2C1116' : '#FF7547'} />
            <Stop offset="1" stopColor={isDark ? '#431817' : '#FF5235'} />
          </LinearGradient>

          <LinearGradient id="ridgeStroke" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={isDark ? '#FF8A4C' : '#FFE3CC'} stopOpacity="0.95" />
            <Stop offset="0.5" stopColor={isDark ? '#FF5B3D' : '#FFF1E4'} stopOpacity="0.8" />
            <Stop offset="1" stopColor={isDark ? '#FFB26B' : '#FFE0C4'} stopOpacity="0.95" />
          </LinearGradient>
        </Defs>

        {/* Sky */}
        <Rect x="0" y="0" width="400" height="260" fill="url(#skyGrad)" />
        <Rect x="0" y="0" width="400" height="260" fill="url(#sunGlow)" />

        {/* Far soft dune peaks */}
        <Path
          d="M-10,178 Q55,126 112,160 Q176,196 246,154 Q314,116 410,152 L410,260 L-10,260 Z"
          fill="url(#farDune)"
          opacity={isDark ? 0.92 : 0.78}
        />

        {/* Mid sculpted dune */}
        <Path
          d="M-10,184 Q42,150 96,176 Q146,128 192,154 Q248,186 306,162 Q358,136 410,164 L410,260 L-10,260 Z"
          fill="url(#midDune)"
        />
        <Path
          d="M-10,184 Q42,150 96,176 Q146,128 192,154 Q248,186 306,162 Q358,136 410,164"
          fill="none"
          stroke={isDark ? '#FF6E3D' : '#FFD6BD'}
          strokeWidth={isDark ? '1.4' : '1.2'}
          strokeOpacity={isDark ? 0.65 : 0.7}
        />

        {/* Foreground sweeping dune wave */}
        <Path
          d="M-10,204 Q68,166 154,210 Q232,248 310,198 Q360,168 410,190 L410,260 L-10,260 Z"
          fill="url(#frontDune)"
        />
        {/* Soft glow under-stroke */}
        <Path
          d="M-10,204 Q68,166 154,210 Q232,248 310,198 Q360,168 410,190"
          fill="none"
          stroke={isDark ? '#FF6A3D' : '#FFF4EB'}
          strokeWidth="5"
          strokeOpacity={isDark ? 0.25 : 0.32}
        />
        {/* Crisp sunlit ridge crest */}
        <Path
          d="M-10,204 Q68,166 154,210 Q232,248 310,198 Q360,168 410,190"
          fill="none"
          stroke="url(#ridgeStroke)"
          strokeWidth="1.8"
        />
      </Svg>

      {/* Layer 2: Aspect-Locked Floating Analytics Cards + Orbital Ring (ALWAYS 100% uncropped) */}
      <View
        style={{
          position: 'absolute',
          right: 6,
          top: clusterTop,
          width: clusterW,
          height: clusterH,
        }}>
        <Svg
          width={clusterW}
          height={clusterH}
          viewBox="0 0 240 138"
          preserveAspectRatio="xMidYMid meet">
          <Defs>
            <LinearGradient id="heroTile" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FF944D" />
              <Stop offset="0.52" stopColor="#FF5B3D" />
              <Stop offset="1" stopColor="#DE3526" />
            </LinearGradient>
            <LinearGradient id="orbitStroke" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#FF6B3D" stopOpacity="0.9" />
              <Stop offset="0.5" stopColor="#FFB067" stopOpacity="0.95" />
              <Stop offset="1" stopColor="#FF5B3D" stopOpacity="0.85" />
            </LinearGradient>
            <LinearGradient id="glassCard" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={isDark ? '#262B42' : '#FFFFFF'} stopOpacity={isDark ? '0.95' : '0.96'} />
              <Stop offset="1" stopColor={isDark ? '#181C2E' : '#FFF2EA'} stopOpacity="0.92" />
            </LinearGradient>
          </Defs>

          {/* Back orbital ellipses */}
          <Ellipse
            cx="120"
            cy="78"
            rx="102"
            ry="29"
            fill="none"
            stroke="url(#orbitStroke)"
            strokeWidth="1.5"
            strokeOpacity={isDark ? 0.78 : 0.72}
          />
          <Ellipse
            cx="124"
            cy="84"
            rx="78"
            ry="22"
            fill="none"
            stroke="#FF944D"
            strokeWidth="1"
            strokeOpacity={isDark ? 0.45 : 0.4}
          />

          {/* Orbital glowing dots */}
          <Circle cx="18" cy="76" r="4.5" fill="#FF6B3D" />
          <Circle cx="18" cy="76" r="8" fill="#FF6B3D" opacity="0.24" />
          <Circle cx="69" cy="100" r="4" fill="#FF8442" />
          <Circle cx="69" cy="100" r="7" fill="#FF8442" opacity="0.22" />
          <Circle cx="195" cy="96" r="3.6" fill="#FF6B3D" />

          {/* Left mini donut analytics card */}
          <G transform="translate(22, 30) rotate(-5)">
            <Rect
              x="0"
              y="0"
              width="58"
              height="36"
              rx="9"
              fill="url(#glassCard)"
              stroke={isDark ? '#3A4260' : '#FFE0CF'}
              strokeWidth="1"
            />
            {/* Mini donut ring */}
            <Circle
              cx="16"
              cy="18"
              r="7.5"
              fill="none"
              stroke={isDark ? '#323850' : '#F3E5DC'}
              strokeWidth="3.5"
            />
            <Path
              d="M16 10.5 A7.5 7.5 0 1 1 9.8 22.3"
              fill="none"
              stroke="#FF5B3D"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            {/* Mini metric lines */}
            <Rect x="29" y="12" width="20" height="3.2" rx="1.6" fill="#FF7E4F" />
            <Rect
              x="29"
              y="18.5"
              width="14"
              height="2.8"
              rx="1.4"
              fill={isDark ? '#697293' : '#D4B9AC'}
            />
            <Rect
              x="29"
              y="24"
              width="17"
              height="2.4"
              rx="1.2"
              fill={isDark ? '#4B5370' : '#E6D2C7'}
            />
          </G>

          {/* Right mini bar-chart analytics card */}
          <G transform="translate(166, 38) rotate(5)">
            <Rect
              x="0"
              y="0"
              width="56"
              height="35"
              rx="9"
              fill="url(#glassCard)"
              stroke={isDark ? '#3A4260' : '#FFE0CF'}
              strokeWidth="1"
            />
            {/* 4 mini coral bars */}
            <Rect x="9" y="19" width="3.6" height="8" rx="1.5" fill="#FF9A62" />
            <Rect x="14.5" y="15" width="3.6" height="12" rx="1.5" fill="#FF7B47" />
            <Rect x="20" y="17" width="3.6" height="10" rx="1.5" fill="#FF643B" />
            <Rect x="25.5" y="11" width="3.6" height="16" rx="1.5" fill="#FF5B3D" />
            {/* 2 metric lines */}
            <Rect x="34" y="14" width="14" height="2.8" rx="1.4" fill="#FF7E4F" />
            <Rect
              x="34"
              y="20"
              width="11"
              height="2.5"
              rx="1.25"
              fill={isDark ? '#697293' : '#D4B9AC'}
            />
          </G>

          {/* Center glowing hero growth-chart tile */}
          <G transform="translate(88, 22) rotate(5)">
            {/* Soft under-glow */}
            <Rect
              x="3"
              y="7"
              width="66"
              height="66"
              rx="16"
              fill="#FF5B3D"
              opacity={isDark ? 0.35 : 0.22}
            />
            {/* Main coral tile */}
            <Rect
              x="0"
              y="0"
              width="66"
              height="66"
              rx="16"
              fill="url(#heroTile)"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.2"
            />
            {/* 4 rising white bars */}
            <Rect x="13" y="42" width="7.5" height="13" rx="2.5" fill="#FFFFFF" opacity="0.88" />
            <Rect x="24" y="36" width="7.5" height="19" rx="2.5" fill="#FFFFFF" opacity="0.93" />
            <Rect x="35" y="30" width="7.5" height="25" rx="2.5" fill="#FFFFFF" opacity="0.96" />
            <Rect x="46" y="23" width="7.5" height="32" rx="2.5" fill="#FFFFFF" />
            {/* Rising trend arrow */}
            <Path
              d="M14 34 L25 26 L36 27 L52 14"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M45.5 13.5 L53 13.5 L52 20.5"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}
