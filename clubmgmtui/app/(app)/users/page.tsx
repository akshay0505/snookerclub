"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Users as UsersIcon } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { api, ApiError } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import type { Role, User } from "@/lib/types";
import { formatDateTime, generateTempPassword } from "@/lib/utils";

const usersKey = ["users"] as const;

function errorText(err: unknown) {
  if (err instanceof ApiError) {
    const issues = (err.details.issues as { message: string }[] | undefined)?.map((i) => i.message);
    return issues?.length ? issues.join(". ") : err.message;
  }
  return "Something went wrong. Please try again.";
}

function StatusBadges({ user }: { user: User }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge variant={user.role === "admin" ? "default" : "muted"}>{user.role}</Badge>
      {!user.isActive && <Badge variant="destructive">inactive</Badge>}
      {user.isActive && user.mustChangePassword && <Badge variant="warning">temp password</Badge>}
    </div>
  );
}

function TempPasswordField({ value, onRegenerate }: { value: string; onRegenerate: () => void }) {
  return (
    <div className="flex gap-2">
      <Input id="temp" value={value} readOnly className="font-mono" />
      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={onRegenerate}
        aria-label="Generate another"
      >
        <RefreshCw />
      </Button>
    </div>
  );
}

function ShowPasswordOnce({
  username,
  password,
  onDone,
}: {
  username: string;
  password: string;
  onDone: () => void;
}) {
  return (
    <div className="grid gap-4">
      <p className="text-sm">
        Give these details to the person. They will be asked to choose their own password when they
        log in.
      </p>
      <Card className="grid gap-1 bg-muted p-4 font-mono text-sm">
        <span>Username: {username}</span>
        <span>Password: {password}</span>
      </Card>
      <div className="flex gap-2">
        <Button
          variant="outline"
          className="flex-1"
          onClick={() => {
            navigator.clipboard?.writeText(`Username: ${username}\nPassword: ${password}`);
            toast.success("Copied");
          }}
        >
          <Copy /> Copy
        </Button>
        <Button className="flex-1" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

function AddUserDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("worker");
  const [temp, setTemp] = useState(generateTempPassword);
  const [created, setCreated] = useState<User | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api<{ user: User }>("/users", {
        method: "POST",
        body: { name: name.trim(), username: username.trim(), role, temporaryPassword: temp },
      }),
    onSuccess: ({ user }) => {
      qc.invalidateQueries({ queryKey: usersKey });
      setCreated(user);
    },
  });

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setName("");
      setUsername("");
      setRole("worker");
      setTemp(generateTempPassword());
      setCreated(null);
      create.reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={created ? "User added" : "Add user"}
        description={
          created
            ? undefined
            : "Workers run tables and sales. Admins also manage staff and settings."
        }
      >
        {created ? (
          <ShowPasswordOnce
            username={created.username}
            password={temp}
            onDone={() => close(false)}
          />
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Full name" htmlFor="name">
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={80}
              />
            </Field>
            <Field
              label="Username"
              htmlFor="username"
              hint="Used to log in. 3 to 32 letters, digits, dot, dash or underscore."
            >
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                pattern="[A-Za-z0-9._\-]{3,32}"
              />
            </Field>
            <Field label="Role" htmlFor="role">
              <Select id="role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="worker">Worker</option>
                <option value="admin">Admin</option>
              </Select>
            </Field>
            <Field label="Temporary password" htmlFor="temp">
              <TempPasswordField
                value={temp}
                onRegenerate={() => setTemp(generateTempPassword())}
              />
            </Field>
            {create.error && (
              <p className="text-sm text-destructive" role="alert">
                {errorText(create.error)}
              </p>
            )}
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!name.trim() || username.trim().length < 3}
            >
              Add user
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [isActive, setIsActive] = useState(user.isActive);
  const isSelf = me?.id === user.id;

  const save = useMutation({
    mutationFn: () => {
      const body: Partial<Pick<User, "name" | "role" | "isActive">> = {};
      if (name.trim() !== user.name) body.name = name.trim();
      if (role !== user.role) body.role = role;
      if (isActive !== user.isActive) body.isActive = isActive;
      return api<{ user: User }>(`/users/${user.id}`, { method: "PATCH", body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: usersKey });
      toast.success("Saved");
      onClose();
    },
  });
  const changed = name.trim() !== user.name || role !== user.role || isActive !== user.isActive;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit ${user.name}`} description={`@${user.username}`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Full name" htmlFor="edit-name">
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={80}
            />
          </Field>
          <Field label="Role" htmlFor="edit-role">
            <Select id="edit-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="worker">Worker</option>
              <option value="admin">Admin</option>
            </Select>
          </Field>
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3">
            <span className="text-sm font-medium">
              Active
              <span className="block text-xs font-normal text-muted-foreground">
                Inactive users are logged out at once and cannot log in.
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--primary)]"
              checked={isActive}
              disabled={isSelf}
              onChange={(e) => setIsActive(e.target.checked)}
            />
          </label>
          {save.error && (
            <p className="text-sm text-destructive" role="alert">
              {errorText(save.error)}
            </p>
          )}
          <Button type="submit" loading={save.isPending} disabled={!changed || !name.trim()}>
            Save changes
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const qc = useQueryClient();
  const [temp, setTemp] = useState(generateTempPassword);
  const reset = useMutation({
    mutationFn: () =>
      api<{ user: User }>(`/users/${user.id}/reset-password`, {
        method: "POST",
        body: { temporaryPassword: temp },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: usersKey }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={reset.isSuccess ? "Password reset" : `Reset password for ${user.name}`}
        description={
          reset.isSuccess
            ? undefined
            : "They will be logged out on every device and must choose a new password at next login."
        }
      >
        {reset.isSuccess ? (
          <ShowPasswordOnce username={user.username} password={temp} onDone={onClose} />
        ) : (
          <div className="grid gap-4">
            <Field label="New temporary password" htmlFor="temp">
              <TempPasswordField
                value={temp}
                onRegenerate={() => setTemp(generateTempPassword())}
              />
            </Field>
            {reset.error && (
              <p className="text-sm text-destructive" role="alert">
                {errorText(reset.error)}
              </p>
            )}
            <Button variant="destructive" loading={reset.isPending} onClick={() => reset.mutate()}>
              Reset password
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function UsersList() {
  const {
    data: users,
    isPending,
    error,
  } = useQuery({
    queryKey: usersKey,
    queryFn: async () => (await api<{ items: User[] }>("/users")).items,
  });
  const { data: settings } = useSettings();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const tz = settings?.timezone;

  const actions = (u: User) => (
    <div className="flex gap-2">
      <Button variant="outline" size="sm" onClick={() => setEditing(u)}>
        <Pencil /> Edit
      </Button>
      <Button variant="outline" size="sm" onClick={() => setResetting(u)}>
        <KeyRound /> Reset password
      </Button>
    </div>
  );

  return (
    <>
      <PageHeader
        title="Users"
        text="Staff who can log in to the system."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add user
          </Button>
        }
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : !users?.length ? (
        <EmptyState icon={UsersIcon} title="No users yet" />
      ) : (
        <>
          <ul className="grid gap-3 md:hidden">
            {users.map((u) => (
              <li key={u.id}>
                <Card className={u.isActive ? "grid gap-3 p-4" : "grid gap-3 p-4 opacity-70"}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{u.name}</p>
                      <p className="text-sm text-muted-foreground">@{u.username}</p>
                    </div>
                    <StatusBadges user={u} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Last login: {formatDateTime(u.lastLoginAt, tz)}
                  </p>
                  {actions(u)}
                </Card>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table>
              <THead>
                <Tr>
                  <Th>Name</Th>
                  <Th>Username</Th>
                  <Th>Status</Th>
                  <Th>Last login</Th>
                  <Th className="text-right">Actions</Th>
                </Tr>
              </THead>
              <TBody>
                {users.map((u) => (
                  <Tr key={u.id} className={u.isActive ? undefined : "opacity-70"}>
                    <Td className="font-medium">{u.name}</Td>
                    <Td className="text-muted-foreground">@{u.username}</Td>
                    <Td>
                      <StatusBadges user={u} />
                    </Td>
                    <Td className="text-muted-foreground">{formatDateTime(u.lastLoginAt, tz)}</Td>
                    <Td>
                      <div className="flex justify-end">{actions(u)}</div>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        </>
      )}
      <AddUserDialog open={adding} onOpenChange={setAdding} />
      {editing && (
        <EditUserDialog key={editing.id} user={editing} onClose={() => setEditing(null)} />
      )}
      {resetting && (
        <ResetPasswordDialog
          key={resetting.id}
          user={resetting}
          onClose={() => setResetting(null)}
        />
      )}
    </>
  );
}

export default function UsersPage() {
  return (
    <RequireRole roles={["admin"]}>
      <UsersList />
    </RequireRole>
  );
}
