import { route } from "@/server/http/route";
import { ledger } from "@/server/ledger";

export const GET = route("network:read", async () => ({ status: await ledger().status() }));
