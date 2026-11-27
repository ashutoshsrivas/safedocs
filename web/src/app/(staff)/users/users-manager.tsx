"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, Plus, ShieldCheck, ShieldOff, UserCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CopyButton, Dialog } from "@/components/ui/client";
import { Field, Input, Select } from "@/components/ui/form";
import { Badge, Table, Td, Th } from "@/components/ui/primitives";
import { ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES, type Role } from "@/lib/constants";
import { api, errorMessage } from "@/lib/client/api";
import { formatDateTime } from "@/lib/utils";

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
};

function TemporaryPassword({ value, onClose, email }: { value: string; onClose: () => void; email: string }) {
  return (
    <Dialog open onClose={onClose} title="Temporary password" description={`Give this to ${email} through a private channel. It is shown only once and must be changed at first sign-in.`} footer={<Button onClick={onClose}>Done</Button>}>
      <div className="flex items-center justify-between gap-3 rounded-md bg-canvas px-4 py-3">
        <code className="font-mono text-base tracking-wide">{value}</code>
        <CopyButton value={value} />
      </div>
    </Dialog>
  );
}

export function UsersManager({ users, currentUserId }: { users: UserRow[]; currentUserId: string }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", role: "ISSUER" as Role });
  const [busy, setBusy] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ value: string; email: string } | null>(null);

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setBusy(null);
  }

  return (
    <>
      <div className="flex justify-end border-b border-line px-5 py-3">
        <Button size="sm" onClick={() => setCreating(true)}>
          <Plus className="size-3.5" /> Add user
        </Button>
      </div>
      <Table>
        <thead>
          <tr>
            <Th>Person</Th>
            <Th>Role</Th>
            <Th className="hidden md:table-cell">Security</Th>
            <Th className="hidden lg:table-cell">Last sign-in</Th>
            <Th className="text-right">Actions</Th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const self = u.id === currentUserId;
            return (
              <tr key={u.id} className={u.isActive ? "" : "opacity-60"}>
                <Td>
                  <p className="font-medium">
                    {u.name} {self ? <span className="text-xs font-normal text-muted">(you)</span> : null}
                  </p>
                  <p className="text-xs text-muted">{u.email}</p>
                </Td>
                <Td>
                  <select
                    aria-label={`Role for ${u.name}`}
                    value={u.role}
                    disabled={self || busy !== null}
                    onChange={(e) =>
                      act(`role:${u.id}`, async () => {
                        await api(`/api/users/${u.id}`, { method: "PATCH", json: { role: e.target.value } });
                        toast.success(`${u.name} is now ${ROLE_LABELS[e.target.value as Role]}.`);
                      })
                    }
                    className="h-8 rounded-md border border-line-strong bg-white px-2 text-[0.8125rem] disabled:bg-canvas"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </Td>
                <Td className="hidden md:table-cell">
                  <div className="flex flex-wrap gap-1">
                    {!u.isActive ? <Badge tone="void">Disabled</Badge> : null}
                    {u.totpEnabled ? <Badge tone="seal">2FA on</Badge> : <Badge>2FA off</Badge>}
                    {u.mustChangePassword ? <Badge tone="pending">Temporary password</Badge> : null}
                  </div>
                </Td>
                <Td className="hidden text-muted lg:table-cell">{formatDateTime(u.lastLoginAt)}</Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Reset password"
                      loading={busy === `pw:${u.id}`}
                      disabled={self}
                      onClick={() =>
                        act(`pw:${u.id}`, async () => {
                          const res = await api<{ temporaryPassword: string }>(`/api/users/${u.id}`, { json: { action: "reset-password" } });
                          setSecret({ value: res.temporaryPassword, email: u.email });
                        })
                      }
                    >
                      <KeyRound className="size-3.5" /> <span className="hidden xl:inline">Reset password</span>
                    </Button>
                    {u.totpEnabled ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Reset two-factor sign-in"
                        loading={busy === `mfa:${u.id}`}
                        disabled={self}
                        onClick={() =>
                          act(`mfa:${u.id}`, async () => {
                            await api(`/api/users/${u.id}`, { json: { action: "reset-mfa" } });
                            toast.success(`Two-factor sign-in reset for ${u.name}.`);
                          })
                        }
                      >
                        <ShieldOff className="size-3.5" /> <span className="hidden xl:inline">Reset 2FA</span>
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      title={u.isActive ? "Disable" : "Enable"}
                      loading={busy === `active:${u.id}`}
                      disabled={self}
                      onClick={() =>
                        act(`active:${u.id}`, async () => {
                          await api(`/api/users/${u.id}`, { method: "PATCH", json: { isActive: !u.isActive } });
                          toast.success(u.isActive ? `${u.name} can no longer sign in.` : `${u.name} can sign in again.`);
                        })
                      }
                    >
                      {u.isActive ? <UserX className="size-3.5" /> : <UserCheck className="size-3.5" />}
                      <span className="hidden xl:inline">{u.isActive ? "Disable" : "Enable"}</span>
                    </Button>
                  </div>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="Add user"
        description="They receive a temporary password and must set their own at first sign-in."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button
              loading={busy === "create"}
              disabled={form.name.trim().length < 2 || !form.email.includes("@")}
              onClick={() =>
                act("create", async () => {
                  const res = await api<{ temporaryPassword: string }>("/api/users", { json: form });
                  setCreating(false);
                  setSecret({ value: res.temporaryPassword, email: form.email });
                  setForm({ name: "", email: "", role: "ISSUER" });
                })
              }
            >
              <ShieldCheck className="size-4" /> Create user
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Full name">{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />}</Field>
          <Field label="Email">{(id) => <Input id={id} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
          <Field label="Role" hint={ROLE_DESCRIPTIONS[form.role]}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Dialog>

      {secret ? <TemporaryPassword value={secret.value} email={secret.email} onClose={() => setSecret(null)} /> : null}
    </>
  );
}
