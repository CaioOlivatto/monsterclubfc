// Peças da luta na tela: cartões dos dois lutadores, botões, chamado para a briga e painel do duelo.
// Os valores que mudam a cada quadro são escritos pelo Hud nos elementos com data-h.
import type { CSSProperties, PointerEvent as RPointer, RefObject } from "react";
import { Eye, EyeOff, Flame } from "lucide-react";
import type { TeamDef } from "../sim/types.ts";
import { BodyMap } from "./BodyMap.tsx";
import type { Device, Hold, Mode, Tap } from "./input.ts";
import type { MatchSession } from "./session.ts";

type Session = RefObject<MatchSession | null>;
const off: CSSProperties = { opacity: 0, visibility: "hidden" };

const KEY: Record<string, [string, string]> = {
  switch: ["Q", "LB"],
  strike: ["F", "A"],
  medium: ["Espaço", "B"],
  strong: ["E", "Y"],
  fire: ["G", "RT"],
  challenge: ["C", "X"],
  strikeFull: ["F", "RT"],
  mediumFull: ["R", "RT+B"],
  strongFull: ["T", "RT+Y"],
  fireFull: ["G", "RT+X"],
  challengeFull: ["C", "R3"],
  accept: ["Enter", "A"],
  refuse: ["X", "B"],
  quick: ["F", "A"],
  shoot: ["Espaço", "B"],
  through: ["E", "Y"],
  guard: ["Shift", "RB"],
  flee: ["X", "LB"],
};
function Hint({ k, device }: { k: string; device: Device }) {
  if (device === "toque") return null;
  return (
    <kbd className="rounded border border-white/40 bg-black/45 px-1.5 font-sans text-[10px] font-bold leading-4">
      {KEY[k][device === "controle" ? 1 : 0]}
    </kbd>
  );
}

const bindTap = (s: Session, t: Tap) => ({
  tabIndex: -1,
  onPointerDown: (e: RPointer) => {
    e.preventDefault();
    if (e.pointerType === "touch") s.current?.input.usingTouch();
    s.current?.input.tap(t);
  },
});
const bindHold = (s: Session, press: () => void, release: () => void) => ({
  tabIndex: -1,
  onPointerDown: (e: RPointer) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") s.current?.input.usingTouch();
    press();
  },
  onPointerUp: release,
  onPointerCancel: release,
});
const hold = (s: Session, h: Hold) =>
  bindHold(
    s,
    () => s.current?.input.press(h, "tela"),
    () => s.current?.input.release(h, "tela"),
  );
const guard = (s: Session) =>
  bindHold(
    s,
    () => {
      if (s.current) s.current.input.touch.sprint = true;
    },
    () => {
      if (s.current) s.current.input.touch.sprint = false;
    },
  );

const btn =
  "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border px-1 text-[11px] font-black text-white shadow-lg touch-none select-none active:brightness-150 sm:min-h-14 sm:px-3 sm:text-sm [@media(max-height:500px)]:!px-0.5 [@media(max-height:500px)]:!text-[11px]";

const STRIKES = [
  ["strike", "strike", "border-rose-300/60 from-rose-600 to-rose-800"],
  ["strike2", "medium", "border-orange-300/60 from-orange-600 to-orange-800"],
  ["strike3", "strong", "border-fuchsia-300/60 from-fuchsia-700 to-purple-900"],
] as const;

