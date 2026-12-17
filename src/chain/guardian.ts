/** Picks a guardian to address Plaintext-cipher calls at. Ported from palliora-gatekeeper-poc-chain's src/chain/palliora.ts, trimmed to just the on-chain query (no signer/keyring management -- wallet.ts owns that here). */
import { getApi, getGuardianAddress } from "@palliora.org/chainsdk";

export async function selectGuardians(count: number): Promise<string[]> {
  const api = await getApi();
  if (!api) throw new Error("Palliora API not connected");
  const addresses = (await api.query.guardian.guardians()).toHuman() as string[];
  if (addresses?.length >= count) return addresses.slice(0, count);
  const guardians = await getGuardianAddress();
  if (!guardians?.length || guardians.length < count) {
    throw new Error(`Not enough guardians available on-chain (need ${count}, both lookup paths checked)`);
  }
  return guardians.slice(0, count).map((g) => g.address);
}

export async function selectGuardian(): Promise<string> {
  const [first] = await selectGuardians(1);
  return first;
}
