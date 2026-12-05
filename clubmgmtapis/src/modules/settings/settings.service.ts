import type { Db } from "../../db/client.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { insightSettingsOf, publicSettings, settingsRepo } from "./settings.repo.js";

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
        openingHours?: { opening: string; closing: string } | null;
        creditOverdueDays?: number;
        creditTargetPaise?: number | null;
        insightSettings?: Partial<Record<string, number>>;
      },
      actor: Actor & { userId: string },
    ) {
      return db.transaction(async (tx) => {
        const before = await settingsRepo.get(tx, true);
        const { openingHours, insightSettings, ...plain } = patch;
        const after = await settingsRepo.update(
          tx,
          {
            ...plain,
            ...(openingHours !== undefined
              ? {
                  openingTime: openingHours?.opening ?? null,
                  closingTime: openingHours?.closing ?? null,
                }
              : {}),
            // Thresholds merge into what is stored, so one can be changed at a time.
            ...(insightSettings
              ? { insightSettings: { ...insightSettingsOf(before), ...insightSettings } }
              : {}),
          },
          actor.userId,
        );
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
