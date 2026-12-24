import { readDuty, saveDuty } from "../../../services/duty";
import { SavedCheckboxSetting } from "./NeedsYouNotificationSetting";

export function DutySetting() {
  return (
    <SavedCheckboxSetting
      label="Duty"
      descriptionId="duty-description"
      description="Starts short AI sessions by itself to handle reviews, friction and failed CI that no coordinator watches, in every epic."
      loadError="Duty is off"
      saveError="Could not save Duty"
      read={readDuty}
      write={saveDuty}
    />
  );
}
