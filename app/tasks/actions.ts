"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { addTodo, deleteTodo, toggleTodo } from "@/lib/todos";
import { intOrNull, str } from "@/lib/util";

// To-do pribadi: setiap action hanya menyentuh baris milik pengguna yang sedang login.
function refresh() {
  revalidatePath("/tasks");
  revalidatePath("/kalender");
}

export async function addTodoAction(fd: FormData) {
  const me = await requireUser();
  const r = addTodo(db(), me.id, str(fd, "title", 1000), str(fd, "due_date", 10));
  if (!r.ok) redirect(`/tasks?err=${encodeURIComponent(r.error)}#todo`);
  refresh();
}

export async function toggleTodoAction(fd: FormData) {
  const me = await requireUser();
  const id = intOrNull(fd, "id");
  if (id) toggleTodo(db(), me.id, id);
  refresh();
}

export async function deleteTodoAction(fd: FormData) {
  const me = await requireUser();
  const id = intOrNull(fd, "id");
  if (id) deleteTodo(db(), me.id, id);
  refresh();
}
