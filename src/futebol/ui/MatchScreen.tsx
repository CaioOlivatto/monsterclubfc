import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as RPointer,
  type ReactNode,
} from "react";
import { Gamepad2, Hand, Keyboard, Pause } from "lucide-react";
import { WebGLUnavailable } from "../render/scene.ts";
import type { FormationId, MatchConfig, MatchState, TeamStats } from "../sim/types.ts";
import { getCtx } from "../sim/ctx.ts";
import { FIGHT_STYLES } from "../sim/fight-styles.ts";
import type { BodyZone, InjurySeverity, TeamId, Wounds } from "../sim/types.ts";
import {
  CallCard,
  CardPanel,
  Jeers,
  DuelPanel,
  FieldTags,
  YouPill,
  FightBar,
  FighterCard,
} from "./FightUi.tsx";
import { BodyMap } from "./BodyMap.tsx";
import { bodySummary } from "../sim/wounds.ts";
import { ZONE_NAME } from "./wounds.ts";
import { Hud } from "./hud.ts";
import type { Device } from "./input.ts";
import {
  Chip,
  CommandTable,
  Crest,
  FormationPicker,
  moveFocus,
  Primary,
  Secondary,
} from "./parts.tsx";
import { MatchSession, type Stage } from "./session.ts";
import type { MatchSettings, QualityId } from "./settings.ts";
import { VolumeControl } from "./SetupScreen.tsx";

export interface MatchResult {
  score: [number, number];
  stats: [TeamStats, TeamStats];
  scorers: MatchState["scorers"];
  teamIds: [string, string];
  formations: [FormationId, FormationId];
  config: MatchConfig;
  /** os 22, na ordem do estado: crescimento nos dois caminhos, lesão e feitos. */
  players: PlayerResult[];
}
export interface PlayerResult {
  sourceId?: string;
  team: TeamId;
  name: string;
  xpFootball: number;
  xpFight: number;
  injury: InjurySeverity | null;
  knockouts: number;
  goals: number;
  /** machucados por parte do corpo no apito final, 0..1. */
  wounds: Wounds;
  /** parte da lesão que tira dos próximos jogos; null = sem lesão. */
  injuryZone: BodyZone | null;
  /** jogos de gancho por brigar com o juiz: 0, 4 ou 5. */
  suspension: number;
}
/** knockouts = vezes que o jogador foi nocauteado. */
const playerResults = (m: MatchState): PlayerResult[] =>
  m.players.map((p) => ({
    sourceId: p.def.sourceId,
    team: p.team,
    name: p.def.name,
    xpFootball: Math.round(p.xpFootball),
    xpFight: Math.round(p.xpFight),
    injury: p.injury,
    knockouts: p.knockouts,
    ...bodySummary(p),
    goals: m.scorers.filter((g) => g.player === p.id && !g.ownGoal).length,
  }));
interface Props {
  config: MatchConfig;
  quality: QualityId;
  settings: MatchSettings;
  qa: boolean;
  auto: boolean;
  change(s: Partial<MatchSettings>): void;
  restart(): void;
  exit(): void;
  onFinish?: (r: MatchResult) => void;
}
const hidden: CSSProperties = { opacity: 0, visibility: "hidden" };

