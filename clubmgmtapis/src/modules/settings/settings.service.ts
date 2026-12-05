import type { Db } from "../../db/client.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { publicSettings, settingsRepo } from "./settings.repo.js";

export function createSettingsService(deps: { db: Db }) {
  const { db } = deps;
  return {
    async get() {
      return publicSettings(await settingsRepo.get(db));
    },

    async update(
      patch: {
        clubName?: string;
        timezone?: string;
        businessDayCutoffHour?: number;
        billPrefix?: string;
        allowNegativeStock?: boolean;
      },
      actor: Actor & { userId: string },
    ) {
      return db.transaction(async (tx) => {
        const before = await settingsRepo.get(tx, true);
        const after = await settingsRepo.update(tx, patch, actor.userId);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "settings",
          entityId: "1",
          action: "settings.update",
          before: publicSettings(before),
          after: publicSettings(after),
        });
        return publicSettings(after);
      });
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
