import { lazy, Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BottomNav } from "@/components/BottomNav";
import { TEAMS } from "@/futebol/data/teams";

const FutebolGame = lazy(() =>
  import("@/futebol/ui/FutebolGame").then((m) => ({ default: m.FutebolGame })),
);

export const Route = createFileRoute("/jogar")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Jogar partida | Monster Club FC" },
      {
        name: "description",
        content:
          "Entre em campo com o seu time de monstros e jogue a partida inteira, do apito inicial ao final.",
      },
    ],
  }),
  component: PlayPage,
});

function PlayPage() {
  return (
    <>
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
        <FutebolGame teams={TEAMS} />
      </Suspense>
      {/* a barra do jogo é clara; aqui ela acompanha o fundo escuro do estádio */}
      <div className="contents [&_a:hover]:!text-white [&_a]:!text-slate-300 [&_nav]:!border-violet-500/35 [&_nav]:!bg-slate-950/92">
        <BottomNav />
      </div>
    </>
  );
}
