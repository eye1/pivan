export function cockpitTabLabels() {
  return Array.from(document.querySelectorAll(".task-cockpit-tab")).map((tab) =>
    tab.textContent?.replace(/^[^A-Za-z]+/, ""),
  );
}
