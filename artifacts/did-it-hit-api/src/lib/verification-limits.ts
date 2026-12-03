import { pool } from "@workspace/dih-db";
import { InputError } from "./season";

export type CreditLimits = { opening: number; closing: number };
export async function creditLimits(): Promise<CreditLimits> {
  const saved=(await pool.query("SELECT value FROM settings WHERE key='verification_credit_limits'")).rows[0]?.value;
  return saved || {opening:1200,closing:1100};
}
export async function saveCreditLimits(limits: CreditLimits) {
  for(const n of [limits.opening,limits.closing])
    if(!Number.isSafeInteger(n)||n<0)throw new InputError("Credit caps must be non-negative whole numbers.");
  const lock=await pool.connect();
  try {
    if(!(await lock.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok)
      throw new InputError("Wait for the current run to finish before changing caps.",409);
    await pool.query("INSERT INTO settings(key,value) VALUES('verification_credit_limits',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(limits)]);
  }finally{await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
  return limits;
}
