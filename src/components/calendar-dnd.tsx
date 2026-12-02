"use client";

import Link from "@/components/app-link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { movePostToDay } from "@/app/calendar-actions";
import { showActionToast } from "./action-toast";

// Drag a post on the calendar to another day. The move is saved at once:
// the date becomes the owner's choice, a scheduled post is scheduled again
// for its new day, and its campaign's dates widen when needed.

type Ctx = { dragging: string | null; setDragging: (id: string | null) => void; over: string | null; setOver: (d: string | null) => void; drop: (id: string, date: string) => void; pending: boolean };
const DndContext = createContext<Ctx | null>(null);
const MIME = "application/x-post-id";

export function CalendarDnd({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const drop = (id: string, date: string) => {
    setDragging(null);
    setOver(null);
    startTransition(async () => {
      let result;
      try {
        result = await movePostToDay(id, date);
      } catch {
        result = { ok: false, message: "That did not go through. Check your connection and try again." };
      }
      showActionToast(result.ok, result.message);
      if (result.ok) router.refresh();
    });
  };
  return (
    <DndContext.Provider value={{ dragging, setDragging, over, setOver, drop, pending }}>
      <div className={pending ? "pointer-events-none opacity-70 transition-opacity" : ""} aria-busy={pending}>
        {children}
      </div>
    </DndContext.Provider>
  );
}

export function DragPost({ id, movable, href, title, className, style, children }: { id: string; movable: boolean; href: string; title: string; className: string; style?: CSSProperties; children: ReactNode }) {
  const ctx = useContext(DndContext);
  return (
    <Link
      href={href}
      title={movable ? `${title}\n(drag to another day to move it)` : title}
      draggable={movable}
      onDragStart={(e) => {
        if (!movable) return;
        e.dataTransfer.setData(MIME, id);
        e.dataTransfer.setData("text/plain", id);
        e.dataTransfer.effectAllowed = "move";
        ctx?.setDragging(id);
      }}
      onDragEnd={() => {
        ctx?.setDragging(null);
        ctx?.setOver(null);
      }}
      className={`${className} ${movable ? "cursor-grab active:cursor-grabbing" : ""} ${ctx?.dragging === id ? "opacity-40" : ""}`}
      style={style}
    >
      {children}
    </Link>
  );
}

export function DropDay({ date, droppable, className, children }: { date: string; droppable: boolean; className: string; children: ReactNode }) {
  const ctx = useContext(DndContext);
  const active = droppable && ctx?.dragging !== null && ctx?.over === date;
  return (
    <div
      className={`${className} ${active ? "bg-accent/10 outline outline-2 -outline-offset-2 outline-accent" : ""}`}
      onDragOver={(e) => {
        if (!droppable || !ctx?.dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (ctx.over !== date) ctx.setOver(date);
      }}
      onDragLeave={(e) => {
        if (ctx?.over === date && !e.currentTarget.contains(e.relatedTarget as Node | null)) ctx.setOver(null);
      }}
      onDrop={(e) => {
        if (!droppable || !ctx) return;
        e.preventDefault();
        const id = e.dataTransfer.getData(MIME) || e.dataTransfer.getData("text/plain");
        if (/^[0-9a-f-]{36}$/i.test(id)) ctx.drop(id, date);
        else ctx.setOver(null);
      }}
    >
      {children}
    </div>
  );
}
