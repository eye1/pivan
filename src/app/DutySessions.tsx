import { useDutyLaunches } from "../features/session-launch/hooks/useDutyLaunches";

export function DutySessions({ enabled }: { enabled: boolean }) {
  useDutyLaunches(enabled);
  return null;
}
