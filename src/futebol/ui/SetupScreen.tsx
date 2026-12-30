import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Keyboard,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { GameLogo } from "@/components/GameLogo";
import { resolveKits, type Kit } from "../render/kits.ts";
import { FIGHT_STYLES } from "../sim/fight-styles.ts";
import type { FightStyle, TeamDef } from "../sim/types.ts";
import { InputManager } from "./input.ts";
import { Chip, CommandTable, Crest, FormationPicker, moveFocus, Panel, Primary } from "./parts.tsx";
import { DIFFICULTIES, HALVES, QUALITIES, type MatchSettings } from "./settings.ts";

export interface ClubProfile {
  trainerName?: string | null;
  level?: number | null;
  xpPercent?: number | null;
}
interface Props {
  teams: TeamDef[];
  settings: MatchSettings;
  fixedHome: boolean;
  profile?: ClubProfile;
  change(s: Partial<MatchSettings>): void;
  start(): void;
  onExit?: () => void;
}

const avg = (
  t: TeamDef,
  roles: string[],
  k: ("chute" | "drible" | "passe" | "defesa" | "fisico" | "velocidade" | "goleiro")[],
) => {
  const ps = t.players.filter((p) => roles.includes(p.role));
  if (!ps.length) return 50;
  return Math.round(
    ps.reduce((s, p) => s + k.reduce((a, x) => a + p.attrs[x], 0) / k.length, 0) / ps.length,
  );
};

