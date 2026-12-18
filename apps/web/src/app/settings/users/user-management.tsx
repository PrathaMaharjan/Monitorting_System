"use client";

import { FormEvent, useState } from "react";

type Member = { id: string; name: string; email: string; role: string };
const roles = ["viewer", "developer", "manager", "administrator"];

export default function UserManagement({ initialUsers, currentUserId }: { initialUsers: Member[]; currentUserId: string }) {
  const [users, setUsers] = useState(initialUsers);
  const [message, setMessage] = useState("");

  async function addUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const response = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    const result = await response.json();
    if (!response.ok) { setMessage(result.error ?? "Could not add user"); return; }
    setUsers((current) => [...current, result].sort((a, b) => a.name.localeCompare(b.name)));
    setMessage("User added");
    form.reset();
  }

  async function changeRole(id: string, role: string) {
    const response = await fetch(`/api/admin/users/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }) });
    if (!response.ok) { setMessage("Could not update role"); return; }
    setUsers((current) => current.map((member) => member.id === id ? { ...member, role } : member));
    setMessage("Role updated");
  }

  return <>
    <div className="page-heading"><div><h1>Team</h1><p>Manage accounts and roles in your workspace.</p></div></div>
    {message && <p role="status">{message}</p>}
    <div className="panel table-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead><tbody>
      {users.map((member) => <tr key={member.id} className="border-t"><td className="py-3">{member.name}</td><td>{member.email}</td><td>
        <select aria-label={`Role for ${member.name}`} value={member.role} disabled={member.id === currentUserId} onChange={(event) => changeRole(member.id, event.target.value)}>
          {roles.map((role) => <option key={role} value={role}>{role}</option>)}
        </select>
      </td></tr>)}
    </tbody></table></div>
    <form onSubmit={addUser} className="panel team-form"><h2 className="font-semibold">Add user</h2>
      <label>Name<input className="block w-full rounded border p-2" name="name" required /></label>
      <label>Email<input className="block w-full rounded border p-2" name="email" type="email" required /></label>
      <label>Password (12 characters minimum)<input className="block w-full rounded border p-2" name="password" type="password" minLength={12} required /></label>
      <label>Role<select className="block w-full rounded border p-2" name="role">{roles.map((role) => <option key={role}>{role}</option>)}</select></label>
      <button className="primary-button">Add user</button>
    </form>
  </>;
}
