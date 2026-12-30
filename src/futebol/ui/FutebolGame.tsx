// Partida jogável completa: preparação, jogo e resultado. Os times chegam por props.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { GameLogo } from "@/components/GameLogo";
import type { FormationId, MatchConfig, TeamDef } from "../sim/types.ts";
import type { MatchResult } from "./MatchScreen.tsx";
import { type ClubProfile, SetupScreen } from "./SetupScreen.tsx";
import { loadSettings, type MatchSettings, type QualityId, saveSettings } from "./settings.ts";

export type { MatchResult } from "./MatchScreen.tsx";
// o módulo 3D só é baixado quando a partida começa
const MatchScreen = lazy(() => import("./MatchScreen.tsx"));

export interface FutebolGameProps {
  /** Ao menos dois times. Escudo por URL e cores livres. */
  teams: TeamDef[];
  /** true: teams[0] é sempre o time do usuário e não pode ser trocado. */
  fixedHome?: boolean;
  initialFormations?: [FormationId, FormationId];
  /** Dados do treinador para o cabeçalho. */
  profile?: ClubProfile;
  /** Chamado uma vez por partida, no apito final. */
  onFinish?: (result: MatchResult) => void;
  /** Mostra o botão de voltar na preparação. */
  onExit?: () => void;
}

export function FutebolGame({
  teams,
  fixedHome = false,
  initialFormations,
  profile,
  onFinish,
  onExit,
}: FutebolGameProps) {
  const [qa] = useState(() => {
    const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search),
      on = q.get("qa") === "1",
      min = Number(q.get("min"));
    return {
      on,
      auto: on && q.get("auto") === "1",
      min: on && min > 0 ? min : null,
      quality: on ? (q.get("q") as QualityId | null) : null,
      seed: on ? Number(q.get("seed")) || null : null,
    };
  });
  const [settings, setSettings] = useState<MatchSettings>(() => {
    const s = loadSettings();
    return initialFormations ? { ...s, formations: [...initialFormations] } : s;
  });
  const change = useCallback(
    (p: Partial<MatchSettings>) => setSettings((s) => ({ ...s, ...p })),
    [],
  );
  useEffect(() => saveSettings(settings), [settings]);

  const chosen = useMemo(() => {
    const home = fixedHome ? teams[0] : (teams.find((t) => t.id === settings.home) ?? teams[0]);
    const away =
      teams.find((t) => t.id === settings.away && t !== home) ??
      teams.find((t) => t !== home) ??
      teams[0];
    return [home, away] as [TeamDef, TeamDef];
  }, [teams, fixedHome, settings.home, settings.away]);

  const build = useCallback(
    (): MatchConfig => ({
      teams: chosen,
      formations: [...settings.formations],
      difficulty: settings.difficulty,
      adaptive: settings.adaptive,
      halfMinutes: qa.min ?? settings.halfMinutes,
      humanMode: settings.humanMode,
      human: qa.auto ? [false, false] : [true, false],
      seed: qa.seed ?? Math.floor(Math.random() * 2 ** 31),
    }),
    [
      chosen,
      settings.formations,
      settings.difficulty,
      settings.adaptive,
      settings.halfMinutes,
      settings.humanMode,
      qa,
    ],
  );
  const [match, setMatch] = useState<{ id: number; config: MatchConfig } | null>(() =>
    qa.auto ? { id: 1, config: build() } : null,
  );
  const start = useCallback(
    () => setMatch((m) => ({ id: (m?.id ?? 0) + 1, config: build() })),
    [build],
  );

  if (match)
    return (
      <Suspense fallback={<Loading />}>
        <MatchScreen
          key={match.id}
          config={match.config}
          quality={qa.quality ?? settings.quality}
          settings={settings}
          qa={qa.on}
          auto={qa.auto}
          change={change}
          restart={start}
          exit={() => setMatch(null)}
          onFinish={onFinish}
        />
      </Suspense>
    );
  return (
    <SetupScreen
      teams={teams}
      settings={{ ...settings, home: chosen[0].id, away: chosen[1].id }}
      fixedHome={fixedHome}
      profile={profile}
      change={change}
      start={start}
      onExit={onExit}
    />
  );
}

function Loading() {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950 bg-cover bg-center text-white"
      style={{ backgroundImage: "url('/assets/monster-stadium.webp')" }}
    >
      <div className="grid justify-items-center gap-4 rounded-2xl border border-violet-500/35 bg-slate-950/85 p-8">
        <GameLogo size="sm" />
        <p role="status" className="text-sm font-semibold">
          Abrindo o estádio...
        </p>
      </div>
    </div>
  );
}