export function SetupScreen({
  teams,
  settings: s,
  fixedHome,
  profile,
  change,
  start,
  onExit,
}: Props) {
  const root = useRef<HTMLDivElement>(null),
    [pad, setPad] = useState(false);
  const home = teams.find((t) => t.id === s.home) ?? teams[0],
    away = teams.find((t) => t.id === s.away) ?? teams[1];
  const kits = useMemo(() => resolveKits([home, away]), [home, away]);
  useEffect(() => {
    const input = new InputManager({
      pause() {},
      any() {},
      device: (d) => setPad(d === "controle"),
      menu: (d) => moveFocus(root.current, d),
    });
    let id = 0;
    const loop = () => {
      input.poll();
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(id);
      input.dispose();
    };
  }, []);
  const cycle = (side: 0 | 1, d: number) => {
    const cur = side ? away : home,
      other = side ? home : away,
      i = teams.indexOf(cur);
    let n = teams[(i + d + teams.length) % teams.length];
    if (n === other) {
      if (teams.length === 2 && !fixedHome) {
        change({ home: away.id, away: home.id });
        return;
      }
      n = teams[(teams.indexOf(n) + d + teams.length) % teams.length];
    }
    if (n !== other) change(side ? { away: n.id } : { home: n.id });
  };
  const canPick = (side: 0 | 1) =>
    side === 0 ? !fixedHome : fixedHome ? teams.length > 2 : teams.length > 1;
  return (
    <div
      ref={root}
      className="relative min-h-screen overflow-x-hidden bg-slate-950 bg-cover bg-fixed bg-[position:center_62%] text-slate-100 sm:bg-center"
      style={{ backgroundImage: "url('/assets/monster-stadium.webp')" }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-gradient-to-b from-slate-950/45 via-slate-950/70 to-slate-950/92"
      />
      <header className="relative z-10 border-b border-violet-500/35 bg-slate-950/90 shadow-[0_4px_24px_rgba(76,29,149,0.28)]">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-2.5 px-3 py-3 sm:px-4">
          {onExit && (
            <button
              type="button"
              data-nav
              onClick={onExit}
              aria-label="Voltar"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-slate-600 bg-slate-900/80 hover:bg-violet-950"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <GameLogo size="xs" className="shrink-0" />
          <Crest team={home} />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] uppercase tracking-[0.16em] text-slate-400">
              {fixedHome ? "Academia" : "Partida jogável"}
            </p>
            <h1 className="truncate text-base font-bold text-white sm:text-lg">{home.name}</h1>
            <p className="truncate text-[11px] text-slate-400">
              {profile?.trainerName ?? "Este é o seu time"}
              {profile?.level != null ? ` · Nível ${profile.level}` : ""}
            </p>
            {profile?.xpPercent != null && (
              <div className="mt-1 h-1.5 w-full max-w-48 overflow-hidden rounded-full border border-violet-400/25 bg-slate-800/90">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-600 via-fuchsia-500 to-cyan-400"
                  style={{ width: `${Math.max(4, Math.min(100, profile.xpPercent))}%` }}
                />
              </div>
            )}
          </div>
          <span className="hidden items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-950/65 px-3 py-2 text-xs font-bold sm:flex">
            {pad ? (
              <Gamepad2 className="h-4 w-4 text-violet-300" />
            ) : (
              <Keyboard className="h-4 w-4 text-violet-300" />
            )}
            {pad ? "Controle" : "Teclado"}
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-5xl space-y-4 px-3 py-4 sm:px-4">
        <div className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
          <TeamCard
            team={home}
            kit={kits[0]}
            label="Seu time · mandante"
            pick={canPick(0) ? (d) => cycle(0, d) : undefined}
          >
            <FormationPicker
              label="Formação do seu time"
              value={s.formations[0]}
              onChange={(f) => change({ formations: [f, s.formations[1]] })}
            />
          </TeamCard>
          <div className="grid place-items-center text-2xl font-black italic text-violet-300 drop-shadow-[0_0_12px_rgba(168,85,247,0.8)]">
            VS
          </div>
          <TeamCard
            team={away}
            kit={kits[1]}
            label="Adversário · visitante"
            pick={canPick(1) ? (d) => cycle(1, d) : undefined}
          >
            <FormationPicker
              label="Formação do adversário"
              value={s.formations[1]}
              onChange={(f) => change({ formations: [s.formations[0], f] })}
            />
          </TeamCard>
        </div>

        <Panel title="Como você quer jogar">
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                [
                  "fight",
                  "Comandar a luta",
                  "O time joga sozinho. Você bate, chama para a briga, aceita ou foge.",
                ],
                [
                  "full",
                  "Controlar o futebol também",
                  "Você corre, passa e chuta com o time, além de brigar.",
                ],
              ] as const
            ).map(([id, name, hint]) => (
              <Chip
                key={id}
                on={s.humanMode === id}
                onClick={() => change({ humanMode: id })}
                className="!px-3 py-2.5 text-left"
              >
                <span className="block text-base">{name}</span>
                <span className="block text-xs font-medium text-slate-300">{hint}</span>
              </Chip>
            ))}
          </div>
        </Panel>

        <Primary onClick={start} className="h-14 text-lg uppercase tracking-[0.12em]">
          <Play className="h-5 w-5 fill-white" />
          Jogar
        </Primary>

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Partida">
            <Row label="Dificuldade">
              <div className="grid grid-cols-4 gap-1.5">
                {DIFFICULTIES.map((d) => (
                  <Chip
                    key={d.id}
                    on={s.difficulty === d.id}
                    onClick={() => change({ difficulty: d.id })}
                    className="!px-1"
                  >
                    {d.label}
                  </Chip>
                ))}
              </div>
            </Row>
            <Row label="Minutos por tempo">
              <div className="grid grid-cols-4 gap-1.5">
                {HALVES.map((m) => (
                  <Chip key={m} on={s.halfMinutes === m} onClick={() => change({ halfMinutes: m })}>
                    {m}
                  </Chip>
                ))}
              </div>
            </Row>
            <Row
              label="Adaptar ao meu nível"
              hint="O adversário decide melhor ou pior conforme o seu desempenho. Nunca corre mais do que o possível."
            >
              <div className="grid grid-cols-2 gap-1.5">
                <Chip on={s.adaptive} onClick={() => change({ adaptive: true })}>
                  Ligado
                </Chip>
                <Chip on={!s.adaptive} onClick={() => change({ adaptive: false })}>
                  Desligado
                </Chip>
              </div>
            </Row>
            <Row
              label="Qualidade gráfica"
              hint="Automática ajusta a resolução para segurar 60 quadros por segundo."
            >
              <div className="grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-4">
                {QUALITIES.map((q) => (
                  <Chip
                    key={q.id}
                    on={s.quality === q.id}
                    onClick={() => change({ quality: q.id })}
                    className="!px-1"
                  >
                    {q.label}
                  </Chip>
                ))}
              </div>
            </Row>
            <Row label="Sangue" hint="Desligado, os machucados aparecem sem sangue.">
              <div className="grid grid-cols-2 gap-1.5">
                <Chip on={s.blood} onClick={() => change({ blood: true })}>
                  Ligado
                </Chip>
                <Chip on={!s.blood} onClick={() => change({ blood: false })}>
                  Desligado
                </Chip>
              </div>
            </Row>
            <Row label="Som">
              <VolumeControl volume={s.volume} muted={s.muted} change={change} />
            </Row>
          </Panel>
          <Panel title="Comandos">
            <CommandTable mode={s.humanMode} />
            <p className="mt-2 text-xs text-slate-400">
              Conecte o controle a qualquer momento. Os botões da luta também aparecem na tela, para
              mouse ou toque.
            </p>
          </Panel>
        </div>
      </main>
    </div>
  );
}

