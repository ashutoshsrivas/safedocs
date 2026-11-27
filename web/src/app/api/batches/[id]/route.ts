import { z } from "zod";
import { route } from "@/server/http/route";
import { getBatch, retryFailedInBatch } from "@/server/services/batches";

export const GET = route<{ id: string }>("documents:read", async ({ params }) => ({
  batch: await getBatch(z.uuid().parse(params.id)),
}));

/** Retry every failed document in the batch. */
export const POST = route<{ id: string }>("documents:issue", async ({ params, auth, meta }) => ({
  retried: await retryFailedInBatch(auth.user, z.uuid().parse(params.id), meta),
}));