/** Botões durante o jogo: três golpes com o risco de cartão de cada um. Somem no duelo, que tem os seus. */
export function FightBar({
  session,
  device,
  mode,
  className = "",
}: {
  session: Session;
  device: Device;
  mode: Mode;
  className?: string;
}) {
  const full = mode === "full",
    narrow = full && device === "toque";
  return (
    <div
      className={`group-data-[duel=1]:hidden ${className}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        data-h="fireBtn"
        style={{ display: "none" }}
        className="pointer-events-auto mx-auto mb-1.5 min-h-12 w-full touch-none data-[now=1]:animate-pulse data-[now=0]:opacity-70 data-[now=0]:shadow-none data-[now=0]:saturate-[.6] select-none items-center justify-center gap-2 rounded-xl border-2 border-amber-200 bg-gradient-to-r from-red-600 via-orange-500 to-amber-400 text-base font-black text-white shadow-[0_0_34px_rgba(249,115,22,.95)] [animation-duration:.7s] [text-shadow:0_1px_3px_#000] sm:text-lg"
        {...bindTap(session, "fire")}
      >
        <Flame className="h-5 w-5" /> <span data-h="fireText" className="whitespace-nowrap" />
        <Hint k={full ? "fireFull" : "fire"} device={device} />
      </button>
      <div className="mb-1.5 flex items-center gap-2 rounded-lg bg-slate-950/88 px-2 py-1 text-[11px] font-bold sm:text-xs">
        <span data-h="ref" data-see="0" className="group/ref flex shrink-0 items-center gap-1">
          <EyeOff className="hidden h-4 w-4 group-data-[see=0]/ref:block" />
          <Eye className="block h-4 w-4 group-data-[see=0]/ref:hidden" />
          <span data-h="refText" className="whitespace-nowrap" />
        </span>
        <span
          className={`min-w-0 flex-1 items-center gap-1 text-slate-300 ${narrow ? "hidden" : "flex"}`}
        >
          <span className="hidden sm:inline">Paciência</span>
          <span className="h-1.5 min-w-6 flex-1">
            <Bar k="patience" className="bg-emerald-400" />
          </span>
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1 text-orange-300">
          <Flame className="h-4 w-4 shrink-0" aria-label="Barra do chute de fogo" />
          <span className="h-1.5 min-w-6 flex-1">
            <Bar k="fury" className="bg-gradient-to-r from-red-500 to-amber-300" />
          </span>
        </span>
      </div>
      <div
        className={`grid gap-1.5 sm:gap-2 ${narrow ? "grid-cols-2 [@media(max-height:500px)]:grid-cols-4" : full ? "grid-cols-4" : "grid-cols-[1fr_1fr_1fr] sm:grid-cols-[.7fr_1fr_1fr_1fr_.8fr]"}`}
      >
        {!full && (
          <button
            type="button"
            className={`${btn} order-4 border-slate-400/50 bg-slate-800/90 sm:order-none`}
            {...bindTap(session, "switch")}
          >
            Trocar <Hint k="switch" device={device} />
          </button>
        )}
        {STRIKES.map(([tap, key, color], n) => (
          <button
            key={tap}
            type="button"
            className={`${btn} bg-gradient-to-b pb-1.5 sm:!px-1 ${color}`}
            {...bindTap(session, tap)}
          >
            <i
              data-h={`ready${n}`}
              className="absolute inset-0 origin-right bg-black/55"
              style={off}
            />
            <span data-h={`sk${n}`} className="relative w-full text-center leading-tight" />
            <span className="relative flex items-center gap-1">
              <Hint k={full ? `${key}Full` : key} device={device} />
            </span>
            <span
              data-h={`risk${n}`}
              className="relative whitespace-nowrap rounded px-1 text-[9px] font-black leading-[1.35] text-slate-950 sm:text-[10px]"
            />
          </button>
        ))}
        <button
          type="button"
          className={`${btn} order-5 border-amber-300/60 bg-gradient-to-b from-amber-600 to-orange-800 sm:order-none sm:!px-1 ${full ? "" : "col-span-2 sm:col-span-1"}`}
          {...bindTap(session, "challenge")}
        >
          <i data-h="callCd" className="absolute inset-0 origin-right bg-black/55" style={off} />
          <span data-h="callText" className="relative whitespace-nowrap">
            Chamar
          </span>{" "}
          <Hint k={full ? "challengeFull" : "challenge"} device={device} />
        </button>
      </div>
    </div>
  );
}

function Bar({ k, className, ghost }: { k: string; className: string; ghost?: string }) {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-full bg-slate-800">
      {ghost && <i data-h={ghost} className="absolute inset-0 origin-left bg-white/80" />}
      <i data-h={k} className={`absolute inset-0 origin-left ${className}`} />
    </div>
  );
}

/** Cartão do meu lutador (prefixo me) ou do rival marcado (prefixo foe). */
export function FighterCard({ who, className = "" }: { who: "me" | "foe"; className?: string }) {
  const me = who === "me";
  return (
    <div
      data-h={`${who}Box`}
      style={off}
      className={`pointer-events-none min-w-0 rounded-xl border bg-slate-950/88 px-2.5 py-1.5 group-data-[duel=1]:hidden sm:px-3 sm:py-2 ${me ? "border-2 border-[#ffe100]" : "border-rose-400/60 text-right"} ${className}`}
    >
      <p
        className={`text-[9px] font-bold uppercase tracking-[0.14em] ${me ? "text-[#ffe100]" : "text-rose-300"}`}
      >
        {me ? "Você" : "Rival marcado"}
      </p>
      <div className={`flex items-center gap-2 ${me ? "" : "flex-row-reverse"}`}>
        <BodyMap k={who} className="h-11 sm:h-14" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black leading-tight sm:text-base">
            <i
              data-h={`${who}Card`}
              style={{ display: "none" }}
              title="Cartão amarelo"
              className="mr-1 h-4 w-3 rounded-[2px] border border-black/40 bg-yellow-300 align-[-2px]"
            />
            <span data-h={`${who}Name`} />
          </p>
          <p
            data-h={`${who}Art`}
            className="truncate text-[11px] font-semibold leading-tight text-cyan-200"
          />
          <p
            data-h={`${who}Lv`}
            className="truncate text-[11px] font-black leading-tight text-amber-200"
          />
          <p
            data-h={`${who}Eye`}
            style={{ display: "none" }}
            className="w-max max-w-full rounded bg-rose-600 px-1.5 text-[10px] font-black leading-snug text-white sm:text-[11px]"
          >
            Juiz de olho
          </p>
          <p data-h={`${who}Moral`} className="text-[11px] font-black leading-tight empty:hidden" />
        </div>
      </div>
      {!me && (
        <p
          data-h="foeRisk"
          style={{ display: "none" }}
          className="mt-1 rounded bg-rose-600 px-1.5 py-0.5 text-center text-[10px] font-black leading-tight text-white sm:text-[11px]"
        >
          Risco de K.O.: sai de maca
        </p>
      )}
      <div className="mt-1 h-2 sm:h-2.5" role="presentation">
        <Bar k={`${who}Hp`} className="bg-emerald-400" />
      </div>
      <div className="mt-1 h-1" role="presentation">
        <Bar k={me ? "meWind" : "foeAnger"} className={me ? "bg-sky-400" : "bg-orange-500"} />
      </div>
      <p className="mt-0.5 hidden text-[9px] uppercase tracking-wider text-slate-400 sm:block">
        {me ? "Vida e fôlego" : "Vida e raiva"}
      </p>
    </div>
  );
}

/** Chamado para a briga: responde quem foi chamado, em 3 segundos. */
export function CallCard({ session, device }: { session: Session; device: Device }) {
  return (
    <>
      <i
        data-h="callGlow"
        style={off}
        className="pointer-events-none absolute inset-0 animate-pulse border-[6px] border-amber-400 shadow-[inset_0_0_90px_rgba(245,158,11,0.75)] [animation-duration:.6s]"
      />
      <div
        data-h="call"
        style={off}
        role="alertdialog"
        aria-label="Chamado para a briga"
        className="absolute bottom-40 left-1/2 w-[min(94vw,27rem)] -translate-x-1/2 rounded-2xl border-2 border-amber-400/80 bg-slate-950/92 p-3 text-center shadow-[0_0_44px_rgba(245,158,11,0.5)] data-[at=top]:!bottom-auto data-[at=top]:!top-32 [@media(max-height:500px)]:data-[at=top]:!top-2 sm:bottom-24 sm:p-4 [@media(max-height:500px)]:!bottom-2 [@media(max-height:500px)]:z-10 [@media(max-height:500px)]:!p-3"
      >
        <div className="flex items-center gap-3">
          <b
            data-h="callTime"
            aria-hidden="true"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-amber-300 bg-amber-500/25 text-2xl font-black tabular-nums text-amber-200"
          />
          <div className="min-w-0 flex-1">
            <p data-h="callTitle" className="text-lg font-black leading-tight sm:text-xl" />
            <p
              data-h="callSub"
              className="[@media(max-height:500px)]:hidden mt-0.5 text-xs font-semibold text-slate-200"
            />
            <p data-h="callLv" className="mt-0.5 text-sm font-black text-amber-200" />
          </div>
        </div>
        <p
          data-h="callRisk"
          style={{ display: "none" }}
          className="mt-2 rounded-lg border border-rose-300 bg-rose-600 px-2 py-1.5 text-sm font-black text-white"
        />
        <div className="mt-2 h-2">
          <Bar k="callBar" className="bg-amber-400" />
        </div>
        <div data-h="callBtns" className="mt-2.5 grid-cols-2 gap-2" style={{ display: "none" }}>
          <button
            type="button"
            className={`${btn} border-emerald-300/70 bg-gradient-to-b from-emerald-600 to-emerald-800 !text-base`}
            {...bindTap(session, "accept")}
          >
            Aceitar <Hint k="accept" device={device} />
          </button>
          <button
            type="button"
            className={`${btn} border-slate-300/60 bg-slate-700 !text-base`}
            {...hold(session, "flee")}
          >
            Fugir <Hint k="refuse" device={device} />
          </button>
        </div>
      </div>
    </>
  );
}

/** Cena do cartão e da bronca: balão do juiz e, para o seu jogador, a escolha de aceitar ou brigar. */
export function CardPanel({ session, device }: { session: Session; device: Device }) {
  return (
    <div className="pointer-events-none absolute inset-0 hidden group-data-[card=1]:block">
      <i className="absolute inset-x-0 top-0 h-[7%] bg-black/90" />
      <i className="absolute inset-x-0 bottom-0 h-[7%] bg-black/90" />
      <div data-h="kTalk" style={off} className="absolute left-0 top-0 z-[7] will-change-transform">
        <p
          data-h="kSay"
          className="w-max max-w-[62vw] rounded-2xl rounded-bl-none border-[3px] border-slate-950 bg-white px-3.5 py-2 text-center text-base font-black leading-tight text-slate-950 sm:max-w-sm sm:text-2xl [@media(max-height:500px)]:!px-2.5 [@media(max-height:500px)]:!py-1 [@media(max-height:500px)]:!text-base"
        />
      </div>
      <i
        data-h="kRed"
        style={{ display: "none" }}
        className="absolute inset-0 shadow-[inset_0_0_160px_30px_rgba(225,29,46,.75)]"
      >
        <b className="absolute inset-x-0 bottom-[calc(9%+5.5rem)] animate-in zoom-in-[2.5] fade-in text-center text-6xl font-black italic text-[#ff2d43] duration-200 [-webkit-text-stroke:2px_#fff] drop-shadow-[0_5px_0_#4c0519] group-data-[pick=1]:hidden sm:text-8xl [@media(max-height:500px)]:!bottom-16 [@media(max-height:500px)]:!text-5xl">
          EXPULSO!
        </b>
      </i>
      <div className="absolute inset-x-3 bottom-[9%] mx-auto max-w-xl rounded-2xl border border-violet-400/60 bg-slate-950/92 px-4 py-3 text-center shadow-[0_0_40px_rgba(124,58,237,0.45)] [@media(max-height:500px)]:!bottom-2 [@media(max-height:500px)]:!py-1.5">
        <p
          data-h="kTitle"
          className="text-lg font-black leading-tight sm:text-2xl [@media(max-height:500px)]:!text-base"
        />
        <p
          data-h="kSub"
          className="mt-0.5 text-xs font-semibold text-slate-200 sm:text-sm [@media(max-height:500px)]:!text-[11px]"
        />
        <div data-h="kPick" style={{ display: "none" }}>
          <div className="mt-2 h-2 [@media(max-height:500px)]:!mt-1">
            <Bar k="kBar" className="bg-amber-400" />
          </div>
          <div className="pointer-events-auto mt-2 grid grid-cols-2 gap-2 [@media(max-height:500px)]:!mt-1">
            <button
              type="button"
              className={`${btn} border-emerald-300/70 bg-gradient-to-b from-emerald-600 to-emerald-800 !text-base`}
              {...bindTap(session, "accept")}
            >
              Aceitar <Hint k="accept" device={device} />
            </button>
            <button
              type="button"
              className={`${btn} border-rose-300/70 bg-gradient-to-b from-rose-600 to-rose-900 !text-base`}
              {...bindTap(session, "challenge")}
            >
              Brigar com o juiz <Hint k="challenge" device={device} />
            </button>
          </div>
        </div>
        <button
          type="button"
          data-h="kHit"
          style={{ display: "none" }}
          className={`${btn} pointer-events-auto mx-auto mt-2 w-full border-rose-300/70 bg-gradient-to-b from-rose-600 to-rose-900 !text-base`}
          {...bindTap(session, "strike")}
        >
          Bater no juiz <Hint k="strike" device={device} />
        </button>
      </div>
    </div>
  );
}

const CLOTH = [
  "left-[4%] top-[13%] -rotate-3",
  "right-[4%] top-[12%] rotate-3",
  "left-[27%] top-[9%] rotate-2 hidden sm:block",
  "right-[26%] top-[8%] -rotate-2 hidden sm:block",
  "left-[8%] top-[22%] rotate-2",
  "right-[7%] top-[21%] -rotate-2",
];
/** Faixas da torcida na expulsão: mandante à esquerda, visitante à direita. */
export function Jeers() {
  return (
    <div
      data-h="jeer"
      style={{ display: "none" }}
      className="pointer-events-none absolute inset-0"
      aria-hidden="true"
    >
      {CLOTH.map((c, i) => (
        <b key={i} className={`absolute ${c}`}>
          <span
            data-h={`jeer${i}`}
            className="block animate-bounce whitespace-nowrap border-2 border-white px-2 py-0.5 text-xs font-black text-white shadow-[0_3px_0_rgba(0,0,0,.6)] [text-shadow:0_1px_3px_#000] sm:px-3 sm:text-xl [@media(max-height:500px)]:!text-xs"
            style={{ animationDuration: `${0.55 + i * 0.07}s` }}
          />
        </b>
      ))}
    </div>
  );
}

/** Etiqueta de quem você controla: amarelo com preto, exclusiva dele. */
export function YouPill({ k, name = false }: { k: string; name?: boolean }) {
  return (
    <div data-h={`${k}Pill`} className="flex origin-bottom flex-col items-center">
      <svg
        viewBox="0 0 24 12"
        className="-mb-0.5 hidden h-3 w-6 rotate-180 group-data-[low=1]/tag:block"
        aria-hidden="true"
      >
        <path d="M0 0h24L12 12z" fill="#ffe100" stroke="#000" strokeWidth="2" />
      </svg>
      <span className="whitespace-nowrap rounded-lg border-[3px] border-black bg-[#ffe100] px-2 text-base font-black leading-snug tracking-wide text-black shadow-[0_0_16px_rgba(255,225,0,.8)] sm:text-xl">
        VOCÊ
        {name && (
          <span
            data-h={`${k}Name`}
            className="ml-1.5 hidden text-xs font-bold sm:inline sm:text-sm"
          />
        )}
      </span>
      <svg
        viewBox="0 0 24 12"
        className="-mt-0.5 h-3 w-6 group-data-[low=1]/tag:hidden"
        aria-hidden="true"
      >
        <path d="M0 0h24L12 12z" fill="#ffe100" stroke="#000" strokeWidth="2" />
      </svg>
    </div>
  );
}

/** Painel do duelo, no estilo de jogo de luta. */
export function DuelPanel({
  session,
  device,
  teams,
}: {
  session: Session;
  device: Device;
  teams: [TeamDef, TeamDef];
}) {
  return (
    <div className="pointer-events-none absolute inset-0 hidden group-data-[duel=1]:block">
      <i className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/75 to-transparent sm:h-32" />
      <i className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/75 to-transparent" />
      <div data-h="dYou" style={off} className="absolute left-0 top-0 z-[6] will-change-transform">
        <YouPill k="dYou" />
      </div>
      <div data-h="dFoe" style={off} className="absolute left-0 top-0 z-[6] will-change-transform">
        <span className="rounded border border-rose-400 bg-slate-950/85 px-1.5 py-0.5 text-xs font-bold tracking-wide text-rose-200 sm:text-sm">
          RIVAL
        </span>
      </div>
      <div className="absolute inset-x-2 top-14 grid grid-cols-2 items-start gap-3 sm:inset-x-[5%] sm:top-5 sm:gap-[14%] [@media(max-height:500px)]:!top-2 [@media(max-height:500px)]:!inset-x-3">
        {([0, 1] as const).map((t) => (
          <div key={t} className={`min-w-0 ${t ? "text-right" : ""}`}>
            <div className={`flex items-center gap-1.5 sm:gap-2 ${t ? "flex-row-reverse" : ""}`}>
              <img
                data-h={`d${t}Crest`}
                src={teams[t].crest}
                alt=""
                className="h-9 w-9 shrink-0 object-contain sm:h-14 sm:w-14"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black leading-tight drop-shadow-[0_1px_3px_#000] sm:text-xl">
                  <span
                    data-h={`d${t}Who`}
                    className={
                      t
                        ? "mr-1.5 rounded border border-rose-400 px-1 text-[10px] text-rose-200 sm:text-xs"
                        : "mr-1.5 rounded bg-[#ffe100] px-1.5 text-[11px] text-black sm:text-sm"
                    }
                  >
                    {t ? "RIVAL" : "VOCÊ"}
                  </span>
                  <span data-h={`d${t}Name`} />
                </p>
                <p
                  data-h={`d${t}Art`}
                  className="truncate text-[11px] font-bold leading-tight text-cyan-200 drop-shadow-[0_1px_2px_#000] sm:text-sm"
                />
              </div>
            </div>
            <div className={`flex items-start gap-2 ${t ? "flex-row-reverse" : ""}`}>
              <BodyMap
                k={`d${t}`}
                className="mt-1 h-14 drop-shadow-[0_1px_3px_#000] sm:h-24 [@media(max-height:500px)]:!h-12"
              />
              <div className="min-w-0 flex-1">
                <div
                  className={`mt-1 h-3.5 rounded-full border border-white/70 sm:h-5 ${t ? "" : "-scale-x-100"}`}
                >
                  <Bar k={`d${t}Hp`} ghost={`d${t}Ghost`} className="bg-emerald-400" />
                </div>
                <div className={`mt-1 h-1.5 w-4/5 sm:h-2 ${t ? "ml-auto -scale-x-100" : ""}`}>
                  <Bar k={`d${t}Wind`} className="bg-sky-400" />
                </div>
                <div className={`mt-1 h-1.5 w-3/5 sm:h-2 ${t ? "ml-auto -scale-x-100" : ""}`}>
                  <Bar k={`d${t}Sp`} className="bg-fuchsia-500" />
                </div>
                <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-200 drop-shadow-[0_1px_2px_#000] sm:text-[10px]">
                  Vida · <span className="text-sky-300">fôlego</span> ·{" "}
                  <span className="text-fuchsia-300">especial</span>
                </p>
                <p
                  data-h={`d${t}Moral`}
                  style={{ display: "none" }}
                  className="mt-1 w-max max-w-full rounded-lg bg-slate-950/88 px-2.5 py-1 text-sm font-black sm:text-lg"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
      <i
        data-h="dBlind"
        style={{ opacity: 0 }}
        className="absolute inset-0 bg-[radial-gradient(circle,rgba(2,6,23,.55)_8%,rgba(2,6,23,.95)_62%)]"
      />
      <div
        className="absolute inset-x-2 bottom-3 mx-auto max-w-2xl sm:bottom-6 [@media(max-height:500px)]:!inset-x-3 [@media(max-height:500px)]:!bottom-3 [@media(max-height:500px)]:max-w-none"
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="mx-auto mb-2 w-[min(92vw,30rem)] text-center [@media(max-height:500px)]:absolute [@media(max-height:500px)]:bottom-0 [@media(max-height:500px)]:left-1/2 [@media(max-height:500px)]:mb-0 [@media(max-height:500px)]:w-[min(56vw,30rem)] [@media(max-height:500px)]:-translate-x-1/2">
          <p
            data-h="dTip"
            style={{ display: "none" }}
            className="rounded-xl border border-amber-300/70 bg-slate-950/90 px-3 py-2 text-xs font-bold leading-snug sm:text-sm [@media(max-height:500px)]:!py-1 [@media(max-height:500px)]:!text-[11px]"
          />
          <div
            data-h="dHold"
            style={{ display: "none" }}
            className="rounded-xl border-2 border-amber-300 bg-slate-950/90 px-3 py-1.5"
          >
            <p
              data-h="dHoldText"
              className="mb-1 text-sm font-black leading-tight sm:text-base [@media(max-height:500px)]:!text-xs"
            />
            <div className="h-3 [@media(max-height:500px)]:!h-2">
              <Bar k="dHoldBar" className="bg-emerald-400" />
            </div>
            <div data-h="dHoldRisk" className="mt-1 h-1">
              <Bar k="dHoldProg" className="bg-rose-500" />
            </div>
          </div>
          <div
            data-h="dFleeBox"
            style={{ display: "none" }}
            className="rounded-xl bg-slate-950/90 px-3 py-2"
          >
            <p className="mb-1 text-xs font-black sm:text-sm">Fugindo: a moral vai cair</p>
            <div className="h-2.5">
              <Bar k="dFlee" className="bg-white" />
            </div>
          </div>
        </div>
        <div
          data-h="dBtns"
          className="pointer-events-auto grid-cols-6 gap-2 [@media(max-height:500px)]:pointer-events-none [@media(max-height:500px)]:h-0 [@media(max-height:500px)]:grid-cols-1 [@media(max-height:500px)]:gap-0"
        >
          <button
            type="button"
            className={`${big} ${right} col-span-2 border-rose-300/70 bg-rose-700/90 [@media(max-height:500px)]:!bottom-0`}
            {...hold(session, "quick")}
          >
            <span data-h="tq0" className="w-full text-center leading-tight" />
            <Small>Rápido</Small> <Hint k="quick" device={device} />
          </button>
          <button
            type="button"
            className={`${big} ${right} col-span-2 border-orange-300/70 bg-orange-700/90 [@media(max-height:500px)]:!bottom-16`}
            {...hold(session, "shoot")}
          >
            <span data-h="tq1" className="w-full text-center leading-tight" />
            <Small>Forte</Small> <Hint k="shoot" device={device} />
          </button>
          <button
            type="button"
            data-h="dSpecial"
            className={`${big} ${right} col-span-2 border-fuchsia-300/70 bg-fuchsia-800/90 [@media(max-height:500px)]:!bottom-32`}
            {...hold(session, "through")}
          >
            <span data-h="tq2" className="w-full text-center leading-tight" />
            <Small>Especial</Small> <Hint k="through" device={device} />
          </button>
          <button
            type="button"
            className={`${big} ${left} col-span-3 !min-h-12 border-sky-300/70 bg-sky-800/90 [@media(max-height:500px)]:!bottom-0`}
            {...guard(session)}
          >
            Defender <Hint k="guard" device={device} />
          </button>
          <button
            type="button"
            className={`${big} ${left} col-span-3 !min-h-12 border-slate-300/60 bg-slate-700/90 [@media(max-height:500px)]:!bottom-16`}
            {...hold(session, "flee")}
          >
            <span>
              Fugir <Hint k="flee" device={device} />
            </span>
            <span className="text-[10px] font-bold leading-none text-amber-200 sm:text-xs">
              segure; perde moral
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
/** botões do duelo; no celular deitado vão para os dois cantos e o meio fica livre */
const big =
  "relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border-2 px-1 text-sm font-black text-white shadow-lg touch-none select-none active:brightness-150 sm:min-h-[4.5rem] sm:text-lg [@media(max-height:500px)]:pointer-events-auto [@media(max-height:500px)]:!absolute [@media(max-height:500px)]:!h-14 [@media(max-height:500px)]:!min-h-0 [@media(max-height:500px)]:w-[7.5rem] [@media(max-height:500px)]:!text-xs";
const right = "[@media(max-height:500px)]:right-0";
const left = "[@media(max-height:500px)]:left-0";
const Small = ({ children }: { children: string }) => (
  <span className="text-[10px] font-bold uppercase leading-none tracking-wide text-white/80 sm:text-[11px]">
    {children}
  </span>
);

/** Etiqueta do rival marcado e barrinhas de vida de quem está machucado perto da bola. */
export function FieldTags() {
  return (
    <>
      <div
        data-h="tag2"
        style={off}
        className="pointer-events-none absolute left-0 top-0 text-center will-change-transform group-data-[duel=1]:hidden"
      >
        <span
          data-h="tag2Name"
          className="rounded border border-rose-400/60 bg-slate-950/75 px-1 text-[10px] font-semibold text-rose-200 sm:text-[11px]"
        />
      </div>
      {[0, 1, 2, 3, 4].map((i) => (
        <div
          key={i}
          data-h={`hp${i}`}
          style={off}
          className="pointer-events-none absolute left-0 top-0 h-1.5 w-9 overflow-hidden rounded-full border border-black/70 bg-slate-800 will-change-transform group-data-[duel=1]:hidden"
        >
          <i data-h={`hpf${i}`} className="block h-full w-full origin-left bg-rose-500" />
        </div>
      ))}
    </>
  );
}
