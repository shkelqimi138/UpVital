// First-launch setup for workout units and optional starting weight, height and birth year.
import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Keyboard, Platform, Settings, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Field,
  FormCard,
  FormMessage,
  Hint,
  PrimaryButton,
  ProfilePage,
  TextButton,
} from "../../components/profile/form";
import { Chip } from "../../components/train/ui";
import { apiGet, friendlyMessage } from "../../lib/api/client";
import { updateProfile, type Profile } from "../../lib/api/profile";
import { logWeight } from "../../lib/api/weight";
import { useAuth } from "../../lib/auth/auth-context";
import { useAnnouncedState, useScreenActiveRef } from "../../lib/hooks/announce";
import { loadPreferences, setPreference } from "../../lib/preferences";
import { runSetupSaves, type SetupSave, type SetupSaveFailure } from "../../lib/setup/setup-save";
import { markSetupDone } from "../../lib/setup/setup-state";
import {
  defaultSetupWeightUnit,
  setupBirthdate,
  setupHeightInput,
  setupHeightUnit,
  setupTemperatureUnit,
  setupWeightInput,
} from "../../lib/setup/setup-validation";
import { spacing, typography, useTheme } from "../../lib/theme";
import { newClientId } from "../../lib/train/live-draft";
import { formatHeight, type WeightUnit } from "../../lib/units";

const TITLES = [
  "Choose your units",
  "What’s your weight?",
  "What’s your height?",
  "What year were you born?",
];
const EMPTY_HEIGHT = { cm: "", feet: "", inches: "" };

function deviceWeightUnit(): WeightUnit {
  const appleLocale: unknown = Platform.OS === "ios" ? Settings.get("AppleLocale") : undefined;
  const locale =
    typeof appleLocale === "string" ? appleLocale : Intl.DateTimeFormat().resolvedOptions().locale;
  return defaultSetupWeightUnit(locale);
}

export default function SetupScreen() {
  const { session } = useAuth();
  const userId = session?.user.id;
  if (!userId) return null;
  return <SetupForm key={userId} userId={userId} />;
}

