// Peças visuais com a cara do dashboard do Monster Club.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { FormationId, TeamDef } from "../sim/types.ts";
import { FORMATION_IDS } from "../sim/formations.ts";
import { COMMANDS, DUEL_COMMANDS, FIGHT_COMMANDS, type Mode } from "./input.ts";
import { MAIN_FORMATIONS } from "./settings.ts";

const focus =
  "outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950";

export function Primary({ className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      data-nav
      {...p}
      className={`flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-violet-300/70 bg-gradient-to-r from-violet-700 via-purple-600 to-indigo-700 px-4 text-base font-bold text-white shadow-[0_0_22px_rgba(139,92,246,0.5)] transition hover:from-violet-600 hover:via-purple-500 hover:to-indigo-600 disabled:opacity-60 ${focus} ${className}`}
    />
  );
}
export function Secondary({ className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      data-nav
      {...p}
      className={`flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-600 bg-slate-900/90 px-4 text-sm font-semibold text-white transition hover:border-violet-400/60 hover:bg-violet-950 ${focus} ${className}`}
    />
  );
}
export function Chip({
  on,
  className = "",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return (
    <button
      type="button"
      data-nav
      aria-pressed={on}
      {...p}
      className={`min-h-10 rounded-lg border px-2.5 text-xs font-bold transition sm:text-sm ${on ? "border-violet-300/80 bg-violet-700/80 text-white shadow-[0_0_14px_rgba(139,92,246,0.45)]" : "border-slate-700 bg-slate-900/80 text-slate-300 hover:border-violet-400/50 hover:text-white"} ${focus} ${className}`}
    />
  );
}
export function Panel({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-violet-500/35 bg-slate-950/84 p-3.5 shadow-[0_12px_32px_rgba(2,6,23,0.42)] sm:p-4 ${className}`}
    >
      {title && (
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-300">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}
export function Crest({ team, className = "h-12 w-12" }: { team: TeamDef; className?: string }) {
  return (
    <img
      src={team.crest}
      alt=""
      aria-hidden="true"
      className={`shrink-0 object-contain drop-shadow-[0_0_10px_rgba(139,92,246,0.45)] ${className}`}
    />
  );
}

export function FormationPicker({
  value,
  onChange,
  label,
}: {
  value: FormationId;
  onChange(f: FormationId): void;
  label: string;
}) {
  const others = FORMATION_IDS.filter((f) => !MAIN_FORMATIONS.includes(f));
  return (
    <div role="group" aria-label={label}>
      <div className="grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-4">
        {MAIN_FORMATIONS.map((f) => (
          <Chip key={f} on={value === f} onClick={() => onChange(f)}>
            {f}
          </Chip>
        ))}
      </div>
      <details className="mt-1.5" open={others.includes(value) || undefined}>
        <summary
          data-nav
          className={`cursor-pointer rounded-md px-1 py-1.5 text-xs font-semibold text-slate-400 hover:text-white ${focus}`}
        >
          Outras formações
        </summary>
        <div className="mt-1 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
          {others.map((f) => (
            <Chip key={f} on={value === f} onClick={() => onChange(f)} className="!px-1 !text-xs">
              {f}
            </Chip>
          ))}
        </div>
      </details>
    </div>
  );
}

export function CommandTable({ mode }: { mode: Mode }) {
  return (
    <div className="space-y-3">
      <Commands
        title={mode === "fight" ? "Durante o jogo" : "Com a bola / sem a bola"}
        rows={mode === "fight" ? FIGHT_COMMANDS : COMMANDS}
      />
      <Commands title="No duelo" rows={DUEL_COMMANDS} />
    </div>
  );
}
function Commands({ title, rows }: { title: string; rows: typeof COMMANDS }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-700/70 text-xs sm:text-sm">
      <div className="grid grid-cols-[1.5fr_1fr_1fr] gap-x-2 bg-violet-950/70 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-violet-200">
        <span>{title}</span>
        <span>Teclado</span>
        <span>Controle</span>
      </div>
      {rows.map((c) => (
        <div
          key={c.action}
          className="grid grid-cols-[1.5fr_1fr_1fr] items-center gap-x-2 border-t border-slate-800 bg-slate-950/60 px-3 py-1.5"
        >
          <span className="min-w-0 text-slate-100">
            {c.action}
            {c.defense && (
              <span className="block text-[11px] text-cyan-300/90">Sem a bola: {c.defense}</span>
            )}
          </span>
          <span className="font-semibold text-white">{c.keys}</span>
          <span className="text-slate-300">{c.pad}</span>
        </div>
      ))}
    </div>
  );
}

/** Navegação por controle nos menus: percorre os elementos marcados com data-nav. */
export function moveFocus(root: HTMLElement | null, dir: "prev" | "next" | "ok" | "back") {
  if (!root) return;
  const items = [...root.querySelectorAll<HTMLElement>("[data-nav]")].filter(
    (e) =>
      (!e.closest("details:not([open])") || e.tagName === "SUMMARY") &&
      e.offsetParent !== null &&
      !(e as HTMLButtonElement).disabled,
  );
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (dir === "ok") {
    (i >= 0 ? items[i] : items[0]).click();
    return;
  }
  if (dir === "back") return;
  const n = items[i < 0 ? 0 : (i + (dir === "next" ? 1 : -1) + items.length) % items.length];
  n.focus();
  n.scrollIntoView({ block: "nearest" });
}
