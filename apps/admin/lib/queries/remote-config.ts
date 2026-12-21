import "server-only";
import { appRemoteConfigTable } from "@munib-tracker/db/schema";
import { getDb } from "../db";
import { describeRemoteConfig, type RemoteConfigState } from "../remote-config-admin";

/** Every stored remote-config row (a handful — no paging, no cache). */
export async function listRemoteConfigRows() {
  return getDb()
    .select({
      key: appRemoteConfigTable.key,
      value: appRemoteConfigTable.value,
      updatedAt: appRemoteConfigTable.updatedAt,
      updatedByEmail: appRemoteConfigTable.updatedByEmail,
    })
    .from(appRemoteConfigTable);
}

/** What the API currently serves (merged with defaults), plus who changed it last. */
export async function getRemoteConfigState(): Promise<RemoteConfigState> {
  return describeRemoteConfig(await listRemoteConfigRows());
}
