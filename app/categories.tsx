import { Redirect } from 'expo-router';

/** Categories live under Categories / Keywords (`/capture-keywords`). */
export default function CategoriesScreen() {
  return <Redirect href="/capture-keywords" />;
}