function TeamCard({
  team,
  kit,
  label,
  pick,
  children,
}: {
  team: TeamDef;
  kit: Kit;
  label: string;
  pick?: (d: number) => void;
  children: ReactNode;
}) {
  const bars: [string, number][] = [
    ["Ataque", avg(team, ["ATA", "PON", "MEI"], ["chute", "drible", "velocidade"])],
    ["Meio", avg(team, ["VOL", "MEI"], ["passe", "drible", "fisico"])],
    ["Defesa", avg(team, ["ZAG", "LAT", "VOL"], ["defesa", "fisico"])],
    ["Goleiro", avg(team, ["GOL"], ["goleiro"])],
  ];
  const arrow =
    "grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-slate-600 bg-slate-900/90 hover:bg-violet-950 focus-visible:ring-2 focus-visible:ring-cyan-300 outline-none";
  return (
    <Panel className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-300">
        {label}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        {pick && (
          <button
            type="button"
            data-nav
            aria-label="Time anterior"
            className={arrow}
            onClick={() => pick(-1)}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <div className="min-w-0 flex-1 text-center">
          <Crest team={team} className="mx-auto h-24 w-24" />
          <p className="mt-1 truncate text-lg font-black text-white">{team.name}</p>
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
            Uniforme{" "}
            {[kit.shirt, kit.alt, kit.shorts].map((c, i) => (
              <i
                key={i}
                className="h-3.5 w-3.5 rounded-full border border-white/40"
                style={{ background: c }}
              />
            ))}
          </span>
        </div>
        {pick && (
          <button
            type="button"
            data-nav
            aria-label="Próximo time"
            className={arrow}
            onClick={() => pick(1)}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
      <div className="my-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
        {bars.map(([n, v]) => (
          <div key={n} className="text-[11px]">
            <div className="flex justify-between text-slate-300">
              <span>{n}</span>
              <b className="text-white">{v}</b>
            </div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-600 to-cyan-400"
                style={{ width: `${v}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      <Fighters team={team} />
      {children}
    </Panel>
  );
}
/** Artes dos titulares: resumo sempre à vista, lista completa ao abrir. */
function Fighters({ team }: { team: TeamDef }) {
  const count = new Map<FightStyle, number>();
  for (const p of team.players) count.set(p.fight, (count.get(p.fight) ?? 0) + 1);
  const main = [...count].sort((a, b) => b[1] - a[1]).slice(0, 2),
    power = Math.round(
      team.players.reduce(
        (a, p) => a + (p.fightAttrs.golpe + p.fightAttrs.resistencia + p.fightAttrs.tecnica) / 3,
        0,
      ) / team.players.length,
    );
  return (
    <details className="mb-3 rounded-lg border border-slate-700/70 bg-slate-900/60 px-2.5 py-2">
      <summary
        data-nav
        className="cursor-pointer rounded text-xs font-semibold text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
      >
        Luta <b className="text-white">{power}</b>
        <span className="text-slate-400">
          {" "}
          · {main.map(([f, n]) => `${n} de ${FIGHT_STYLES[f].name}`).join(", ")} · ver lutadores
        </span>
      </summary>
      <ul className="mt-2 space-y-1">
        {team.players.map((p, i) => (
          <li key={i} className="grid grid-cols-[2.2rem_minmax(0,1fr)] gap-x-2 text-[11px]">
            <span className="font-bold text-violet-300">{p.role}</span>
            <p className="min-w-0">
              <b className="text-white">{p.name}</b>{" "}
              <span className="font-semibold text-cyan-200">{FIGHT_STYLES[p.fight].name}</span>
              <span className="block text-slate-400">
                {FIGHT_STYLES[p.fight].hint}
                {p.injured ? " · lesionado, joga a 50%" : ""}
              </span>
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mb-3.5 last:mb-0">
      <p className="mb-1.5 text-sm font-semibold text-white">{label}</p>
      {children}
      {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}
export function VolumeControl({
  volume,
  muted,
  change,
}: {
  volume: number;
  muted: boolean;
  change(s: { volume?: number; muted?: boolean }): void;
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        data-nav
        aria-label={muted ? "Ligar o som" : "Desligar o som"}
        aria-pressed={muted}
        onClick={() => change({ muted: !muted })}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-600 bg-slate-900/90 outline-none hover:bg-violet-950 focus-visible:ring-2 focus-visible:ring-cyan-300"
      >
        {muted ? (
          <VolumeX className="h-5 w-5 text-slate-400" />
        ) : (
          <Volume2 className="h-5 w-5 text-violet-300" />
        )}
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        aria-label="Volume"
        value={Math.round(volume * 100)}
        onChange={(e) => change({ volume: +e.target.value / 100, muted: false })}
        className="h-2 min-w-0 flex-1 accent-violet-500"
      />
      <span className="w-10 text-right text-sm font-bold tabular-nums">
        {muted ? "0" : Math.round(volume * 100)}%
      </span>
    </div>
  );
}
