import { z } from "zod";
import { ROLES } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { createUser, listUsers } from "@/server/services/users";

const body = z.object({
  email: z.email("Enter a valid email address.").max(200),
  name: z.string().trim().min(2, "Enter the person's name.").max(120),
  role: z.enum(ROLES),
});

export const GET = route("users:manage", async () => ({ users: await listUsers() }));

export const POST = route("users:manage", async ({ req, auth, meta }) => {
  const input = await readJson(req, body);
  return createUser(auth.user, input, meta);
});
