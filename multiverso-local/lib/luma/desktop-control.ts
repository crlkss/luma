import { timingSafeEqual } from "node:crypto";
import { secret } from "../runtime-env";

export function ownsBackend(request: Request) {
  const supplied = Buffer.from(request.headers.get("x-prisma-relay-control") || "");
  const expected = Buffer.from(secret("PRISMA_RELAY_CONTROL"));
  return expected.length > 0 && supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
