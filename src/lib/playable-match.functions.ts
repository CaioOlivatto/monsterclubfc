import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDirectSession } from "./direct-session.server";
import { getNextOfficialMatchForTrainer } from "./official-match.server";

const sessionSchema = z.object({ access_token: z.string().min(20) });

const CREATURE_COLUMNS =
  "id, name, overall, suggested_position, attr_defender, attr_passar, attr_atacar, attr_tecnica, attr_forca, attr_pique, attr_maos, attr_concentracao, attr_elasticidade, injury_matches_remaining, injury_severity, element, retired";
const TEAM_COLUMNS = "id, name, starter_key, dominant_element, colors, cpu_strength";

// Dados para jogar a partida em campo com o clube do treinador. SOMENTE LEITURA:
// nada de resultado, energia, moral ou dinheiro é gravado a partir daqui.
export const getPlayableClubWithSession = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => sessionSchema.parse(raw))
  .handler(async ({ data }) => {
    const { supabase, userId } = await getDirectSession(data.access_token);
    const { data: trainer, error } = await supabase
      .from("trainers")
      .select("id, current_team_id, trainer_name")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    if (!trainer?.current_team_id) throw new Error("Escolha seu clube antes de entrar em campo.");

    const [club, lineup, creatures, next] = await Promise.all([
      supabase
        .from("teams")
        .select(TEAM_COLUMNS)
        .eq("id", trainer.current_team_id)
        .eq("trainer_id", trainer.id)
        .maybeSingle(),
      supabase
        .from("team_lineups")
        .select("formation, strategy, starters")
        .eq("trainer_id", trainer.id)
        .maybeSingle(),
      supabase
        .from("creatures")
        .select(CREATURE_COLUMNS)
        .eq("owner_trainer_id", trainer.id)
        .eq("owner_team_id", trainer.current_team_id)
        .eq("retired", false),
      getNextOfficialMatchForTrainer(supabase, trainer, "league").catch(() => null),
    ]);
    if (club.error) throw club.error;
    if (lineup.error) throw lineup.error;
    if (creatures.error) throw creatures.error;
    if (!club.data) throw new Error("Clube atual não encontrado.");

    const rival = next
      ? (
          await supabase
            .from("teams")
            .select(TEAM_COLUMNS)
            .eq("id", next.opponentTeamId)
            .maybeSingle()
        ).data
      : null;
    return {
      club: club.data,
      trainerName: (trainer.trainer_name as string | null) ?? null,
      formation: (lineup.data?.formation as string | undefined) ?? null,
      strategy: (lineup.data?.strategy as string | undefined) ?? null,
      starters: Array.isArray(lineup.data?.starters)
        ? (lineup.data.starters as { slot: number; role: string; creature_id: string | null }[])
        : [],
      creatures: creatures.data ?? [],
      rival,
      isHome: next?.isHome ?? true,
      round: next?.round ?? null,
    };
  });