function SetupForm({ userId }: { userId: string }) {
  const router = useRouter();
  const { colors, textColor } = useTheme();
  const active = useScreenActiveRef();
  const [unit, setUnit] = useState(deviceWeightUnit);
  const [step, setStep] = useState(0);
  const [weight, setWeight] = useState("");
  const [height, setHeight] = useState(EMPTY_HEIGHT);
  const [year, setYear] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SetupSaveFailure | null>(null);
  const [error, setError] = useAnnouncedState(active);
  const tasks = useRef<SetupSave[]>([]);
  const running = useRef(false);
  const heightUnit = setupHeightUnit(unit);

  function chooseUnit(next: WeightUnit) {
    if (next === unit) return;
    setUnit(next);
    // A number typed in one unit must never be saved as if it were typed in the other.
    setWeight("");
    setHeight(EMPTY_HEIGHT);
  }

  function goTo(next: number, message: string | null = null) {
    Keyboard.dismiss();
    setError(message);
    setStep(next);
  }

  async function saveFrom(first: number) {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    const stopped = await runSetupSaves(tasks.current, first);
    running.current = false;
    setSaving(false);
    if (!active.current) return;
    if (stopped) {
      setFailure(stopped);
      setError(`Couldn’t save ${stopped.label}. ${friendlyMessage(stopped.error)}`);
      return;
    }
    router.replace("/(tabs)");
  }

  function finish(birthdate: string | null) {
    const now = new Date();
    const startWeight = weight ? setupWeightInput(weight, unit, now) : null;
    if (startWeight && !startWeight.ok) {
      goTo(1, startWeight.error);
      return;
    }
    const startHeight =
      height.cm || height.feet || height.inches ? setupHeightInput(height, heightUnit) : null;
    if (startHeight && !startHeight.ok) {
      goTo(2, startHeight.error);
      return;
    }
    const plan: SetupSave[] = [
      {
        label: "your units",
        optional: false,
        write: async () => {
          await loadPreferences(userId);
          setPreference("weight", unit);
          setPreference("height", heightUnit);
          setPreference("temperature", setupTemperatureUnit(unit));
        },
      },
    ];
    if (startWeight) {
      const input = { ...startWeight.value, clientId: newClientId() };
      plan.push({ label: "your weight", optional: true, write: () => logWeight(input) });
    }
    if (startHeight) {
      const heightCm = startHeight.value;
      plan.push({
        label: `your height (${formatHeight(heightCm, heightUnit)})`,
        optional: true,
        write: () => updateProfile({ heightCm }),
      });
    }
    if (birthdate) {
      plan.push({
        label: "your birth year",
        optional: true,
        write: async () => {
          // Check the server before writing an approximate date, even after an earlier failure.
          const profile = await apiGet<Profile>("/profile", { cache: false, retry: false, userId });
          if (!profile.birthdate) await updateProfile({ birthdate });
        },
      });
    }
    plan.push({ label: "setup progress", optional: false, write: markSetupDone });
    tasks.current = plan;
    Keyboard.dismiss();
    void saveFrom(0);
  }

  function advance(skip = false) {
    if (running.current) return;
    if (step === 1) {
      if (skip) setWeight("");
      else {
        const result = setupWeightInput(weight, unit, new Date());
        if (!result.ok) return setError(result.error);
      }
    }
    if (step === 2) {
      if (skip) setHeight(EMPTY_HEIGHT);
      else {
        const result = setupHeightInput(height, heightUnit);
        if (!result.ok) return setError(result.error);
      }
    }
    if (step !== 3) return goTo(step + 1);
    if (skip) return finish(null);
    const result = setupBirthdate(year, new Date().getFullYear());
    if (!result.ok) return setError(result.error);
    finish(result.value);
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <ProfilePage>
        {failure ? (
          <>
            <Text style={[typography.screenTitle, { color: textColor }]} accessibilityRole="header">
              Finish setup
            </Text>
            <FormMessage error={error} />
            <PrimaryButton label="Try again" busy={saving} onPress={() => void saveFrom(failure.index)} />
            {failure.optional && (
              <TextButton
                label="Skip this save"
                disabled={saving}
                onPress={() => void saveFrom(failure.index + 1)}
              />
            )}
          </>
        ) : (
          <>
            <Text style={[typography.label, { color: colors.textSecondary }]}>
              Step {step + 1} of {TITLES.length}
            </Text>
            <Text style={[typography.screenTitle, { color: textColor }]} accessibilityRole="header">
              {TITLES[step]}
            </Text>
            {step === 0 && (
              <>
                <Hint>Use these units for workouts and body measurements.</Hint>
                <View style={styles.row}>
                  <Chip label="Kilograms (kg)" selected={unit === "kg"} onPress={() => chooseUnit("kg")} />
                  <Chip label="Pounds (lb)" selected={unit === "lb"} onPress={() => chooseUnit("lb")} />
                </View>
              </>
            )}
            {step === 1 && (
              <FormCard>
                <Field
                  label={`Weight (${unit})`}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  value={weight}
                  onChangeText={setWeight}
                />
              </FormCard>
            )}
            {step === 2 && (
              <FormCard>
                {heightUnit === "cm" ? (
                  <Field
                    label="Height (cm)"
                    keyboardType="number-pad"
                    returnKeyType="done"
                    value={height.cm}
                    onChangeText={(cm) => setHeight({ ...height, cm })}
                  />
                ) : (
                  <View style={styles.row}>
                    <View style={styles.field}>
                      <Field
                        label="Feet"
                        keyboardType="number-pad"
                        returnKeyType="done"
                        value={height.feet}
                        onChangeText={(feet) => setHeight({ ...height, feet })}
                      />
                    </View>
                    <View style={styles.field}>
                      <Field
                        label="Inches"
                        keyboardType="number-pad"
                        returnKeyType="done"
                        value={height.inches}
                        onChangeText={(inches) => setHeight({ ...height, inches })}
                      />
                    </View>
                  </View>
                )}
              </FormCard>
            )}
            {step === 3 && (
              <FormCard>
                <Field
                  label="Birth year"
                  placeholder="YYYY"
                  keyboardType="number-pad"
                  returnKeyType="done"
                  maxLength={4}
                  editable={!saving}
                  value={year}
                  onChangeText={setYear}
                />
              </FormCard>
            )}
            <FormMessage error={error} />
            <PrimaryButton
              label={step === 3 ? "Finish" : "Continue"}
              busy={saving}
              onPress={() => advance()}
            />
            {step > 0 && (
              <>
                <TextButton label="Skip for now" onPress={() => advance(true)} disabled={saving} />
                <TextButton label="Back" onPress={() => goTo(step - 1)} disabled={saving} />
              </>
            )}
          </>
        )}
      </ProfilePage>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  field: { flex: 1 },
});
