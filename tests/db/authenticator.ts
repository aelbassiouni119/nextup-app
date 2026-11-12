import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { sql, type TestUser } from "./helpers";

/**
 * A tiny software passkey for tests: it holds a P-256 key and produces the same signed
 * answers a phone's authenticator would, so the server's verification runs for real.
 */
export type SoftKey = { credentialId: string; privateKey: KeyObject; cosePublicKey: Buffer };

const b64 = (bytes: Buffer) => bytes.toString("base64url");

export function newSoftKey(): SoftKey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  // COSE key as CBOR: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
  const cosePublicKey = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x,
    Buffer.from([0x22, 0x58, 0x20]), y,
  ]);
  return { credentialId: b64(randomBytes(16)), privateKey, cosePublicKey };
}

/** Registers the software passkey for a user directly in the database. */
export async function enrol(user: TestUser, key: SoftKey, counter = 0): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.vault_credentials (user_id, credential_id, public_key, counter, device_name)
    values (${user.id}, ${key.credentialId}, ${b64(key.cosePublicKey)}, ${counter}, 'Test phone')
    returning id`;
  await sql`update public.profiles set vault_ever_enrolled = true where id = ${user.id}`;
  return row.id;
}

export function assertion(
  key: SoftKey,
  input: { challenge: string; origin?: string; rpId?: string; counter?: number; userVerified?: boolean },
) {
  const origin = input.origin ?? new URL(process.env.NEXT_PUBLIC_APP_URL!).origin;
  const rpId = input.rpId ?? new URL(process.env.NEXT_PUBLIC_APP_URL!).hostname;
  const flags = 0x01 | (input.userVerified === false ? 0 : 0x04); // user present, user verified
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(input.counter ?? 1);
  const authenticatorData = Buffer.concat([createHash("sha256").update(rpId).digest(), Buffer.from([flags]), counter]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: input.challenge, origin, crossOrigin: false }));
  const signature = sign("sha256", Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]), key.privateKey);

  return {
    id: key.credentialId,
    rawId: key.credentialId,
    type: "public-key" as const,
    response: { authenticatorData: b64(authenticatorData), clientDataJSON: b64(clientDataJSON), signature: b64(signature) },
    clientExtensionResults: {},
  };
}
