import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Schedules } from "./client/schedules";

const title = "Conditional schedules";

function SchedulesItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="CalendarClock"
      label={title}
      active={currentScreen?.screenId === "schedules"}
      onPress={() => openScreen({ screenId: "schedules" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "schedules", title, Component: Schedules });
  client.addSidebarHeaderItem({ id: "schedules", title, Component: SchedulesItem });
  return () => {};
}
