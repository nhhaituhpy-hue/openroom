export type StorageMode = 'server' | 'both' | 'drive' | 'temporary';
export type StorageState = {
  driveRevision: string; storageRevision: string; driveConnected: boolean;
  storagePolicy: { mode: StorageMode; days: number };
};
const modes = new Set(['server','both','drive','temporary']);
const periods = new Set(['1','3','7','15','30']);
export function validStorage(state: Partial<StorageState> | undefined): state is StorageState {
  return typeof state?.storageRevision === 'string' && !!state.storageRevision &&
    typeof state.driveRevision === 'string' && !!state.driveRevision && typeof state.driveConnected === 'boolean' &&
    !!state.storagePolicy && modes.has(state.storagePolicy.mode) && Number.isInteger(state.storagePolicy.days) &&
    periods.has(String(state.storagePolicy.days));
}
export function storageRequest(state: StorageState | undefined, mode: string, days: string) {
  if (!validStorage(state) || !modes.has(mode) || !periods.has(days) || (mode !== 'server' && !state.driveConnected)) return null;
  return { mode, days:Number(days), storageRevision:state.storageRevision, driveRevision:state.driveRevision };
}
export type PolicyRequest = NonNullable<ReturnType<typeof storageRequest>>;
export function confirmedPolicy(request: PolicyRequest, result?: Partial<StorageState> & { ok?: boolean }): boolean {
  return result?.ok === true && validStorage(result) && result.storagePolicy.mode === request.mode &&
    (request.mode !== 'temporary' || result.storagePolicy.days === request.days);
}
