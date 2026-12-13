import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

type Props = {
  percent: number;
  size?: number;
  stroke?: number;
  color: string;
  trackColor?: string;
  labelColor?: string;
};

export function ProgressRing({
  percent,
  size = 48,
  stroke = 5,
  color,
  trackColor = '#E8EAF0',
  labelColor = '#1A1D26',
}: Props) {
  const radius = Math.max(1, (size - stroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const safe = Number.isFinite(percent) ? percent : 0;
  const clamped = Math.max(0, Math.min(100, safe));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={trackColor}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={offset}
          strokeLinecap="round"
          rotation="-90"
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <Text style={{ color: labelColor, fontSize: 11, fontWeight: '800' }}>
        {Math.round(clamped)}%
      </Text>
    </View>
  );
}