export default function MatchScreen({
  config,
  quality,
  settings,
  qa,
  auto,
  change,
  restart,
  exit,
  onFinish,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    session = useRef<MatchSession | null>(null),
    hud = useRef<Hud | null>(null),
    dialog = useRef<HTMLDivElement>(null);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const first = useRef({ settings }); // volume inicial; mudanças chegam pelo efeito abaixo
  const [stage, setStage] = useState<Stage>("playing"),
    [device, setDevice] = useState<Device>("teclado"),
    [error, setError] = useState<string | null>(null),
    [help, setHelp] = useState(false),
    [form, setForm] = useState<FormationId>(config.formations[0]);
  const [touch] = useState(
    () => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches,
  );
  const [final, setFinal] = useState<MatchState | null>(null),
    [ready, setReady] = useState(false);
  const mode = config.humanMode === "fight" ? "fight" : "full",
    playing = config.human[0] || config.human[1];

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let s: MatchSession | null = null,
      done = false;
    try {
      s = new MatchSession(
        el,
        config,
        quality,
        {
          stage: (v) => {
            setStage(v);
            setHelp(false);
            if (v === "half" || v === "full") setFinal(structuredClone(s!.state));
            if (v === "full" && !done) {
              done = true;
              const m = s!.state;
              finish.current?.({
                score: [...m.score],
                stats: structuredClone(m.stats),
                scorers: structuredClone(m.scorers),
                teamIds: [config.teams[0].id, config.teams[1].id],
                formations: [...m.config.formations],
                config,
                players: playerResults(m),
              });
            }
          },
          device: (d) => {
            setDevice(d);
            if (hud.current) hud.current.device = d;
          },
          frame: (st, r, slow) => hud.current?.frame(st, r, slow),
          events: (e, line, st) => hud.current?.events(e, line, st),
          menu: (d) => {
            if (d === "back") session.current?.resume();
            else moveFocus(dialog.current, d);
          },
          ready: () => setReady(true),
          contextLost: () =>
            setError("A placa de vídeo parou de responder e a imagem foi perdida."),
        },
        { auto, volume: first.current.settings.volume, muted: first.current.settings.muted },
      );
    } catch (e) {
      console.error("[futebol]", e);
      setError(
        e instanceof WebGLUnavailable
          ? "Este navegador não conseguiu ligar a placa de vídeo (WebGL). Ative a aceleração por hardware nas configurações do navegador, atualize o driver ou tente outro navegador."
          : "A partida não pôde ser iniciada por um erro inesperado.",
      );
      return;
    }
    session.current = s;
    s.renderer.setBlood(first.current.settings.blood);
    hud.current = new Hud(el, s.renderer.kits, s.state);
    if (touch) s.input.usingTouch();
    if (qa) {
      const live = s;
      (window as unknown as { __futebol?: unknown }).__futebol = {
        get state() {
          return live.state;
        },
        get stage() {
          return live.stage;
        },
        fps: () => live.fps(),
        resetFps: () => live.resetFps(),
        get renderInfo() {
          return live.renderer.info();
        },
        session: live,
        ctx: () => getCtx(live.state),
      };
    }
    return () => {
      s?.dispose();
      session.current = null;
      hud.current = null;
      delete (window as unknown as { __futebol?: unknown }).__futebol;
    };
  }, [config, quality, qa, auto, touch]);

  useEffect(() => {
    session.current?.audio.setVolume(settings.volume);
    session.current?.audio.setMuted(settings.muted);
  }, [settings.volume, settings.muted]);
  useEffect(() => {
    if (stage !== "playing" && stage !== "replay" && stage !== "rescue")
      (
        dialog.current?.querySelector<HTMLElement>("[data-main]") ??
        dialog.current?.querySelector<HTMLElement>("[data-nav]")
      )?.focus({ preventScroll: true });
  }, [stage, help]);
  useEffect(() => {
    const b = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = b;
    };
  }, []);

  const [A, B] = config.teams,
    open = stage === "paused" || stage === "half" || stage === "full";
  const Dev = device === "controle" ? Gamepad2 : device === "toque" ? Hand : Keyboard;
  // depois de pausa, intervalo ou troca de aparelho, o placar reencontra os elementos novos
  useLayoutEffect(() => {
    hud.current?.rescan();
  }, [open, touch, device, session]);

  return (
    <div
      ref={host}
      className="group fixed inset-0 z-50 select-none overflow-hidden bg-slate-950 text-white"
      data-stage={stage}
    >
      {!error && (
        <>
          {/* Placar */}
          <div className="pointer-events-none absolute left-2 top-2 group-data-[card=1]:hidden group-data-[exit=1]:hidden group-data-[duel=1]:hidden sm:left-6 sm:top-5">
            <div className="flex items-stretch overflow-hidden rounded-xl border border-violet-400/50 bg-slate-950/90 shadow-[0_0_24px_rgba(76,29,149,0.55)]">
              <span className="flex items-center gap-1.5 py-1.5 pl-2 pr-1 text-sm font-black sm:gap-2 sm:pl-3 sm:text-lg">
                <Crest team={A} className="h-7 w-7 sm:h-9 sm:w-9" />
                {A.short}
                <i
                  data-h="r0"
                  className="max-w-3 overflow-hidden whitespace-nowrap sm:max-w-10 sm:whitespace-normal text-[9px] font-bold not-italic leading-none text-amber-300"
                />
              </span>
              <span className="flex items-center gap-2 bg-gradient-to-b from-violet-600 to-indigo-800 px-3 text-lg font-black tabular-nums sm:px-4 sm:text-2xl">
                <b data-h="s0">0</b>
                <i className="text-sm not-italic text-violet-200">x</i>
                <b data-h="s1">0</b>
              </span>
              <span className="flex items-center gap-1.5 py-1.5 pl-1 pr-2 text-sm font-black sm:gap-2 sm:pr-3 sm:text-lg">
                <i
                  data-h="r1"
                  className="max-w-3 overflow-hidden whitespace-nowrap sm:max-w-10 sm:whitespace-normal text-[9px] font-bold not-italic leading-none text-amber-300"
                />
                {B.short}
                <Crest team={B} className="h-7 w-7 sm:h-9 sm:w-9" />
              </span>
              <span className="flex flex-col items-center justify-center border-l border-violet-400/40 px-2 leading-none sm:px-3">
                <b data-h="clock" className="text-sm tabular-nums sm:text-lg">
                  00:00
                </b>
                <i
                  data-h="half"
                  className="mt-0.5 text-[9px] font-semibold not-italic text-violet-300"
                >
                  1º T
                </i>
              </span>
              <span
                data-h="extra"
                style={{ display: "none" }}
                className="items-center bg-amber-400 px-2 text-xs font-black text-slate-950"
              />
            </div>
            <p
              data-h="line"
              style={hidden}
              className="mt-1.5 max-w-[min(78vw,30rem)] [@media(max-height:500px)]:max-w-[32vw] rounded-lg bg-slate-950/80 px-3 py-1.5 text-xs font-medium text-slate-100 transition-opacity duration-300 sm:text-sm"
            />
          </div>
          {/* Replay e aparelho em uso */}
          <div
            className={`${open ? "hidden" : "flex"} absolute right-2 top-2 z-10 items-center gap-2 sm:right-6 sm:top-5 group-data-[duel=1]:sm:bottom-6 group-data-[duel=1]:sm:top-auto [@media(max-height:500px)]:group-data-[duel=1]:!bottom-auto [@media(max-height:500px)]:group-data-[duel=1]:!right-1/2 [@media(max-height:500px)]:group-data-[duel=1]:!top-2 [@media(max-height:500px)]:group-data-[duel=1]:translate-x-1/2`}
          >
            <span className="pointer-events-none hidden items-center gap-1.5 rounded-lg border border-slate-600/60 group-data-[card=1]:!hidden group-data-[duel=1]:!hidden bg-slate-950/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 sm:flex">
              <Dev className="h-4 w-4 text-violet-300" />
              {device === "controle" ? "Controle" : device === "toque" ? "Toque" : "Teclado"}
            </span>
            <button
              type="button"
              aria-label="Pausar"
              onClick={() => session.current?.togglePause()}
              onKeyDown={(e) => e.preventDefault()}
              tabIndex={-1}
              className="grid h-10 w-10 place-items-center rounded-lg border border-violet-400/50 bg-slate-950/85 hover:bg-violet-950"
            >
              <Pause className="h-5 w-5" />
            </button>
          </div>
          <div
            data-h="replay"
            style={hidden}
            className="pointer-events-none absolute right-2 top-16 text-right sm:right-6 sm:top-20"
          >
            <p className="inline-block -skew-x-12 bg-gradient-to-r from-violet-700 to-fuchsia-600 px-5 py-1.5 text-lg font-black italic tracking-[0.2em] shadow-[0_0_24px_rgba(192,38,211,0.6)] sm:text-2xl">
              REPLAY
            </p>
            <p className="mt-1 text-xs font-semibold text-white drop-shadow-[0_1px_3px_#000]">
              Qualquer botão pula
            </p>
          </div>
          <div
            data-h="rescue"
            style={{ display: "none" }}
            className="pointer-events-none absolute inset-x-3 bottom-8 [@media(max-height:500px)]:!bottom-2 [@media(max-height:500px)]:!py-1 [@media(max-height:500px)]:max-w-sm mx-auto max-w-xl rounded-2xl border-2 border-cyan-300/70 bg-slate-950/90 px-5 py-3 text-center shadow-[0_0_40px_rgba(34,211,238,0.45)]"
          >
            <p
              data-h="rescueName"
              className="text-lg font-black sm:text-2xl [@media(max-height:500px)]:!text-base"
            />
            <p className="mt-0.5 text-xs font-semibold text-cyan-200 sm:text-sm">
              {touch ? "Toque na tela para pular" : "Qualquer botão pula"}
            </p>
          </div>
          <div
            data-h="ko"
            style={{ display: "none" }}
            className="pointer-events-none absolute inset-0 z-10 place-items-center bg-[radial-gradient(circle,transparent_35%,rgba(136,19,55,0.6))]"
          >
            <p className="animate-in zoom-in-[3] fade-in -rotate-6 text-[7rem] font-black italic leading-none text-rose-500 duration-200 [-webkit-text-stroke:3px_#fff] drop-shadow-[0_8px_0_#4c0519] sm:text-[14rem] [@media(max-height:500px)]:!text-[7rem]">
              K.O.
            </p>
          </div>
          {/* Avisos */}
          <div
            data-h="noticeBox"
            style={{ ...hidden, transform: "translate(-50%,0)" }}
            className="pointer-events-none absolute left-1/2 top-[17%] z-[5] group-data-[duel=1]:top-[25%] sm:group-data-[duel=1]:top-[13%] data-[at=low]:!bottom-8 data-[at=low]:!top-auto [@media(max-height:500px)]:group-data-[duel=1]:!bottom-2 [@media(max-height:500px)]:group-data-[duel=1]:!top-auto [@media(max-height:500px)]:group-data-[duel=1]:max-w-[46vw] [@media(max-height:500px)]:!px-4 [@media(max-height:500px)]:!py-1 w-max max-w-[92vw] rounded-2xl border border-violet-400/50 bg-slate-950/85 px-7 py-3 text-center shadow-[0_0_40px_rgba(124,58,237,0.5)]"
          >
            <p
              data-h="notice"
              className="text-3xl font-black italic tracking-wide sm:text-5xl [@media(max-height:500px)]:!text-2xl"
            />
            <p
              data-h="noticeSub"
              className="mt-0.5 text-sm font-semibold text-slate-100 sm:text-base"
            />
          </div>
          <Jeers />
          <FieldTags />
          {/* Você fora do quadro: etiqueta na borda, com a seta para onde ele está */}
          <div
            data-h="edge"
            style={hidden}
            className="pointer-events-none absolute left-0 top-0 z-[6] will-change-transform"
          >
            <span className="flex items-center gap-1.5 rounded-full border-[3px] border-black bg-[#ffe100] px-2.5 py-1 text-sm font-black text-black shadow-[0_0_18px_#ffe100]">
              VOCÊ
              <i data-h="edgeArrow" className="block h-4 w-4">
                <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
                  <path d="M1 1l14 7-14 7 4-7z" />
                </svg>
              </i>
            </span>
          </div>
          {/* Etiqueta do controlado */}
          <div
            data-h="tag"
            style={hidden}
            className="group/tag pointer-events-none absolute left-0 top-0 z-[6] text-center will-change-transform"
          >
            <YouPill k="tag" name />
            {/* o rival começou: dá para revidar sem culpa enquanto a barra durar */}
            <div
              data-h="rev"
              style={{ display: "none" }}
              className="mx-auto mt-1 w-max rounded-lg border-2 border-emerald-300 bg-slate-950/92 px-2 py-0.5 text-xs font-black text-emerald-300 sm:text-sm"
            >
              Pode revidar!
              <i className="mt-0.5 block h-1.5 overflow-hidden rounded-full bg-slate-700">
                <i data-h="revBar" className="block h-full w-full origin-left bg-emerald-400" />
              </i>
            </div>
            <div
              data-h="power"
              style={hidden}
              className="mx-auto mt-1 h-2 w-20 overflow-hidden rounded-full border border-white/70 bg-slate-950/80"
            >
              <div data-h="powerFill" className="h-full w-full origin-left" />
            </div>
          </div>
          {/* Rodapé */}
          <p
            data-h="piece"
            style={hidden}
            className={`pointer-events-none absolute left-1/2 w-max max-w-[88vw] -translate-x-1/2 rounded-lg border border-cyan-300/50 bg-slate-950/88 px-4 py-2 text-center text-xs font-semibold sm:text-base ${touch ? "top-[30%]" : "bottom-44"}`}
          />
          <canvas
            data-h="map"
            width={330}
            height={216}
            className="pointer-events-none absolute right-2 top-14 w-28 rounded-lg border border-violet-400/35 group-data-[duel=1]:hidden sm:right-6 sm:top-[4.5rem] sm:w-40 xl:w-52"
            aria-hidden="true"
          />
          {/* Luta: cartões dos dois e botões, separados dos comandos do futebol */}
          {playing && !open && (
            <>
              <div
                data-h="fightRow"
                className={
                  mode === "fight" || !touch
                    ? "pointer-events-none absolute inset-x-2 bottom-2 grid grid-cols-2 items-end gap-2 sm:inset-x-5 sm:bottom-5 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,13rem)] lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_minmax(0,15rem)] sm:gap-4"
                    : "pointer-events-none absolute left-2 top-24 grid w-[min(66vw,22rem)] grid-cols-2 gap-1.5 sm:left-6"
                }
              >
                <FighterCard who="me" />
                {(mode === "fight" || !touch) && (
                  <div className="pointer-events-auto order-3 col-span-2 mx-auto w-full max-w-xl sm:order-none sm:col-span-1">
                    <FightBar session={session} device={device} mode={mode} />
                  </div>
                )}
                <FighterCard who="foe" />
              </div>
              <CallCard session={session} device={device} />
              <CardPanel session={session} device={device} />
            </>
          )}
          {!open && <DuelPanel session={session} device={device} teams={config.teams} />}
          {touch && !open && mode === "full" && (
            <div className="group-data-[card=1]:hidden group-data-[exit=1]:hidden group-data-[duel=1]:hidden">
              <TouchControls session={session} />
              <div className="absolute bottom-40 left-3 w-44 [@media(max-height:500px)]:!bottom-2 [@media(max-height:500px)]:!left-40 [@media(max-height:500px)]:!right-52 [@media(max-height:500px)]:!w-auto">
                <FightBar session={session} device="toque" mode="full" />
              </div>
            </div>
          )}
          {!ready && (
            <div
              className="absolute inset-0 z-20 grid place-items-center bg-slate-950 bg-cover bg-center"
              style={{ backgroundImage: "url('/assets/monster-stadium.webp')" }}
            >
              <p
                role="status"
                className="rounded-2xl border border-violet-500/35 bg-slate-950/88 px-8 py-5 text-sm font-semibold"
              >
                Aquecendo os lutadores...
              </p>
            </div>
          )}
        </>
      )}

      {(open || error) && (
        <div className="absolute inset-0 grid place-items-center overflow-y-auto bg-slate-950/65 p-3">
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label={
              error
                ? "Erro"
                : stage === "paused"
                  ? "Pausa"
                  : stage === "half"
                    ? "Intervalo"
                    : "Fim de jogo"
            }
            className="my-auto w-full max-w-xl rounded-2xl border border-violet-500/45 bg-slate-950/95 p-4 shadow-[0_0_60px_rgba(76,29,149,0.6)] sm:p-6"
          >
            {error ? (
              <>
                <Title>Não foi possível jogar</Title>
                <p className="mb-4 text-sm text-slate-300">{error}</p>
                <div className="grid gap-2">
                  <Primary onClick={restart}>Tentar de novo</Primary>
                  <Secondary onClick={exit}>Voltar</Secondary>
                </div>
              </>
            ) : help ? (
              <>
                <Title>Comandos</Title>
                <CommandTable mode={mode} />
                <Secondary className="mt-4" onClick={() => setHelp(false)}>
                  Voltar
                </Secondary>
              </>
            ) : stage === "paused" ? (
              <>
                <Title>Jogo pausado</Title>
                <div className="grid gap-2">
                  <Primary onClick={() => session.current?.resume()}>Continuar</Primary>
                  <div className="grid grid-cols-2 gap-2">
                    <Secondary onClick={() => setHelp(true)}>Comandos</Secondary>
                    <Secondary onClick={restart}>Reiniciar</Secondary>
                  </div>
                </div>
                <div className="my-4 space-y-4">
                  <div>
                    <Label>Sua formação</Label>
                    <FormationPicker
                      label="Sua formação"
                      value={form}
                      onChange={(f) => {
                        setForm(f);
                        session.current?.setFormation(0, f);
                      }}
                    />
                  </div>
                  <div>
                    <Label>Som</Label>
                    <VolumeControl
                      volume={settings.volume}
                      muted={settings.muted}
                      change={change}
                    />
                  </div>
                </div>
                <Secondary onClick={exit}>Sair da partida</Secondary>
              </>
            ) : (
              final && (
                <>
                  <Title>{stage === "half" ? "Intervalo" : "Fim de jogo"}</Title>
                  <Summary s={final} />
                  {stage === "full" && <Growth s={final} />}
                  {stage === "half" ? (
                    <div className="grid gap-3">
                      <div>
                        <Label>Sua formação para o 2º tempo</Label>
                        <FormationPicker
                          label="Sua formação"
                          value={form}
                          onChange={(f) => {
                            setForm(f);
                            session.current?.setFormation(0, f);
                          }}
                        />
                      </div>
                      <Primary data-main onClick={() => session.current?.secondHalf()}>
                        Começar o 2º tempo
                      </Primary>
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Primary data-main onClick={restart}>
                        Jogar de novo
                      </Primary>
                      <Secondary className="h-12" onClick={exit}>
                        Voltar ao menu
                      </Secondary>
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const Title = ({ children }: { children: ReactNode }) => (
  <h2 className="mb-4 text-center text-2xl font-black uppercase italic tracking-[0.08em] text-white">
    {children}
  </h2>
);
const Label = ({ children }: { children: ReactNode }) => (
  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-violet-300">
    {children}
  </p>
);

function Summary({ s }: { s: MatchState }) {
  const [a, b] = s.stats,
    total = a.possession + b.possession || 1,
    pct = Math.round((100 * a.possession) / total),
    acc = (t: TeamStats) => (t.passes ? Math.round((100 * t.passesOk) / t.passes) : 0);
  const rows: [string, number, number, string?][] = [
    ["Posse de bola", pct, 100 - pct, "%"],
    ["Finalizações", a.shots, b.shots],
    ["No gol", a.shotsOnTarget, b.shotsOnTarget],
    ["Passes", a.passes, b.passes],
    ["Passes certos", acc(a), acc(b), "%"],
    ["Defesas do goleiro", a.saves, b.saves],
    ["Desarmes", a.tackles, b.tackles],
    ["Escanteios", a.corners, b.corners],
    ["Faltas", a.fouls, b.fouls],
    ["Impedimentos", a.offsides, b.offsides],
    ["Cartões amarelos", a.yellows, b.yellows],
    ["Expulsos", a.reds, b.reds],
    ["Golpes certos", a.strikesHit, b.strikesHit],
    ["Lutas vencidas", a.duelsWon, b.duelsWon],
    ["Nocautes", a.knockouts, b.knockouts],
    [
      "Lesionados",
      s.players.filter((p) => p.team === 0 && p.injury).length,
      s.players.filter((p) => p.team === 1 && p.injury).length,
    ],
  ];
  return (
    <div className="mb-4">
      <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
        <div className="min-w-0">
          <Crest team={s.config.teams[0]} className="mx-auto h-16 w-16" />
          <p className="truncate text-sm font-bold">{s.config.teams[0].name}</p>
        </div>
        <p className="text-4xl font-black tabular-nums sm:text-5xl">
          {s.score[0]} <span className="text-2xl text-violet-300">x</span> {s.score[1]}
        </p>
        <div className="min-w-0">
          <Crest team={s.config.teams[1]} className="mx-auto h-16 w-16" />
          <p className="truncate text-sm font-bold">{s.config.teams[1].name}</p>
        </div>
      </div>
      {s.scorers.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-4 text-xs text-slate-300">
          {([0, 1] as const).map((t) => (
            <ul key={t} className={t ? "text-left" : "text-right"}>
              {s.scorers
                .filter((g) => g.team === t)
                .map((g, i) => (
                  <li key={i}>
                    {s.players[g.player].def.name} {g.minute}'{g.ownGoal ? " (contra)" : ""}
                  </li>
                ))}
            </ul>
          ))}
        </div>
      )}
      <div className="space-y-1">
        {rows.map(([n, x, y, u]) => (
          <div key={n} className="grid grid-cols-[3rem_1fr_3rem] items-center gap-2 text-sm">
            <b className="text-right tabular-nums">
              {x}
              {u}
            </b>
            <div>
              <p className="text-center text-[11px] text-slate-400">{n}</p>
              <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-slate-800">
                <i
                  className="block h-full bg-violet-500"
                  style={{ width: `${x + y ? (100 * x) / (x + y) : 50}%` }}
                />
                <i className="block h-full flex-1 bg-cyan-400" />
              </div>
            </div>
            <b className="tabular-nums">
              {y}
              {u}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

const HURT: Record<InjurySeverity, string> = {
  leve: "lesão leve: fora por 1 jogo",
  moderada: "lesão moderada: fora por 2 jogos",
  grave: "lesão grave: fora por 2 jogos",
};
const hurtText = (i: InjurySeverity, z: BodyZone | null) =>
  z ? HURT[i].replace(":", ` ${ZONE_NAME[z]}:`) : HURT[i];
/** Quanto cada um cresceu em futebol e em luta. */
function Growth({ s }: { s: MatchState }) {
  const [team, setTeam] = useState<TeamId>(s.config.human[1] && !s.config.human[0] ? 1 : 0);
  const rows = playerResults(s)
    .map((r, id) => ({ ...r, id, fight: FIGHT_STYLES[s.players[id].def.fight].name }))
    .filter((r) => r.team === team)
    .sort((a, b) => b.xpFootball + b.xpFight - a.xpFootball - a.xpFight);
  const top = Math.max(1, ...rows.map((r) => Math.max(r.xpFootball, r.xpFight)));
  return (
    <section className="mb-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Label>Crescimento dos jogadores</Label>
        <div className="flex gap-1.5">
          {([0, 1] as const).map((t) => (
            <Chip key={t} on={team === t} onClick={() => setTeam(t)} className="!min-h-8">
              {s.config.teams[t].short}
            </Chip>
          ))}
        </div>
      </div>
      <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
        {rows.map((r) => (
          <li
            key={r.id}
            className="grid grid-cols-[auto_minmax(0,1fr)_4.2rem_4.2rem] items-center sm:grid-cols-[auto_minmax(0,1fr)_5.5rem_5.5rem] gap-2 rounded-lg bg-slate-900/80 px-2.5 py-1.5 text-xs"
          >
            <BodyMap wounds={r.wounds} className="h-10" />
            <div className="min-w-0">
              <p className="truncate font-bold">
                {r.name}
                {r.goals > 0 && (
                  <span className="text-amber-300">
                    {" "}
                    · {r.goals} {r.goals > 1 ? "gols" : "gol"}
                  </span>
                )}
              </p>
              <p
                className={`text-[11px] leading-tight ${r.injury || r.suspension ? "text-rose-300" : "text-slate-400"}`}
              >
                {r.suspension > 0 && (
                  <b className="mr-1 rounded bg-rose-600 px-1 text-white">
                    Gancho: {r.suspension} jogos
                  </b>
                )}
                {r.injury ? hurtText(r.injury, r.injuryZone) : r.suspension ? "" : r.fight}
              </p>
            </div>
            {(
              [
                ["Futebol", r.xpFootball, "bg-cyan-400"],
                ["Luta", r.xpFight, "bg-rose-500"],
              ] as const
            ).map(([n, v, c]) => (
              <div key={n}>
                <p className="flex justify-between text-[10px] text-slate-300">
                  {n} <b className="text-white">+{v}</b>
                </p>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-700">
                  <i className={`block h-full ${c}`} style={{ width: `${(100 * v) / top}%` }} />
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function TouchControls({ session }: { session: React.RefObject<MatchSession | null> }) {
  const stick = useRef<HTMLDivElement>(null),
    knob = useRef<HTMLDivElement>(null);
  const move = useCallback(
    (e: RPointer) => {
      const b = stick.current?.getBoundingClientRect(),
        i = session.current?.input;
      if (!b || !i) return;
      let x = (e.clientX - b.left - b.width / 2) / (b.width / 2),
        z = (e.clientY - b.top - b.height / 2) / (b.height / 2);
      const l = Math.hypot(x, z);
      if (l > 1) {
        x /= l;
        z /= l;
      }
      i.usingTouch();
      i.touch.x = l < 0.15 ? 0 : x;
      i.touch.z = l < 0.15 ? 0 : z;
      i.touch.sprint = l > 1.15;
      if (knob.current) knob.current.style.transform = `translate(${x * 38}px,${z * 38}px)`;
    },
    [session],
  );
  const end = () => {
    const i = session.current?.input;
    if (i) i.touch = { x: 0, z: 0, sprint: false };
    if (knob.current) knob.current.style.transform = "";
  };
  const hold = (k: "pass" | "lob" | "through" | "shoot") => ({
    onPointerDown: (e: RPointer) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      session.current?.input.usingTouch();
      session.current?.input.press(k, "toque");
    },
    onPointerUp: () => session.current?.input.release(k, "toque"),
    onPointerCancel: () => session.current?.input.release(k, "toque"),
  });
  const b =
    "absolute grid place-items-center rounded-full border border-white/50 text-[11px] font-black shadow-lg active:brightness-150 touch-none";
  return (
    <div onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={stick}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons) move(e);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        className="absolute bottom-5 left-5 grid h-32 w-32 touch-none place-items-center rounded-full border-2 border-violet-300/50 bg-slate-950/45"
      >
        <div
          ref={knob}
          className="h-14 w-14 rounded-full border border-white/60 bg-violet-600/70"
        />
      </div>
      <div className="absolute bottom-4 right-3 h-44 w-48">
        <button
          type="button"
          className={`${b} bottom-0 right-14 h-16 w-16 bg-emerald-600/75`}
          {...hold("pass")}
        >
          Passe
        </button>
        <button
          type="button"
          className={`${b} bottom-14 right-0 h-16 w-16 bg-rose-600/75`}
          {...hold("shoot")}
        >
          Chute
        </button>
        <button
          type="button"
          className={`${b} bottom-14 left-3 h-14 w-14 bg-sky-600/75`}
          {...hold("lob")}
        >
          Lançar
        </button>
        <button
          type="button"
          className={`${b} right-14 top-0 h-14 w-14 bg-amber-500/75`}
          {...hold("through")}
        >
          Enfiar
        </button>
        <button
          type="button"
          className={`${b} bottom-0 left-0 h-11 w-11 bg-violet-700/75 !text-[10px]`}
          onPointerDown={() => session.current?.input.tap("skill")}
        >
          Drible
        </button>
        <button
          type="button"
          className={`${b} right-1 top-0 h-11 w-11 bg-slate-700/80 !text-[10px]`}
          onPointerDown={() => session.current?.input.tap("switch")}
        >
          Trocar
        </button>
      </div>
    </div>
  );
}
