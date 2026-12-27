import type { PluginServerContext } from "@getpaseo/plugin/server";
import { homedir } from "node:os";
import { join } from "node:path";
import { createEngine } from "./server/engine";
import {
  logsRpc,
  nativeRpc,
  saveNativeRpc,
  controlRpc,
  statusRpc,
  editRpc,
  changeRpc,
} from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const engine = createEngine(
    join(home, "plugin-data", "conditional-schedules"),
    async (title, body) => {
      const result = await server.notifications.send({
        title,
        body,
        open: { type: "screen", screenId: "schedules" },
      });
      if (result.status !== "sent" && result.status !== "deduplicated")
        throw Error("Notification " + result.status);
    },
  );
  server.handle(statusRpc, engine.status);
  server.handle(controlRpc, engine.control);
  server.handle(editRpc, engine.edit);
  server.handle(changeRpc, engine.change);
  server.handle(logsRpc, engine.logs);
  server.handle(nativeRpc, engine.native.read);
  server.handle(saveNativeRpc, engine.native.save);
  const timer = setInterval(engine.tick, 5000);
  return () => {
    clearInterval(timer);
    engine.stop();
  };
}
