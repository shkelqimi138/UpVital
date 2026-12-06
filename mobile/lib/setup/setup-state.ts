// Install-wide completion flag shared by first-launch setup and the root navigation guard.
import AsyncStorage from "@react-native-async-storage/async-storage";

const SETUP_DONE_KEY = "upvital.setup-done.v1";

export async function isSetupDone(): Promise<boolean> {
  const stored = await AsyncStorage.getItem(SETUP_DONE_KEY).catch(() => null);
  return stored === "1";
}

export async function markSetupDone(): Promise<void> {
  await AsyncStorage.setItem(SETUP_DONE_KEY, "1");
}
