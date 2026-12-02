// Device adapter for the workout in progress. The API cache prefix lets sign-out, account
// deletion and Delete my data remove the draft and cancel its rest alert.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createLiveDraftStorage } from "./live-draft-storage";
import { cancelRestAlert } from "./rest-timer";

export const { subscribeLiveDraft, loadLiveDraft, saveLiveDraft, clearLiveDraft } = createLiveDraftStorage(
  AsyncStorage,
  cancelRestAlert,
);
