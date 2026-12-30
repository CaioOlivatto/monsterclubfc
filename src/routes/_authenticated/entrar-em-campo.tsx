import { lazy, Suspense, useMemo } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getPlayableClubWithSession } from "@/lib/playable-match.functions";
import { clubToTeam, cpuTeam, type ClubIdentity } from "@/futebol/integration/club-team";
import { TEAMS } from "@/futebol/data/teams";
import { GamePageShell } from "@/components/GamePageShell";
import { Button } from "@/components/ui/button";

const FutebolGame = lazy(() =>
  import("@/futebol/ui/FutebolGame").then((m) => ({ default: m.FutebolGame })),
);

export const Route = createFileRoute("/_authenticated/entrar-em-campo")({
  head: () => ({
    meta: [
      { title: "Entrar em campo | Monster Club FC" },
      {
        name: "description",
        content: "Jogue a partida controlando o seu próprio clube, com a sua escalação.",
      },
    ],
  }),
  component: ClubMatchPage,
});

type TeamRow = {
  id: string;
  name: string;
  starter_key: string | null;
  dominant_element: string | null;
  colors: unknown;
  cpu_strength: number | null;
};

function toIdentity(row: TeamRow, strategy?: string | null): ClubIdentity {
  const colors = (row.colors ?? {}) as { primary?: string; secondary?: string };
  return {
    id: row.id,
    name: row.name,
    starterKey: row.starter_key,
    element: row.dominant_element,
    primary: colors.primary,
    secondary: colors.secondary,
    strategy,
  };
}

function ClubMatchPage() {
  const navigate = useNavigate();
  const load = useServerFn(getPlayableClubWithSession);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["playable-club"],
    // Trocar de aba não pode recarregar os times no meio da partida.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const { data: current, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !current.session?.access_token)
        throw sessionError ?? new Error("Sessão não encontrada.");
      return load({ data: { access_token: current.session.access_token } });
    },
  });

  const setup = useMemo(() => {
    if (!data) return null;
    try {
      const mine = clubToTeam(
        toIdentity(data.club as TeamRow, data.strategy),
        data.formation,
        data.starters,
        data.creatures,
      );
      const rivals = data.rival
        ? [cpuTeam(toIdentity(data.rival as TeamRow), (data.rival as TeamRow).cpu_strength ?? 45)]
        : [];
      return {
        ok: true as const,
        ...mine,
        teams: [mine.team, ...rivals, ...TEAMS.filter((t) => t.name !== mine.team.name)],
      };
    } catch (cause) {
      return {
        ok: false as const,
        message: cause instanceof Error ? cause.message : "Não foi possível montar o seu time.",
      };
    }
  }, [data]);

  const problem = error
    ? error instanceof Error
      ? error.message
      : "Não foi possível carregar seu clube."
    : setup && !setup.ok
      ? setup.message
      : null;
  if (isLoading || problem || !setup?.ok) {
    return (
      <GamePageShell title="Entrar em campo" subtitle="Seu clube, sua escalação">
        <div
          className="rounded-2xl border border-violet-500/35 bg-slate-950/85 p-6 text-center text-slate-200"
          role={problem ? "alert" : "status"}
        >
          <p className="font-semibold">{problem ?? "Chamando suas criaturas para o campo..."}</p>
          {problem && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button onClick={() => void refetch()}>Tentar de novo</Button>
              <Button asChild variant="secondary">
                <Link to="/lineup" search={{ competition: undefined }}>
                  Ver escalação
                </Link>
              </Button>
            </div>
          )}
        </div>
      </GamePageShell>
    );
  }
  return (
    <Suspense
      fallback={
        <div
          className="grid min-h-screen place-items-center bg-slate-950 text-sm text-slate-300"
          role="status"
        >
          Carregando a partida...
        </div>
      }
    >
      <FutebolGame
        teams={setup.teams}
        fixedHome
        initialFormations={[setup.formation, "4-4-2"]}
        profile={{ trainerName: data?.trainerName }}
        onExit={() => void navigate({ to: "/dashboard" })}
      />
    </Suspense>
  );
}
