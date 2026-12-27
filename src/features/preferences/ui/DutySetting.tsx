import { readDuty, saveDuty } from "../../../services/duty";
import { SavedCheckboxSetting } from "./NeedsYouNotificationSetting";

export function DutySetting() {
  return (
    <SavedCheckboxSetting
      label="Duty"
      descriptionId="duty-description"
      description="Handles Autostart, reviews, friction and failed CI when no epic assistant is watching."
      loadError="Duty is off"
      saveError="Could not save Duty"
      read={readDuty}
      write={saveDuty}
    />
  );
}
