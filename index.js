import 'react-native-gesture-handler';
import { applyAppFont } from './lib/applyAppFont';
import { applyKeyboardScrollDefaults } from './lib/applyKeyboardScrollDefaults';

// Must run before any screen StyleSheet.create / ScrollView usage.
applyAppFont();
applyKeyboardScrollDefaults();

import 'expo-router/entry';
