import { supabase } from "@/integrations/supabase/client";

/**
 * Reserve space before an upload, then commit or release it.
 *
 * Every file the app stores goes through this. The database takes a lock per
 * company, so two uploads at once can't both fit into the last free space, and
 * when the company's storage limit is enforced it refuses a file that won't
 * fit, with a message for the uploader. A reservation left pending (a closed
 * tab mid-upload) expires after an hour at the next reconciliation.
 * See 20261230120000_storage_accounting_and_enforcement.sql.
 */
export async function reserveStorage(
  companyId: string,
  bucket: string,
  path: string,
  bytes: number,
): Promise<string> {
  const { data, error } = await supabase.rpc("reserve_storage", {
    _company: companyId,
    _bucket: bucket,
    _path: path,
    _bytes: bytes,
  });
  if (error) throw error;
  return data as string;
}

/** Commit once the file is stored, release when the upload failed. Never throws. */
export async function finishStorageReservation(id: string, committed: boolean): Promise<void> {
  const { error } = await supabase.rpc("finish_storage_reservation", {
    _id: id,
    _committed: committed,
  });
  // The hourly reconciliation tidies anything left pending; an upload that
  // worked must not be reported as failed because this bookkeeping didn't.
  if (error) console.warn("[storage] could not finish reservation:", error.message);
}
